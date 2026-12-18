"""Session-only, journaled gallery operations."""

import re
import time
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from app.vault import parser, writer


class Selection(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str = Field(pattern=r"^[a-zA-Z0-9_-]{1,100}$")
    name: str = Field("", max_length=120)
    mtime: int


class Request(BaseModel):
    model_config = ConfigDict(extra="forbid")
    op: Literal["trash", "restore", "bin", "rename", "tags", "folder", "color", "details"]
    items: list[Selection] = Field(default_factory=list, max_length=100)
    add: list[str] = Field(default_factory=list, max_length=100)
    remove: list[str] = Field(default_factory=list, max_length=100)
    folder: str = ""
    color: str = Field("#000000", pattern="^#[0-9a-fA-F]{6}$")
    offset: int = Field(0, ge=0)
    query: str = Field("", max_length=200)


def rename_files(root, item, name, moves):
    writer.check(
        name
        and name == name.strip(" .")
        and len(name.encode()) <= 200
        and not re.search(r'[\\/:*?"<>|\x00-\x1f]|thumbnail', name, re.I),
        "名称无效或过长",
    )
    for path, suffix in [(item.main_file_path, ""), (item.thumbnail_path, "_thumbnail")]:
        if not path:
            continue
        src = Path(path)
        writer.check(src.parent == root / "images" / (item.id + ".info") and src.is_file(), "原文件位置异常")
        dest = src.with_name(name + suffix + src.suffix)
        if src != dest:
            writer.check(not dest.exists() and dest.name.lower() != "metadata.json", "同名文件已存在")
            moves.append([str(src.relative_to(root)), str(dest.relative_to(root))])


def browse(p):
    if p.op == "bin":
        rows = [v for v in parser.get_deleted_items().values() if p.query.casefold() in v["name"].casefold()]
        rows.sort(key=lambda v: v["mtime"] or 0, reverse=True)
        return dict(total=len(rows), items=rows[p.offset : p.offset + 60])
    target = bytes.fromhex(p.color[1:])
    matches = []
    for v in parser.get_all_items():
        if not v.colors or p.query.casefold() not in v.name.casefold():
            continue
        distance = min(sum((a - b) ** 2 for a, b in zip(rgb, target)) for rgb in v.colors)
        if distance <= 90**2:
            matches.append((distance, v))
    matches.sort(key=lambda pair: pair[0])
    return dict(total=len(matches), items=[parser.item_to_dict(v) for _, v in matches[p.offset : p.offset + 60]])


def run(root, backup, data):
    p = Request.model_validate(data)
    check = writer.check
    with writer.locked(root, backup), parser._load_lock:
        check(root == parser._get_active_vault_root().resolve(), "资源库已切换")
        if p.op in ("bin", "color"):
            return browse(p)
        check(p.items and len({i.id for i in p.items}) == len(p.items), "请重新选择素材")
        if p.op == "details":
            visible = [parser.get_item(i.id) for i in p.items]
            check(all(visible), "素材已变化")
            return dict(items=[dict(**writer.summary(v), mtime=v.mtime) for v in visible])
        check(not parser.get_library_status()["changed"], "外部图库已变化，请重新加载")
        meta = writer.load(writer.verify_path(root, "metadata.json"))
        check(str(meta.get("applicationVersion", "")).startswith("4."), "仅支持 Eagle 4")
        folders = {f["id"] for f in writer.folders(meta["folders"])}
        deleted = parser.get_deleted_items()
        now = int(time.time() * 1000)
        changes, moves = {}, []
        times = writer.load(writer.verify_path(root, "mtime.json"), {})
        for i in p.items:
            item = parser.get_item(i.id)
            restoring = p.op == "restore"
            check(i.id in deleted if restoring else item is not None, "素材不可访问或已变化")
            rel = f"images/{i.id}.info/metadata.json"
            record = writer.load(writer.verify_path(root, rel))
            check(
                record["id"] == i.id
                and bool(record.get("isDeleted")) == restoring
                and record.get("modificationTime", record.get("mtime", 0)) == i.mtime,
                "素材已变化，请刷新",
            )
            check(set(record.get("folders") or []) <= folders, "未知或受保护的文件夹")
            if p.op == "rename":
                rename_files(root, item, i.name, moves)
                record["name"] = i.name
            elif p.op == "tags":
                check(all(t.strip() and len(t) <= 100 for t in p.add), "标签无效")
                tags = [t for t in record.get("tags") or [] if t not in p.remove]
                record["tags"] = list(dict.fromkeys(tags + p.add))
                check(len(record["tags"]) <= 100, "标签过多")
            elif p.op == "folder":
                check(p.folder in folders, "目标文件夹不可用")
                record["folders"] = list(dict.fromkeys((record.get("folders") or []) + [p.folder]))
            else:
                record["isDeleted"] = not restoring
            times[i.id] = max(now, i.mtime + 1)
            record.update(modificationTime=times[i.id], lastModified=times[i.id])
            changes[rel] = record
        changes["mtime.json"] = times
        if p.op == "tags" and p.add:
            tags = writer.load(writer.verify_path(root, "tags.json"), {})
            tags["historyTags"] = list(dict.fromkeys((tags.get("historyTags") or []) + p.add))
            changes["tags.json"] = tags
        writer.commit(root, backup, changes, moves=moves)
        return dict(count=len(p.items))
