import base64
import hmac
import ipaddress
import json
import os
import re
import socket
from pathlib import Path
from typing import Any, Literal
from urllib.parse import urlsplit

import httpx
from fastapi import APIRouter, HTTPException, Request, Response
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel, ConfigDict, Field
from app.config import VAULT_ROOT, VAULT_ROOTS, VAULTS_DIR, VIEWER_PASSWORD, VIEWER_SECRET_KEY, VIEWER_API_TOKEN
from app.vault import writer, parser
from app.api import transfer, vision, review, organize, discovery, curation, visual, semantic
from app.api.items import create_drag_token, DRAG_TOKEN_TTL

router = APIRouter()
ROOT = Path(VAULT_ROOT).resolve()
BACKUP = Path(os.environ.get("EAGLE_JOURNAL", "/journal"))
# VAULT_ROOTS / VAULTS_DIR allow multi-vault browsing; write is separately gated
# by EAGLE_WRITE so we no longer exclude multi-vault configs from write support.
ENABLED = (
    os.getenv("EAGLE_WRITE") == "1" and bool(VIEWER_PASSWORD and VIEWER_SECRET_KEY)
)

# Primary inbox — always bound to the primary vault root/backup.
inbox = transfer.Inbox(ROOT, BACKUP)

# Extra-library inboxes created on demand, keyed by library id.
_extra_inboxes: dict[str, transfer.Inbox] = {}


def _get_inbox(vctx: "dict[str, Any] | None") -> transfer.Inbox:
    """Return the Inbox for the active library (primary or extra)."""
    if vctx is None:
        return inbox
    lib_id = vctx["lib_id"]
    if lib_id not in _extra_inboxes:
        _extra_inboxes[lib_id] = transfer.Inbox(vctx["root"], vctx["backup"], ctx=vctx["ctx"])
    return _extra_inboxes[lib_id]


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str = Field(default="", max_length=100)
    parent: str = Field(default="", max_length=100)
    name: str = Field(default="Image", max_length=180)
    query: str = Field(default="", max_length=300)
    tags: list[str] = Field(default_factory=list, max_length=100)
    folders: list[str] = Field(default_factory=list, max_length=100)
    url: str = Field(default="", max_length=2048)
    annotation: str = Field(default="", max_length=12000)
    star: int = Field(default=0, ge=0, le=5)
    image: str = ""
    model: str = Field(default="", max_length=256)
    mode: Literal["thumbnail", "original", "url"] = "thumbnail"
    apply: bool = Field(default=False, strict=True)
    library: str = Field(default="", max_length=100)


TOOLS = {
    "semantic_search": ("用中文描述检索可见素材，返回前 20 项", ["query"], ["query"]),
    "semantic_status": ("读取中文图文向量索引进度", [], []),
    "visual_status": ("查看本地视觉索引的进度、可检索和跳过数量", [], []),
    "visual_search": ("根据可见素材 ID 在本地找相似图片，返回前 20 项，不调用模型", ["id"], ["id"]),
    "vision_models": ("读取 Magpie 候选模型目录，不检查图像能力", [], []),
    "autotag": (
        "将移除元数据的缩略图交给指定视觉模型。默认只返回建议，apply=true 追加到原有标签",
        ["id", "model", "apply"],
        ["id", "model"],
    ),
    "search": ("查询可见素材和文件夹，最多返回 50 条", ["query", "library"], []),
    "get": ("读取一条素材的标签、备注、来源和星级", ["id", "library"], ["id"]),
    "add": (
        "导入图片。image 为 Base64 原图，未传时从公网 HTTPS url 获取。按文件内容去重",
        ["model", "image", "name", "tags", "folders", "url", "annotation", "star", "library"],
        ["name"],
    ),
    "edit": (
        "仅更新提供的字段。tags 和 folders 分别替换完整列表",
        ["id", "tags", "folders", "url", "annotation", "star", "library"],
        ["id"],
    ),
    "folder": ("创建文件夹。传 id 则重命名已有文件夹", ["name", "id", "parent", "library"], ["name"]),
    "image": (
        "按可见素材 ID 取图。thumbnail 默认返回去元数据 JPEG 预览，original 返回原图（超过 4 MiB 自动返回链接），url 返回 60 秒有效的 Tailscale 原图链接。支持 JPG、PNG、GIF、WebP。",
        ["id", "mode"], ["id"],
    ),
}

