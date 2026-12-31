"""
Context-aware wrappers around vault read functions.

Each function accepts an optional ``ctx`` dict (from ``api/context.py``).
When ``ctx`` is None the global primary vault state in ``parser.py`` is used,
identical to the original behaviour.  When ``ctx`` is a snapshot dict from
``registry.py`` the read is served from that snapshot instead.
"""
from __future__ import annotations

import time
from typing import Any

from app.vault.models import FolderNode, ItemInfo, SmartFolderNode
from app.vault import parser


def _snap(ctx: dict[str, Any] | None, key: str, default):
    if ctx is None:
        return default
    return ctx.get(key, default)


# ---------------------------------------------------------------------------
# Tree / folder reads
# ---------------------------------------------------------------------------

def get_folder_tree(ctx: dict | None) -> list[FolderNode]:
    if ctx is None:
        return parser.get_folder_tree()
    parser.ensure_loaded()
    return ctx["folder_tree"]


def get_smart_folder_tree(ctx: dict | None) -> list[SmartFolderNode]:
    if ctx is None:
        return parser.get_smart_folder_tree()
    parser.ensure_loaded()
    return ctx["smart_folder_tree"]


def get_smart_folder(ctx: dict | None, smart_folder_id: str) -> SmartFolderNode | None:
    if ctx is None:
        return parser.get_smart_folder(smart_folder_id)
    parser.ensure_loaded()
    return ctx["smart_folders_by_id"].get(str(smart_folder_id))


def get_items_in_smart_folder(ctx: dict | None, smart_folder_id: str) -> list[ItemInfo]:
    if ctx is None:
        return parser.get_items_in_smart_folder(smart_folder_id)
    parser.ensure_loaded()
    return list(ctx["items_by_smart_folder"].get(str(smart_folder_id), []))


def folder_tree_to_dict(ctx: dict | None, nodes: list[FolderNode]) -> list[dict]:
    if ctx is None:
        return parser.folder_tree_to_dict(nodes)
    parser.ensure_loaded()
    folder_counts = ctx["folder_counts"]
    return [
        {
            "id": n.id,
            "name": n.name,
            "description": n.description or "",
            "children": [] if n.locked else folder_tree_to_dict(ctx, n.children),
            "count": 0 if n.locked else folder_counts.get(n.id, 0),
            "locked": n.locked,
        }
        for n in nodes
    ]


def smart_folder_tree_to_dict(ctx: dict | None, nodes: list[SmartFolderNode]) -> list[dict]:
    if ctx is None:
        return parser.smart_folder_tree_to_dict(nodes)
    parser.ensure_loaded()
    smart_folder_counts = ctx["smart_folder_counts"]
    return [
        {
            "id": n.id,
            "name": n.name,
            "description": n.description or "",
            "count": smart_folder_counts.get(n.id, 0),
            "children": smart_folder_tree_to_dict(ctx, n.children),
        }
        for n in nodes
    ]


def get_subfolders(ctx: dict | None, folder_id: str) -> list[dict]:
    if ctx is None:
        return parser.get_subfolders(folder_id)
    parser.ensure_loaded()
    fid = str(folder_id) if folder_id is not None else ""
    node = ctx["folder_by_id"].get(fid)
    if not node or node.locked:
        return []
    return [{"id": c.id, "name": c.name or "(未命名)", "locked": c.locked} for c in node.children]


def is_folder_locked(ctx: dict | None, folder_id: str) -> bool:
    if ctx is None:
        return parser.is_folder_locked(folder_id)
    parser.ensure_loaded()
    return str(folder_id) in ctx["locked_folder_ids"]


# ---------------------------------------------------------------------------
# Item reads
# ---------------------------------------------------------------------------

def get_all_items(ctx: dict | None) -> list[ItemInfo]:
    if ctx is None:
        return parser.get_all_items()
    parser.ensure_loaded()
    return list(ctx["items_by_id"].values())


def get_items_in_folder(ctx: dict | None, folder_id: str) -> list[ItemInfo]:
    if ctx is None:
        return parser.get_items_in_folder(folder_id)
    parser.ensure_loaded()
    fid = str(folder_id) if folder_id is not None else ""
    locked = ctx["locked_folder_ids"]
    if fid in locked:
        return []
    return ctx["items_by_folder"].get(fid, [])


