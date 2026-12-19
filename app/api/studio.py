"""Private, opt-in editing API and stateless MCP streamable HTTP."""

import base64
import hmac
import ipaddress
import json
import os
import socket
from pathlib import Path
from urllib.parse import urlsplit

import httpx
from fastapi import APIRouter, HTTPException, Request, Response
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel, ConfigDict, Field
from app.config import VAULT_ROOT, VAULT_ROOTS, VAULTS_DIR, VIEWER_PASSWORD, VIEWER_SECRET_KEY, VIEWER_API_TOKEN
from app.vault import writer, parser
from app.api import transfer, vision, review, organize, discovery, curation, visual, semantic

router = APIRouter()
ROOT = Path(VAULT_ROOT).resolve()
BACKUP = Path(os.environ.get("EAGLE_JOURNAL", "/journal"))
ENABLED = (
    os.getenv("EAGLE_WRITE") == "1" and bool(VIEWER_PASSWORD and VIEWER_SECRET_KEY) and not (VAULT_ROOTS or VAULTS_DIR)
)


inbox = transfer.Inbox(ROOT, BACKUP)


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
    apply: bool = Field(default=False, strict=True)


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
    "search": ("查询可见素材和文件夹，最多返回 50 条", ["query"], []),
    "get": ("读取一条素材的标签、备注、来源和星级", ["id"], ["id"]),
    "add": (
        "导入图片。image 为 Base64 原图，未传时从公网 HTTPS url 获取。按文件内容去重",
        ["model", "image", "name", "tags", "folders", "url", "annotation", "star"],
        ["name"],
    ),
    "edit": (
        "仅更新提供的字段。tags 和 folders 分别替换完整列表",
        ["id", "tags", "folders", "url", "annotation", "star"],
        ["id"],
    ),
    "folder": ("创建文件夹。传 id 则重命名已有文件夹", ["name", "id", "parent"], ["name"]),
}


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


def dispatch(action, params):
    writer.check(action in TOOLS and isinstance(params, dict), "无效操作")
    _, allowed, required = TOOLS[action]
    writer.check(set(params) <= set(allowed) and set(required) <= set(params), "请检查输入字段")
    data = Input.model_validate(params).model_dump(exclude_unset=True)
    writer.check(all(len(t) <= 100 for t in data.get("tags", [])), "标签过长")
    if action == "vision_models":
        return {"models": vision.models()}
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
    raw = None
    if action == "add":
        image = data.pop("image", "")
        raw = base64.b64decode(image, validate=True) if image else fetch_image(data.get("url", ""))
        if "model" in data:
            tags = vision.suggest(raw, data.pop("model"))
            data["tags"] = list(dict.fromkeys(data.get("tags", []) + tags))
            writer.check(len(data["tags"]) <= 100, "标签总数超过 100")
    return writer.execute(ROOT, BACKUP, action, data, raw)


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
    try:
        if action == "inbox":
            return await run_in_threadpool(inbox.control, await body(req))
        if action == "export":
            return await run_in_threadpool(transfer.export, ROOT, await body(req))
        if action == "semantic":
            return await run_in_threadpool(semantic.run, ROOT, BACKUP, await body(req))
        if action == "visual":
            return await run_in_threadpool(visual.run, ROOT, BACKUP, await body(req))
        if action == "curate":
            return await run_in_threadpool(curation.run, ROOT, BACKUP, await body(req))
        if action == "discover":
            return await run_in_threadpool(discovery.run, ROOT, BACKUP, await body(req))
        if action == "organize":
            return await run_in_threadpool(organize.run, ROOT, BACKUP, await body(req))
        if action == "review":
            return await run_in_threadpool(review.batch, ROOT, BACKUP, await body(req))
        return await run_in_threadpool(dispatch, action, await body(req))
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
            "serverInfo": {"name": "eagle-studio", "version": "2.8.0"},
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
            output = await run_in_threadpool(
                dispatch, params.get("name", "").removeprefix("eagle_"), params.get("arguments", {})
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
    try:
        return Response(organize.bin_preview(ROOT, key), media_type="image/png", headers={"Cache-Control": "no-store"})
    except (OSError, ValueError) as exc:
        raise HTTPException(404) from exc