# Actions that must stay pinned to the primary vault (never routed through extra-lib ctx).
_PRIMARY_ONLY_ACTIONS = frozenset({
    "semantic_search", "semantic_status", "visual_status", "visual_search", "autotag",
})


def fetch_image(url):
    u = urlsplit(url)
    writer.check(
        u.scheme == "https" and u.hostname and u.port in (443, None) and not u.username and not u.password,
        "仅支持公网 HTTPS 图片直链",
    )
    host = u.hostname.encode("idna").decode()
    addr = ipaddress.ip_address(socket.getaddrinfo(host, 443, type=socket.SOCK_STREAM)[0][4][0])
    writer.check(
        addr.is_global and not addr.is_multicast and not addr.is_reserved and not addr.is_loopback, "不支持私网地址"
    )
    pinned = httpx.URL(url).copy_with(host=str(addr))
    with httpx.Client(trust_env=False, timeout=10, follow_redirects=False) as client:
        with client.stream(
            "GET", pinned, headers={"Host": host, "Accept-Encoding": "identity"}, extensions={"sni_hostname": host}
        ) as r:
            writer.check(r.status_code == 200, "下载失败，请提供不跳转的图片直链")
            buf = bytearray()
            for chunk in r.iter_raw(65536):
                buf.extend(chunk)
                writer.check(len(buf) <= writer.MAX_BYTES, "图片过大")
            return bytes(buf)


def image_content(item_id, mode, ctx=None):
    writer.check(re.fullmatch(r"[a-zA-Z0-9_-]+", item_id), "无效素材编号")
    _lock = ctx.lock if ctx is not None else writer.LOCK
    _load_lock = ctx.load_lock if ctx is not None else parser._load_lock
    _root = ctx.root if ctx is not None else ROOT
    with _lock, _load_lock:
        item = ctx.get_item(item_id) if ctx is not None else parser.get_item(item_id)
        writer.check(item and item.ext.lower() in ("jpg", "jpeg", "png", "gif", "webp"), "找不到可见的图片素材")
        path = Path(item.main_file_path).resolve(strict=True)
        writer.check(path.is_relative_to(_root) and path.is_file(), "无法读取图片")
        size = path.stat().st_size
        if mode == "url" or (mode == "original" and size > 4 * 1024**2):
            token = create_drag_token(item_id)
            origin = os.getenv("EAGLE_PRIVATE_ORIGIN", "http://100.121.169.48:18126").rstrip("/")
            info = {"id": item_id, "mode": "url", "bytes": size, "ttl_seconds": DRAG_TOKEN_TTL,
                    "url": f"{origin}/api/items/{item_id}/file?drag={token}"}
            return [{"type": "text", "text": json.dumps(info)}]
        if mode == "thumbnail" and item.thumbnail_path:
            thumb = Path(item.thumbnail_path).resolve()
            if thumb.is_relative_to(_root) and thumb.is_file():
                path = thumb
        limit = writer.MAX_BYTES if mode == "thumbnail" else 4 * 1024**2
        with path.open("rb") as src:
            raw = src.read(limit + 1)
        writer.check(len(raw) <= limit, "图片过大，请用 url 模式")
        ext = item.ext.lower()
    if mode == "thumbnail":
        with vision.LIMIT:
            encoded = vision.preview(raw).split(",", 1)[1]
        mime = "image/jpeg"
    else:
        encoded = base64.b64encode(raw).decode("ascii")
        mime = "image/" + ("jpeg" if ext == "jpg" else ext)
    return [{"type": "image", "mimeType": mime, "data": encoded}]


