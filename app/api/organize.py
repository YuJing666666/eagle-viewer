"""Session-only, journaled gallery operations."""

import hashlib
import re
import secrets
import shutil
import tempfile
import time
from pathlib import Path
from typing import Literal

from itsdangerous import BadSignature, URLSafeTimedSerializer
from pydantic import BaseModel, ConfigDict, Field

from app.vault import parser, writer


class Selection(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str = Field(pattern=r"^[a-zA-Z0-9_-]{1,100}$")
    name: str = Field("", max_length=120)
    mtime: int


class Request(BaseModel):
    model_config = ConfigDict(extra="forbid")
    op: Literal[
        "trash",
        "purge",
        "emptyBin",
        "restore",
        "bin",
        "rename",
        "tags",
        "folder",
        "color",
        "details",
        "properties",
        "move",
        "create",
        "renameFolder",
        "deleteFolder",
    ]
    items: list[Selection] = Field(default_factory=list, max_length=100)
    add: list[str] = Field(default_factory=list, max_length=100)
    remove: list[str] = Field(default_factory=list, max_length=100)
    folder: str = ""
    target: str = ""
    description: str | None = Field(None, max_length=1000)
    title: str = Field("", max_length=100)
    position: Literal["inside", "before", "after"] = "inside"
    star: int | None = Field(None, ge=0, le=5)
    annotation: str | None = Field(None, max_length=12000)
    color: str = Field("#000000", pattern="^#[0-9a-fA-F]{6}$")
    confirmation: str = Field("", max_length=512)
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


def _get_item(ctx, item_id):
    return ctx.get_item(item_id) if ctx is not None else parser.get_item(item_id)


def _all_items(ctx):
    return ctx.all_items() if ctx is not None else parser.get_all_items()


def _deleted_items(ctx):
    return ctx.get_deleted() if ctx is not None else parser.get_deleted_items()


def _lib_status(ctx):
    return ctx.library_status() if ctx is not None else parser.get_library_status()


def _load_lock(ctx):
    return ctx.load_lock if ctx is not None else parser._load_lock


def browse(p, ctx=None):
    if p.op == "bin":
        rows = [v for v in _deleted_items(ctx).values() if p.query.casefold() in v["name"].casefold()]
        rows.sort(key=lambda v: v["mtime"] or 0, reverse=True)
        return dict(total=len(rows), items=rows[p.offset : p.offset + 60])
    target = bytes.fromhex(p.color[1:])
    matches = []
    for v in _all_items(ctx):
        if not v.colors or p.query.casefold() not in v.name.casefold():
            continue
        distance = min(sum((a - b) ** 2 for a, b in zip(rgb, target)) for rgb in v.colors)
        if distance <= 90**2:
            matches.append((distance, v))
    matches.sort(key=lambda pair: pair[0])
    return dict(total=len(matches), items=[parser.item_to_dict(v) for _, v in matches[p.offset : p.offset + 60]])


def change_tree(root, backup, meta, p, ctx=None):
    roots = meta["folders"]
    check = writer.check
    check(isinstance(roots, list) and not any("parent" in node for node in roots), "仅支持嵌套文件夹树")
    entries = {}

    def visit(nodes, parents):
        for node in nodes:
            key = node["id"]
            check(key not in entries, "文件夹编号冲突")
            entries[key] = (node, nodes, parents)
            visit(node.get("children", []), parents + [key])

    visit(roots, [])
    locked = parser._collect_locked_folder_ids(roots)
    check(p.folder not in locked and p.target not in locked, "受保护的文件夹")
    check(not p.target or p.target in entries, "目标文件夹已变化")
    now = int(time.time() * 1000)
    if p.op == "create":
        node = dict(id=writer.uid(), children=[], tags=[], description="", password="", passwordTips="")
    else:
        check(p.folder in entries, "文件夹已变化")
        node, siblings, parents = entries[p.folder]
        check(not any(p.folder in entries[k][2] for k in locked), "包含受保护的子文件夹")
    if p.op == "deleteFolder":
        removed_ids: set[str] = set()

        def collect_ids(entry):
            removed_ids.add(entry["id"])
            for child in entry.get("children") or []:
                collect_ids(child)

        collect_ids(node)
        siblings.remove(node)
        meta["modificationTime"] = now
        changes: dict[str, object] = {"metadata.json": meta}
        times = writer.load(writer.verify_path(root, "mtime.json"), {})
        updated_items = 0
        candidate_ids: list[tuple[str, int]] = []
        for item in _all_items(ctx):
            if removed_ids.intersection(item.folders or ()):
                candidate_ids.append((item.id, item.mtime))
        for key, row in _deleted_items(ctx).items():
            candidate_ids.append((key, int(row.get("mtime") or 0)))
        for item_id, item_mtime in candidate_ids:
            rel = f"images/{item_id}.info/metadata.json"
            path = writer.verify_path(root, rel)
            if not path.exists():
                continue
            record = writer.load(path)
            old_folders = list(record.get("folders") or [])
            new_folders = [fid for fid in old_folders if fid not in removed_ids]
            if new_folders == old_folders:
                continue
            record["folders"] = new_folders
            stamp = max(now, item_mtime + 1, int(record.get("modificationTime", record.get("mtime", 0))) + 1)
            times[item_id] = stamp
            record.update(modificationTime=stamp, lastModified=stamp)
            changes[rel] = record
            updated_items += 1
        if updated_items:
            changes["mtime.json"] = times
        writer.commit(root, backup, changes, ctx=ctx)
        return dict(
            id=parents[-1] if parents else "",
            deleted=p.folder,
            name=node.get("name", ""),
            removedFolders=len(removed_ids),
            updatedItems=updated_items,
        )
    if p.op in ("create", "renameFolder"):
        name = p.title.strip()
        check(name and len(name) <= 100 and "/" not in name, "请输入有效文件夹名称")
        node["name"] = name
        if p.description is not None:
            node["description"] = p.description
    if p.op == "move":
        check(p.target != p.folder and (not p.target or p.folder not in entries[p.target][2]), "不能移入自身或子目录")
        siblings.remove(node)
    if p.op in ("create", "move"):
        if p.position == "inside":
            dest = entries[p.target][0].setdefault("children", []) if p.target else roots
            dest.append(node)
        else:
            check(bool(p.target), "请选择相邻文件夹")
            adjacent, dest, _ = entries[p.target]
            dest.insert(dest.index(adjacent) + int(p.position == "after"), node)
    node["modificationTime"] = now
    meta["modificationTime"] = now
    writer.commit(root, backup, {"metadata.json": meta}, ctx=ctx)
    return dict(id=node["id"], name=node["name"])


def run(root, backup, data, ctx=None):
    p = Request.model_validate(data)
    check = writer.check
    with writer.locked(root, backup, ctx=ctx), _load_lock(ctx):
        if ctx is None:
            check(root == parser._get_active_vault_root().resolve(), "资源库已切换")
        if p.op in ("purge", "emptyBin"):
            return purge(root, backup, p, ctx=ctx)
        if p.op in ("bin", "color"):
            return browse(p, ctx=ctx)
        if p.op in ("move", "create", "renameFolder", "deleteFolder"):
            check(not _lib_status(ctx)["changed"], "外部图库已变化，请重新加载")
            meta = writer.load(writer.verify_path(root, "metadata.json"))
            check(str(meta.get("applicationVersion", "")).startswith("4."), "仅支持 Eagle 4")
            return change_tree(root, backup, meta, p, ctx=ctx)
        check(p.items and len({i.id for i in p.items}) == len(p.items), "请重新选择素材")
        if p.op == "details":
            visible = [_get_item(ctx, i.id) for i in p.items]
            check(all(visible), "素材已变化")
            return dict(items=[dict(**writer.summary(v), mtime=v.mtime) for v in visible])
        check(not _lib_status(ctx)["changed"], "外部图库已变化，请重新加载")
        meta = writer.load(writer.verify_path(root, "metadata.json"))
        check(str(meta.get("applicationVersion", "")).startswith("4."), "仅支持 Eagle 4")
        folders = {f["id"] for f in writer.folders(meta["folders"])}
        deleted = _deleted_items(ctx)
        now = int(time.time() * 1000)
        changes, moves = {}, []
        updated = 0
        times = writer.load(writer.verify_path(root, "mtime.json"), {})
        for i in p.items:
            item = _get_item(ctx, i.id)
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
            if p.op == "properties":
                check(len(p.items) == 1, "请单独编辑素材")
                if i.name and i.name != item.name:
                    rename_files(root, item, i.name, moves)
                    record["name"] = i.name
                if p.star is not None:
                    record["star"] = p.star
                if p.annotation is not None:
                    record["annotation"] = p.annotation
            if p.op == "rename":
                rename_files(root, item, i.name, moves)
                record["name"] = i.name
            elif p.op in ("tags", "properties") and (p.add or p.remove):
                check(all(t.strip() and len(t) <= 100 for t in p.add), "标签无效")
                tags = [t for t in record.get("tags") or [] if t not in p.remove]
                record["tags"] = list(dict.fromkeys(tags + p.add))
                check(len(record["tags"]) <= 100, "标签过多")
            elif p.op == "folder":
                check(p.folder in folders, "目标文件夹不可用")
                old_folders = list(record.get("folders") or [])
                current = [f for f in old_folders if not p.target or f != p.target or f == p.folder]
                new_folders = list(dict.fromkeys(current + [p.folder]))
                if new_folders == old_folders:
                    continue
                record["folders"] = new_folders
            elif p.op in ("trash", "restore"):
                record["isDeleted"] = not restoring
            times[i.id] = max(now, i.mtime + 1)
            record.update(modificationTime=times[i.id], lastModified=times[i.id])
            changes[rel] = record
            updated += 1
        if not updated:
            return dict(count=0)
        changes["mtime.json"] = times
        if p.op in ("tags", "properties") and p.add:
            tags = writer.load(writer.verify_path(root, "tags.json"), {})
            tags["historyTags"] = list(dict.fromkeys((tags.get("historyTags") or []) + p.add))
            changes["tags.json"] = tags
        writer.commit(root, backup, changes, moves=moves, ctx=ctx)
        return dict(count=updated)


def bin_preview(root, key, ctx=None):
    """Only render a small raster for an accessible, deleted item."""
    import io
    from PIL import Image, ImageOps

    writer.check(re.fullmatch(r"[a-zA-Z0-9_-]{1,100}", key) and key in _deleted_items(ctx), "不可访问")
    directory = writer.verify_path(root, f"images/{key}.info")
    record = writer.load(writer.verify_path(directory, "metadata.json"))
    writer.check(record.get("id") == key and record.get("isDeleted"), "素材状态已变化")
    main, thumb = parser._find_main_file(directory, record)
    for filename in (thumb, main):
        path = Path(filename)
        if not filename or path.parent != directory or not path.is_file() or path.stat().st_size > writer.MAX_BYTES:
            continue
        try:
            with Image.open(path, formats=list(writer.FORMATS)) as img:
                if img.width * img.height > 32000000:
                    continue
                img.thumbnail((320, 320))
                out = io.BytesIO()
                ImageOps.exif_transpose(img).convert("RGBA").save(out, format="PNG")
                return out.getvalue()
        except (OSError, Image.DecompressionBombError):
            continue
    raise ValueError("无预览")

# Confirm the exact snapshot, including items beyond the visible page.
_confirm = URLSafeTimedSerializer(secrets.token_bytes(32), salt="bin-confirm")


def purge(root, backup, p, ctx=None):
    deleted = _deleted_items(ctx)
    check = writer.check
    check(not _lib_status(ctx)["changed"], "图库已变化，请刷新")
    if p.op == "emptyBin":
        check(not p.items, "清空操作不能指定单项")
        targets = {key: row["mtime"] for key, row in deleted.items()}
    else:
        targets = {item.id: item.mtime for item in p.items}
        check(len(targets) == len(p.items), "请勿重复选择")
    check(targets, "没有可删除的素材")
    for key, stamp in targets.items():
        check(re.fullmatch(r"[a-zA-Z0-9_-]{1,100}", key) and key in deleted
              and deleted[key]["mtime"] == stamp, "回收站已变化，请刷新")
    snapshot = hashlib.sha256(writer.encoded([str(root), p.op, sorted(targets.items())])).hexdigest()
    if not p.confirmation:
        return dict(count=len(targets), confirmation=_confirm.dumps(snapshot))
    try:
        check(_confirm.loads(p.confirmation, max_age=120) == snapshot, "回收站已变化，请重新确认")
    except BadSignature as exc:
        raise ValueError("确认已失效，请重新操作") from exc
    meta = writer.load(writer.verify_path(root, "metadata.json"))
    check(str(meta.get("applicationVersion", "")).startswith("4."), "仅支持 Eagle 4")
    folders = {f["id"] for f in writer.folders(meta["folders"])}
    times = writer.load(writer.verify_path(root, "mtime.json"), {})
    for key, stamp in targets.items():
        folder = writer.verify_path(root, f"images/{key}.info")
        record = writer.load(writer.verify_path(folder, "metadata.json"))
        check(record.get("id") == key and record.get("isDeleted") is True
              and record.get("modificationTime", record.get("mtime", 0)) == stamp
              and set(record.get("folders") or []) <= folders, "素材已变化或受保护")
        check(all(not f.is_symlink() and f.is_file() for f in folder.iterdir()), "素材目录含异常文件")
        times.pop(key, None)
    stage = Path(tempfile.mkdtemp(prefix=".purge-", dir=root))
    moves = [(f"images/{key}.info", f"{stage.name}/{key}.info") for key in targets]
    # Rollback restores the directories until the new library index is committed.
    writer.commit(root, backup, {"mtime.json": times}, moves=moves, reload_all=True, ctx=ctx)
    try:
        shutil.rmtree(stage)
    except OSError as exc:
        raise ValueError("已移出图库，磁盘清理未完成，请检查 NAS") from exc
    return dict(count=len(targets))
