"""Two-phase rating and tag edits with guarded undo."""

import hashlib
import time
from typing import Literal

from pydantic import BaseModel, Field

from app.vault import parser, writer


class Edit(BaseModel):
    op: Literal["rate", "merge", "undo"]
    ids: list[str] = Field(default_factory=list, max_length=100)
    star: int = Field(0, ge=0, le=5)
    source: str = Field("", max_length=100)
    target: str = Field("", max_length=100)
    revision: str = ""


def digest(rows):
    return hashlib.sha256(writer.encoded(rows)).hexdigest()


def run(root, backup, data, ctx=None):
    p = Edit.model_validate(data)
    check = writer.check
    _ll = ctx.load_lock if ctx is not None else parser._load_lock
    with writer.locked(root, backup, ctx=ctx), _ll:
        if ctx is None:
            check(root == parser._get_active_vault_root().resolve(), "图库已切换")
        _status = ctx.library_status() if ctx is not None else parser.get_library_status()
        check(not _status["changed"], "图库已变化，请重新加载")
        meta = writer.load(writer.verify_path(root, "metadata.json"))
        check(str(meta.get("applicationVersion", "")).startswith("4."), "仅支持 Eagle 4")
        available = {f["id"] for f in writer.folders(meta["folders"])}
        undo = backup / "last-curation.json"
        previous = {}
        if p.op == "undo":
            saved = writer.load(undo, {})
            check(p.revision and p.revision == saved.get("token"), "撤销记录已失效")
            previous = saved["rows"]
            ids = list(previous)
            field = saved["field"]
        elif p.op == "merge":
            check(
                p.source.strip() and p.target.strip() == p.target and p.target and p.source != p.target,
                "请选择不同标签",
            )
            ids = [v.id for v in (ctx.all_items() if ctx is not None else parser.get_all_items()) if p.source in (v.tags or [])]
            field = "tags"
        else:
            ids = list(dict.fromkeys(p.ids))
            field = "star"
        check(0 < len(ids) <= 3000, "没有匹配素材或超过 3000 项")
        changes, rows, reverse = {}, [], {}
        now = int(time.time() * 1000)
        times = writer.load(writer.verify_path(root, "mtime.json"), {})
        for key in ids:
            item = parser.get_item(key) if ctx is None else ctx.get_item(key)
            check(item is not None, "素材不可用")
            rel = f"images/{key}.info/metadata.json"
            record = writer.load(writer.verify_path(root, rel))
            stamp = record.get("modificationTime", record.get("mtime", 0))
            check(
                record["id"] == key
                and not record.get("isDeleted")
                and stamp == item.mtime
                and set(record.get("folders") or []) <= available,
                "素材已变化",
            )
            old = record.get(field) or ([] if field == "tags" else 0)
            if p.op == "undo":
                check(digest(record) == previous[key]["after"], "素材已再次修改，无法撤销")
                value = previous[key]["old"]
            elif field == "tags":
                check(p.source in old, "标签已变化")
                value = list(dict.fromkeys(p.target if v == p.source else v for v in old))
            else:
                value = p.star
            if old == value:
                continue
            rows.append(dict(id=key, name=item.name, stamp=stamp, old=old, value=value))
            times[key] = max(now, stamp + 1)
            record.update({field: value}, modificationTime=times[key], lastModified=times[key])
            changes[rel] = record
            reverse[key] = dict(old=old, after=digest(record))
        check(rows, "无需更改")
        if p.op != "undo":
            revision = digest(rows)
            if not p.revision:
                return dict(rows=rows, revision=revision)
            check(revision == p.revision, "预览已过期，请重新确认")
        changes["mtime.json"] = times
        writer.commit(root, backup, changes, ctx=ctx)
        token = writer.uid() if p.op != "undo" else ""
        writer.atomic(undo, writer.encoded(dict(token=token, rows=reverse, field=field)))
        return dict(count=len(rows), token=token)