def dispatch(action, params, ctx=None):
    """Execute a Studio action.

    ``ctx`` is a registry._ExtraCtx when called from the web endpoint while an
    extra library is active.  MCP always calls dispatch with ctx=None so that
    all MCP writes stay pinned to the primary vault.
    """
    writer.check(action in TOOLS and isinstance(params, dict), "无效操作")
    _, allowed, required = TOOLS[action]
    writer.check(set(params) <= set(allowed) and set(required) <= set(params), "请检查输入字段")
    data = Input.model_validate(params).model_dump(exclude_unset=True)
    writer.check(all(len(t) <= 100 for t in data.get("tags", [])), "标签过长")
    req_lib = data.pop("library", "").strip()
    if ctx is None and req_lib:
        from app.vault import registry as _reg
        if _reg.is_extra_library(req_lib):
            ctx = _reg.get_extra_ctx(req_lib, BACKUP)
            writer.check(ctx is not None, "目标图库不可用")
            if action in ("add", "edit", "folder"):
                writer.check(not ctx.readonly, "目标图库为只读")
    if action == "vision_models":
        return {"models": vision.models()}
    if action == "image":
        return image_content(data["id"], data.get("mode", "thumbnail"), ctx=ctx)
    # Primary-only actions: semantic/visual search and autotag require the
    # primary vault index and must never run against extra libraries.
    if action in _PRIMARY_ONLY_ACTIONS:
        writer.check(ctx is None, "语义/视觉功能仅限主图库")
    # For MCP and primary-vault web: check library identity hasn't changed.
    # For extra-library web sessions: skip the primary-vault identity check.
    if ctx is None:
        writer.check(ROOT == parser._get_active_vault_root().resolve(), "图库已切换")
    if action == "semantic_status":
        return semantic.run(ROOT, BACKUP, {"op": "status"})
    if action == "semantic_search":
        result = semantic.run(ROOT, BACKUP, {"op": "query", "text": data["query"]})
        return {"items": [{k: r[k] for k in ("id", "name", "similarity", "tags")} for r in result["items"][:20]]}
    if action == "visual_status":
        return visual.run(ROOT, BACKUP, {"op": "status"})
    if action == "visual_search":
        result = visual.run(ROOT, BACKUP, {"op": "search", "id": data["id"]})
        result["items"] = [
            {k: row[k] for k in ("id", "name", "ext", "similarity", "tags")} for row in result["items"][:20]
        ]
        return result
    if action == "autotag":
        return vision.autotag(ROOT, BACKUP, data)
    _root = ctx.root if ctx is not None else ROOT
    _backup = ctx.backup if ctx is not None else BACKUP
    raw = None
    if action == "add":
        image = data.pop("image", "")
        raw = base64.b64decode(image, validate=True) if image else fetch_image(data.get("url", ""))
        if "model" in data:
            tags = vision.suggest(raw, data.pop("model"))
            data["tags"] = list(dict.fromkeys(data.get("tags", []) + tags))
            writer.check(len(data["tags"]) <= 100, "标签总数超过 100")
    return writer.execute(_root, _backup, action, data, raw, ctx=ctx)


async def body(req):
    raw = bytearray()
    async for part in req.stream():
        raw.extend(part)
        if len(raw) > 23 * 1024**2:
            raise HTTPException(413, "图片过大")
    try:
        value = json.loads(raw)
        if isinstance(value, dict):
            return value
    except ValueError:
        pass
    raise HTTPException(400, "请求格式错误")


def _valid_origin(req: Request) -> bool:
    origin = req.headers.get("origin")
    if not origin:
        return True
    parsed = urlsplit(origin)
    host = req.headers.get("host", "")
    forwarded_proto = req.headers.get("x-forwarded-proto", "").split(",")[0].strip().lower()
    allowed_schemes = {req.url.scheme.lower()}
    if forwarded_proto in ("http", "https"):
        allowed_schemes.add(forwarded_proto)
    return bool(host) and parsed.netloc == host and parsed.scheme.lower() in allowed_schemes


@router.post("/api/studio/{action}")
async def studio(action: str, req: Request):
    if (
        not ENABLED
        or req.headers.get("X-Eagle-Studio") != "1"
        or not req.session.get("logged_in")
        or req.session.get("role") == "viewer"
    ):
        raise HTTPException(403)
    if not _valid_origin(req):
        raise HTTPException(403)

    # Resolve the active library context for this session.
    from app.api.context import vault_ctx as _vault_ctx_fn
    _vctx = _vault_ctx_fn(req)
    _ctx = _vctx["ctx"] if _vctx is not None else None

    # Reject attempts to mutate a read-only extra library.
    if _vctx is not None and _vctx["readonly"]:
        raise HTTPException(403, "当前图库为只读，请切换回可写图库后再操作")

    # These actions only operate on the primary vault and must not run while
    # an extra library is active in the session.
    _primary_web_only = {"semantic", "visual", "discover", "review"}
    if action in _primary_web_only and _vctx is not None:
        raise HTTPException(403, "该功能仅限主图库")

    _vroot = _vctx["root"] if _vctx is not None else ROOT
    _vbackup = _vctx["backup"] if _vctx is not None else BACKUP

    try:
        if action == "inbox":
            _inbox = _get_inbox(_vctx)
            return await run_in_threadpool(_inbox.control, await body(req))
        if action == "export":
            return await run_in_threadpool(transfer.export, _vroot, await body(req), _ctx)
        if action == "semantic":
            return await run_in_threadpool(semantic.run, ROOT, BACKUP, await body(req))
        if action == "visual":
            return await run_in_threadpool(visual.run, ROOT, BACKUP, await body(req))
        if action == "curate":
            return await run_in_threadpool(curation.run, _vroot, _vbackup, await body(req), _ctx)
        if action == "discover":
            return await run_in_threadpool(discovery.run, ROOT, BACKUP, await body(req))
        if action == "organize":
            return await run_in_threadpool(organize.run, _vroot, _vbackup, await body(req), _ctx)
        if action == "review":
            return await run_in_threadpool(review.batch, ROOT, BACKUP, await body(req))
        return await run_in_threadpool(dispatch, action, await body(req), _ctx)
    except (ValueError, OSError, httpx.HTTPError) as e:
        raise HTTPException(400, str(e) if type(e) is ValueError else "输入或写入失败，请检查图片和图库") from e