def get_all_tags(ctx: dict | None) -> list[dict]:
    if ctx is None:
        return parser.get_all_tags()
    parser.ensure_loaded()
    return list(ctx["tag_summary"])


def get_items_by_tag(ctx: dict | None, tag: str) -> list[ItemInfo]:
    if ctx is None:
        return parser.get_items_by_tag(tag)
    parser.ensure_loaded()
    if not tag:
        return []
    return list(ctx["items_by_tag"].get(tag, []))


def get_recent_items(ctx: dict | None, days: int = 7) -> list[ItemInfo]:
    if ctx is None:
        return parser.get_recent_items(days)
    parser.ensure_loaded()
    if days <= 0:
        return []
    now_ms = int(time.time() * 1000)
    cutoff = now_ms - days * 24 * 60 * 60 * 1000
    return [it for it in ctx["items_by_id"].values() if (it.mtime or 0) >= cutoff]


def search_items(ctx: dict | None, q: str) -> list[ItemInfo]:
    if ctx is None:
        return parser.search_items(q)
    parser.ensure_loaded()
    if not q or not q.strip():
        return []
    key = q.strip().lower().lstrip(".")
    out: list[ItemInfo] = []
    for item in ctx["items_by_id"].values():
        if key in (item.name or "").lower():
            out.append(item)
        elif any(key in (t or "").lower() for t in item.tags):
            out.append(item)
        elif key in (item.annotation or "").lower():
            out.append(item)
        elif item.ext and key == (item.ext or "").lower():
            out.append(item)
    return out


def get_item(ctx: dict | None, item_id: str) -> ItemInfo | None:
    if ctx is None:
        return parser.get_item(item_id)
    parser.ensure_loaded()
    return ctx["items_by_id"].get(item_id)


def get_folder_paths_for_item(ctx: dict | None, item: ItemInfo) -> list[str]:
    if ctx is None:
        return parser.get_folder_paths_for_item(item)
    parser.ensure_loaded()
    folder_path_cache: dict[str, str] = ctx["folder_path_cache"]
    folder_by_id = ctx["folder_by_id"]
    paths: list[str] = []
    for fid in item.folders or []:
        if fid in folder_path_cache:
            path = folder_path_cache[fid]
        else:
            node = folder_by_id.get(str(fid))
            if node:
                path = _build_folder_path(node, folder_by_id)
                folder_path_cache[fid] = path
            else:
                path = ""
                folder_path_cache[fid] = path
        if path and path not in paths:
            paths.append(path)
    return paths


def _build_folder_path(node: FolderNode, folder_by_id: dict) -> str:
    parts: list[str] = []
    current = node
    while current:
        parts.append(current.name or "(未命名)")
        if not current.parent:
            break
        parent = folder_by_id.get(str(current.parent))
        if not parent:
            break
        current = parent
    parts.reverse()
    return " / ".join(parts)


def item_to_list_dict(ctx: dict | None, item: ItemInfo, include_folder_paths: bool = False) -> dict:
    result = {
        "id": item.id,
        "name": item.name,
        "ext": item.ext,
        "folders": item.folders or [],
        "width": item.width,
        "height": item.height,
        "size": item.size,
        "tags": item.tags or [],
        "url": item.url or "",
        "sourceDomain": parser._normalize_source_domain(item.url),
        "duration": item.duration or 0,
        "bpm": item.bpm or 0,
        "btime": item.btime,
        "star": item.star,
        "mtime": item.mtime,
        "hasThumbnail": bool(item.thumbnail_path),
    }
    if include_folder_paths:
        result["folderPaths"] = get_folder_paths_for_item(ctx, item)
    return result


def item_to_dict(ctx: dict | None, item: ItemInfo, include_folder_paths: bool = False) -> dict:
    d = {
        "id": item.id,
        "name": item.name,
        "ext": item.ext,
        "folders": item.folders or [],
        "width": item.width,
        "height": item.height,
        "size": item.size,
        "tags": item.tags or [],
        "url": item.url or "",
        "sourceDomain": parser._normalize_source_domain(item.url),
        "annotation": item.annotation or "",
        "duration": item.duration or 0,
        "bpm": item.bpm or 0,
        "btime": item.btime,
        "star": item.star,
        "mtime": item.mtime,
        "hasThumbnail": bool(item.thumbnail_path),
    }
    if include_folder_paths:
        d["folderPaths"] = get_folder_paths_for_item(ctx, item)
    return d
