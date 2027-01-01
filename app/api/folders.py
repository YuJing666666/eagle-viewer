import random
from typing import Annotated
from urllib.parse import unquote

from fastapi import APIRouter, Depends, HTTPException, Request

import app.api.vault_read as vr
from app.api.context import vault_ctx
from app.vault import filter_items_by_type, sort_items
from app.vault.parser import VALID_SORT_DIR, VALID_SORT_FIELDS, VALID_TYPE_FILTERS

router = APIRouter(prefix="/api", tags=["folders"])

VaultCtx = Annotated[dict | None, Depends(vault_ctx)]


def _normalize_paging(offset: int, limit: int) -> tuple[int, int]:
    return max(offset, 0), min(max(limit, 1), 500)


def _list_items(
    ctx: dict | None,
    items: list,
    sort: str,
    direction: str,
    type_filter: str,
    offset: int,
    limit: int,
) -> dict:
    order_dir = direction if direction in VALID_SORT_DIR else "desc"
    media_type = type_filter if type_filter in VALID_TYPE_FILTERS else "all"
    filtered = filter_items_by_type(items, media_type)
    total = len(filtered)
    if sort == "random":
        sliced = random.sample(filtered, min(limit, total)) if total else []
    else:
        order_by = sort if sort in VALID_SORT_FIELDS else "mtime"
        ordered = sort_items(filtered, order_by=order_by, order_dir=order_dir)
        sliced = ordered[offset:offset + limit]
    result = {
        "items": [vr.item_to_list_dict(ctx, item, include_folder_paths=True) for item in sliced],
        "total": total,
        "offset": offset,
        "limit": limit,
        "nextOffset": offset + len(sliced),
    }
    result["hasMore"] = result["nextOffset"] < total
    return result


@router.get("/tree")
def api_tree(ctx: VaultCtx = None):
    return {
        "folders": vr.folder_tree_to_dict(ctx, vr.get_folder_tree(ctx)),
        "smartFolders": vr.smart_folder_tree_to_dict(ctx, vr.get_smart_folder_tree(ctx)),
        "readonly": bool(ctx and ctx.get("readonly")),
    }


@router.get("/smart-folders/{smart_folder_id}/items")
def api_smart_folder_items(
    smart_folder_id: str,
    ctx: VaultCtx = None,
    sort: str = "mtime",
    dir: str = "desc",
    type: str = "all",
    offset: int = 0,
    limit: int = 120,
):
    node = vr.get_smart_folder(ctx, smart_folder_id)
    if node is None:
        raise HTTPException(status_code=404, detail="Smart folder not found")
    start, size = _normalize_paging(offset, limit)
    result = _list_items(ctx, vr.get_items_in_smart_folder(ctx, smart_folder_id), sort, dir, type, start, size)
    result["smartFolderId"] = node.id
    result["smartFolderName"] = node.name
    return result


@router.get("/items")
def api_all_items(
    ctx: VaultCtx = None,
    sort: str = "mtime",
    dir: str = "desc",
    type: str = "all",
    offset: int = 0,
    limit: int = 120,
):
    start, size = _normalize_paging(offset, limit)
    result = _list_items(ctx, vr.get_all_items(ctx), sort, dir, type, start, size)
    result["scope"] = "all"
    return result


@router.get("/folders/{folder_id}/items")
def api_folder_items(
    folder_id: str,
    ctx: VaultCtx = None,
    sort: str = "mtime",
    dir: str = "desc",
    type: str = "all",
    offset: int = 0,
    limit: int = 120,
):
    if vr.is_folder_locked(ctx, folder_id):
        raise HTTPException(
            status_code=423,
            detail="Folder is protected by Eagle and unavailable in remote Viewer",
        )
    start, size = _normalize_paging(offset, limit)
    result = _list_items(ctx, vr.get_items_in_folder(ctx, folder_id), sort, dir, type, start, size)
    result["folderId"] = folder_id
    result["subfolders"] = vr.get_subfolders(ctx, folder_id)
    return result


@router.get("/recent")
def api_recent(
    ctx: VaultCtx = None,
    days: int = 7,
    sort: str = "mtime",
    dir: str = "desc",
    type: str = "all",
    offset: int = 0,
    limit: int = 120,
):
    days = min(max(days, 1), 365)
    start, size = _normalize_paging(offset, limit)
    result = _list_items(ctx, vr.get_recent_items(ctx, days=days), sort, dir, type, start, size)
    result["days"] = days
    return result


@router.get("/tags")
def api_tags(ctx: VaultCtx = None):
    return {"tags": vr.get_all_tags(ctx)}


@router.get("/tags/{tag:path}/items")
def api_tag_items(
    tag: str,
    ctx: VaultCtx = None,
    sort: str = "mtime",
    dir: str = "desc",
    type: str = "all",
    offset: int = 0,
    limit: int = 120,
):
    start, size = _normalize_paging(offset, limit)
    tag_name = unquote(tag)
    result = _list_items(ctx, vr.get_items_by_tag(ctx, tag_name), sort, dir, type, start, size)
    result["tag"] = tag_name
    return result


@router.get("/search")
def api_search(
    ctx: VaultCtx = None,
    q: str = "",
    sort: str = "mtime",
    dir: str = "desc",
    type: str = "all",
    offset: int = 0,
    limit: int = 120,
):
    start, size = _normalize_paging(offset, limit)
    result = _list_items(ctx, vr.search_items(ctx, q), sort, dir, type, start, size)
    result["query"] = q
    return result