@router.post("/api/eagle-mcp")
async def mcp(req: Request):
    if (
        not ENABLED
        or not VIEWER_API_TOKEN
        or not hmac.compare_digest(
            req.headers.get("authorization", "").encode(), ("Bearer " + VIEWER_API_TOKEN).encode()
        )
    ):
        raise HTTPException(401)
    msg = await body(req)
    method = msg.get("method")
    params = msg.get("params") or {}
    if "id" not in msg:
        return Response(status_code=202)
    rpc = {"jsonrpc": "2.0", "id": msg["id"]}
    if method == "initialize":
        ver = params.get("protocolVersion")
        result = {
            "protocolVersion": ver if ver in ("2025-03-26", "2025-06-18", "2025-11-25") else "2025-06-18",
            "capabilities": {"tools": {}},
            "serverInfo": {"name": "eagle-studio", "version": "2.8.1"},
        }
    elif method == "ping":
        result = {}
    elif method == "tools/list":
        props = Input.model_json_schema()["properties"]
        result = {
            "tools": [
                {
                    "name": "eagle_" + key,
                    "description": desc,
                    "inputSchema": {
                        "type": "object",
                        "properties": {k: props[k] for k in fields},
                        "required": required,
                        "additionalProperties": False,
                    },
                    "annotations": {
                        "readOnlyHint": key
                        in (
                            "get",
                            "image",
                            "search",
                            "vision_models",
                            "visual_search",
                            "visual_status",
                            "semantic_search",
                            "semantic_status",
                        )
                    },
                }
                for key, (desc, fields, required) in TOOLS.items()
            ]
        }
    elif method == "tools/call":
        try:
            # MCP always uses ctx=None: writes are strictly pinned to primary vault.
            output = await run_in_threadpool(
                dispatch, params.get("name", "").removeprefix("eagle_"), params.get("arguments", {}), None
            )
            result = {"content": [{"type": "text", "text": json.dumps(output, ensure_ascii=False)}]}
        except (ValueError, OSError, httpx.HTTPError) as e:
            result = {
                "isError": True,
                "content": [{"type": "text", "text": str(e) if type(e) is ValueError else "读取或写入失败"}],
            }
    else:
        return dict(**rpc, error={"code": -32601, "message": "Method not found"})
    return dict(**rpc, result=result)


@router.get("/api/collector.zip")
def collector(req: Request):
    import io
    import zipfile

    if not ENABLED or not req.session.get("logged_in") or req.session.get("role") != "studio":
        raise HTTPException(403)
    directory = Path(__file__).resolve().parents[1] / "web" / "collector"
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w") as archive:
        for name in ("manifest.json", "worker.js"):
            archive.write(directory / name, name)
    return Response(out.getvalue(), media_type="application/zip",
                    headers={"Content-Disposition": "attachment; filename=Eagle-Collector.zip"})


@router.get("/api/bin/{key}/thumbnail")
def bin_thumbnail(key: str, req: Request):
    if not ENABLED or not req.session.get("logged_in") or req.session.get("role") != "studio":
        raise HTTPException(403)
    from app.api.context import vault_ctx as _vault_ctx_fn
    _vctx = _vault_ctx_fn(req)
    _ctx = _vctx["ctx"] if _vctx is not None else None
    _vroot = _vctx["root"] if _vctx is not None else ROOT
    try:
        return Response(organize.bin_preview(_vroot, key, ctx=_ctx), media_type="image/png",
                        headers={"Cache-Control": "no-store"})
    except (OSError, ValueError) as exc:
        raise HTTPException(404) from exc
