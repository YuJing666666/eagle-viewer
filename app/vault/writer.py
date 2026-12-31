"""Single-writer Eagle 4 adapter. All mutations use the same journal."""

import fcntl
import hashlib
import io
import json
import os
import re
import secrets
import string
import tempfile
import threading
import time
from contextlib import contextmanager
from pathlib import Path
from urllib.parse import urlsplit

from PIL import Image, ImageOps, UnidentifiedImageError
from app.vault import parser

LOCK = threading.RLock()
MAX_BYTES = 16 * 1024 * 1024
FORMATS = {"JPEG": "jpg", "PNG": "png", "WEBP": "webp", "GIF": "gif"}


def check(ok, message):
    if not ok:
        raise ValueError(message)


def uid():
    return "".join(secrets.choice(string.ascii_uppercase + string.digits) for _ in range(12))


def atomic(path, content):
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as tmp:
        os.fchmod(tmp.fileno(), (path.stat().st_mode & 0o777) if path.exists() else 0o644)
        tmp.write(content)
        tmp.flush()
        os.fsync(tmp.fileno())
    os.replace(tmp.name, path)
    fd = os.open(path.parent, os.O_RDONLY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def load(path, default=None):
    if not path.exists() and default is not None:
        return default
    return json.loads(path.read_bytes())


def encoded(obj):
    return json.dumps(obj, ensure_ascii=False).encode()


def verify_path(root, rel):
    path = root / rel
    check(not Path(rel).is_absolute() and path.resolve() == path and path.is_relative_to(root), "非法路径")
    return path


def restore(root, job):
    plan = load(job / "pending")
    for src, dest in reversed(plan.get("moves", [])):
        original, renamed = verify_path(root, src), verify_path(root, dest)
        if not original.exists():
            os.rename(renamed, original)
    for rel in plan["existing"]:
        atomic(verify_path(root, rel), (job / rel).read_bytes())
    for rel in plan["absent"]:
        verify_path(root, rel).unlink(missing_ok=True)
    if plan["new"]:
        target = verify_path(root, plan["new"])
        check(re.fullmatch(r"images/[A-Z0-9]{12}\.info", plan["new"]), "恢复路径错误")
        if target.exists():
            os.rename(target, root / (".rolled-back-" + job.name))
    os.replace(job / "pending", job / "rolled-back")


@contextmanager
def locked(root, backup, ctx=None):
    """Acquire the writer lock and replay any pending journal jobs.

    Pass ``ctx`` (a registry._ExtraCtx) when writing to an extra library.
    ``ctx=None`` defaults to the primary vault lock and index.
    """
    _lock = ctx.lock if ctx is not None else LOCK
    with _lock:
        backup.mkdir(exist_ok=True, parents=True)
        with (backup / "writer.lock").open("a") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            for marker in backup.glob("*/pending"):
                restore(root, marker.parent)
                if ctx is not None:
                    ctx.refresh(None)
                else:
                    parser.load_vault()
            yield


def commit(root, backup, changes, new=None, moves=(), *, reload_all=False, ctx=None):
    """Write changes atomically, update the in-memory index, and mark the job committed.

    Pass ``ctx`` when committing to an extra library; omit for the primary vault.
    """
    job = backup / str(time.time_ns())
    job.mkdir()
    plan = {"moves": moves, "existing": [], "absent": [], "new": new[0] if new else None}
    for rel in changes:
        path = verify_path(root, rel)
        if path.exists():
            (job / rel).parent.mkdir(exist_ok=True, parents=True)
            atomic(job / rel, path.read_bytes())
            plan["existing"].append(rel)
        else:
            plan["absent"].append(rel)
    if new:
        target = verify_path(root, new[0])
        check(not target.exists(), "素材编号冲突")
        stage = Path(tempfile.mkdtemp(dir=root / "images", prefix=".import-"))
        stage.chmod(0o755)
        for name, buf in new[1].items():
            atomic(stage / name, buf)
    atomic(job / "pending", encoded(plan))
    try:
        if new:
            os.rename(stage, target)
        for src, dest in moves:
            check(not verify_path(root, dest).exists(), "同名文件已存在")
            os.rename(verify_path(root, src), verify_path(root, dest))
        for rel, value in changes.items():
            atomic(root / rel, encoded(value))
        changed_id = Path(new[0]).stem if new else [
            Path(rel).parent.stem for rel in changes if rel.startswith("images/")
        ]
        if reload_all:
            if ctx is not None:
                ctx.refresh(None)
            else:
                parser.load_vault()
        else:
            if ctx is not None:
                # Pass a single id for incremental refresh; list falls back to full reload.
                single = changed_id if isinstance(changed_id, str) else (
                    changed_id[0] if len(changed_id) == 1 else None
                )
                ctx.refresh(single)
            else:
                parser.refresh_written_item(changed_id)
        if new:
            new_item_id = Path(new[0]).stem
            readback = ctx.get_item(new_item_id) if ctx is not None else parser.get_item(new_item_id)
            check(readback is not None, "写入后无法读取，已回滚")
        os.replace(job / "pending", job / "committed")
    except Exception:
        restore(root, job)
        if ctx is not None:
            ctx.refresh(None)
        else:
            parser.load_vault()
        raise


def folders(nodes):
    for node in nodes:
        if not node.get("password"):
            yield node
            yield from folders(node.get("children", []))


def summary(v):
    return {
        k: getattr(v, k)
        for k in ("id", "name", "tags", "folders", "url", "annotation", "star", "width", "height", "ext")
    }


def image_parts(raw):
    check(0 < len(raw) <= MAX_BYTES, "图片大小应在 16 MiB 以内")
    try:
        with Image.open(io.BytesIO(raw), formats=list(FORMATS)) as im:
            check(im.width * im.height <= 32000000, "图片超过 3200 万像素")
            ext = FORMATS[im.format]
            thumb = ImageOps.exif_transpose(im)
            size = thumb.size
            thumb.thumbnail((512, 512))
            out = io.BytesIO()
            thumb.convert("RGB" if ext == "jpg" else "RGBA").save(out, format=im.format)
            palette = thumb.convert("RGB").quantize(colors=5)
            rgb = palette.getpalette()
            colors = [dict(color=rgb[i*3:i*3+3], ratio=count/(palette.width*palette.height))
                      for count, i in sorted(palette.getcolors(), reverse=True)]
            return ext, size, out.getvalue(), colors
    except (Image.DecompressionBombError, UnidentifiedImageError, OSError, SyntaxError) as e:
        raise ValueError("无法解码图片") from e


def execute(root, backup, action, data, raw=None, ctx=None):
    """Execute a single Studio action against root/backup.

    Pass ``ctx`` (a registry._ExtraCtx) when acting on an extra library.
    ``ctx=None`` defaults to the primary vault.
    """
    _load_lock = ctx.load_lock if ctx is not None else parser._load_lock
    with locked(root, backup, ctx=ctx), _load_lock:
        if action not in ("get", "search"):
            status = ctx.library_status() if ctx is not None else parser.get_library_status()
            if status["changed"]:
                raise ValueError("外部图库发生变化，请先重新加载")
        meta = load(verify_path(root, "metadata.json"))
        check(str(meta.get("applicationVersion", "")).startswith("4."), "仅支持 Eagle 4 测试库")
        tree = {f["id"]: f for f in folders(meta["folders"])}
        now = int(time.time() * 1000)
        if action == "search":
            q = data.get("query", "").casefold()
            result = []
            total = 0
            all_items = ctx.all_items() if ctx is not None else parser.get_all_items()
            for v in all_items:
                if q and q not in " ".join([v.name, v.annotation, *v.tags]).casefold():
                    continue
                total += 1
                if len(result) < 50:
                    result.append(summary(v))
            return dict(
                total=total, items=result, folders=[dict(id=i, name=f["name"]) for i, f in tree.items()]
            )
        item_id = data.get("id", "")
        if action == "folder":
            name = data["name"].strip()
            check(0 < len(name) <= 100, "请输入文件夹名称")
            if item_id:
                check(item_id in tree, "文件夹不存在")
                node = tree[item_id]
            else:
                node = dict(id=uid(), children=[], tags=[], description="", password="", passwordTips="")
                parent = data.get("parent", "")
                check(not parent or parent in tree, "父级文件夹不存在")
                (tree[parent].setdefault("children", []) if parent else meta["folders"]).append(node)
            node.update(name=name, modificationTime=now)
            meta["modificationTime"] = now
            commit(root, backup, {"metadata.json": meta}, ctx=ctx)
            return dict(id=node["id"], name=name)
        new = None
        changes = {}
        if action == "add":
            ext, (w, h), thumb, colors = image_parts(raw)
            digest = hashlib.sha256(raw).hexdigest()
            all_items = ctx.all_items() if ctx is not None else parser.get_all_items()
            for v in all_items:
                if not v.main_file_path or (v.size and v.size != len(raw)):
                    continue
                path = Path(v.main_file_path)
                if not path.is_file() or path.stat().st_size != len(raw) or path.resolve() != path:
                    continue
                if hashlib.sha256(path.read_bytes()).hexdigest() == digest:
                    return dict(duplicate=True, **summary(v))
            name = re.sub(r'[\\/:*?"<>|\x00-\x1f]', "_", data["name"]).strip(" .")[:64] or "Image"
            # Older readers reserve filenames containing "thumbnail" for previews.
            name = re.sub("thumbnail", "thumb-nail", name, flags=re.I)
            name = name.encode()[:210].decode(errors="ignore")
            item_id = uid()
            record = dict(
                id=item_id,
                name=name,
                ext=ext,
                width=w,
                height=h,
                size=len(raw),
                btime=now,
                mtime=now,
                isDeleted=False,
                tags=[],
                folders=[],
                url="",
                annotation="",
                star=0,
                palettes=colors,
            )
        else:
            check(action in ("get", "edit") and re.fullmatch(r"[a-zA-Z0-9_-]+", item_id), "无效操作或编号")
            v = ctx.get_item(item_id) if ctx is not None else parser.get_item(item_id)
            check(v is not None, "找不到可访问的素材")
            if action == "get":
                return summary(v)
            rel = f"images/{item_id}.info/metadata.json"
            record = load(verify_path(root, rel))
            check(record["id"] == item_id and not record.get("isDeleted"), "素材已变化")
            check(record.get("modificationTime", record.get("mtime", 0)) == v.mtime, "外部素材已变化，请重新加载")
            changes[rel] = record
        for optional, fallback in (("tags", []), ("folders", []), ("url", "")):
            if record.get(optional) is None:
                record[optional] = fallback
        for field in ["tags", "folders", "url", "annotation", "star"]:
            if field in data:
                record[field] = data[field]
        check(all(i in tree for i in record["folders"]), "未知或受保护的文件夹")
        check(not record["url"] or urlsplit(record["url"]).scheme in ("http", "https"), "来源需要 HTTP(S) 链接")
        record["tags"] = list(dict.fromkeys(t.strip() for t in record["tags"] if t.strip()))
        record.update(modificationTime=now, lastModified=now)
        if action == "add":
            new = (
                f"images/{item_id}.info",
                {f"{name}.{ext}": raw, f"{name}_thumbnail.{ext}": thumb, "metadata.json": encoded(record)},
            )
        times = load(verify_path(root, "mtime.json"), {})
        times[item_id] = now
        tags = load(verify_path(root, "tags.json"), {"starredTags": []})
        tags["historyTags"] = list(dict.fromkeys(tags.get("historyTags", []) + record["tags"]))
        changes.update({"mtime.json": times, "tags.json": tags})
        commit(root, backup, changes, new, ctx=ctx)
        result_item = ctx.get_item(item_id) if ctx is not None else parser.get_item(item_id)
        return dict(duplicate=False, **summary(result_item))
