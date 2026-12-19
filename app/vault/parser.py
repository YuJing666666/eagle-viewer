"""
Parse Eagle vault on disk: library metadata.json (folder tree) and
images/*.info/metadata.json (items). Build in-memory cache for API.
"""
import hashlib
import json
import logging
import re
import threading
import time
from collections import OrderedDict
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

from app.config import LIBRARY_NAME, VAULT_ROOT, VAULT_ROOTS, VAULTS_DIR
from app.vault.models import FolderNode, ItemInfo, SmartFolderNode

logger = logging.getLogger(__name__)

# 应用版本（单一来源 = pyproject.toml），用于前端展示。
try:
    from importlib.metadata import version as _pkg_version
    APP_VERSION = _pkg_version("eagle-viewer")
except Exception:  # pragma: no cover - 未安装包时从 pyproject.toml 读取
    import tomllib
    _pyproject = Path(__file__).resolve().parents[2] / "pyproject.toml"
    try:
        with open(_pyproject, "rb") as _f:
            APP_VERSION = tomllib.load(_f)["project"]["version"]
    except Exception:
        APP_VERSION = "0.0.0"

# In-memory cache (filled on first request or startup)
_active_vault_root: Path | None = None
_vault_snapshots: OrderedDict[str, dict[str, Any]] = OrderedDict()
MAX_CACHED_LIBRARIES = 4
_folder_tree: list[FolderNode] = []
_folder_by_id: dict[str, FolderNode] = {}  # folder_id -> node (for path lookup)
_smart_folder_tree: list[SmartFolderNode] = []
_smart_folders_by_id: dict[str, SmartFolderNode] = {}
_items_by_smart_folder: dict[str, list[ItemInfo]] = {}
_smart_folder_counts: dict[str, int] = {}
_items_by_id: dict[str, ItemInfo] = {}
_deleted_items: dict[str, dict] = {}
_items_by_folder: dict[str, list[ItemInfo]] = {}  # folder_id -> items
_items_by_tag: dict[str, list[ItemInfo]] = {}
_tag_summary: list[dict] = []
_folder_counts: dict[str, int] = {}
_folder_path_cache: dict[str, str] = {}
_sort_cache: dict[tuple[tuple[str, ...], str, str], list[ItemInfo]] = {}
_locked_folder_ids: set[str] = set()
_last_load_stats: dict[str, Any] = {}
_loaded = False
_load_lock = threading.RLock()


def _is_eagle_library_dir(path: Path) -> bool:
    try:
        return path.is_dir() and (path / "metadata.json").is_file()
    except OSError:
        return False


def _library_id_for_path(path: Path) -> str:
    try:
        key = str(path.resolve())
    except OSError:
        key = str(path)
    return hashlib.sha1(key.encode("utf-8", errors="surrogatepass")).hexdigest()[:12]


def _library_name_for_path(path: Path) -> str:
    try:
        if LIBRARY_NAME and path.resolve() == Path(VAULT_ROOT).resolve():
            return LIBRARY_NAME
    except OSError:
        if LIBRARY_NAME and str(path) == str(VAULT_ROOT):
            return LIBRARY_NAME
    name = path.name or str(path)
    if name.lower().endswith(".library"):
        name = name[:-8]
    if name.lower() == "vault":
        return LIBRARY_NAME or "Eagle 资源库"
    return name


def _candidate_library_paths() -> list[Path]:
    candidates: list[Path] = []
    seen: set[str] = set()

    def add(p: Path) -> None:
        try:
            key = str(p.resolve())
        except OSError:
            key = str(p)
        if key in seen:
            return
        if _is_eagle_library_dir(p):
            seen.add(key)
            candidates.append(p)

    # 1. Explicit comma/semicolon separated list
    if VAULT_ROOTS:
        for raw in re.split(r"[,;]", VAULT_ROOTS):
            raw = raw.strip()
            if raw:
                add(Path(raw))

    # 2. Parent directory containing multiple Eagle libraries (supports 1 or 2 levels deep,
    # e.g. /vaults/LibA/metadata.json or /vaults/LibB/LibB.library/metadata.json)
    if VAULTS_DIR:
        parent = Path(VAULTS_DIR)
        if parent.is_dir():
            try:
                for child in sorted(parent.iterdir(), key=lambda p: p.name.lower()):
                    if not child.is_dir() or child.name.startswith("."):
                        continue
                    if _is_eagle_library_dir(child):
                        add(child)
                    else:
                        try:
                            for grand in sorted(child.iterdir(), key=lambda p: p.name.lower()):
                                if grand.is_dir() and not grand.name.startswith(".") and grand.name != "images":
                                    add(grand)
                        except OSError:
                            pass
            except OSError:
                pass

    # 3. Default VAULT_ROOT
    if VAULT_ROOT:
        add(Path(VAULT_ROOT))

    return candidates


def _get_active_vault_root() -> Path:
    if _active_vault_root is not None:
        return _active_vault_root
    default_root = Path(VAULT_ROOT)
    if _is_eagle_library_dir(default_root):
        return default_root
    candidates = _candidate_library_paths()
    if candidates:
        return candidates[0]
    return default_root


def discover_libraries() -> list[dict[str, Any]]:
    """Discover available Eagle libraries from VAULT_ROOTS, VAULTS_DIR, and VAULT_ROOT."""
    active_root = _get_active_vault_root()
    try:
        active_resolved = str(active_root.resolve())
    except OSError:
        active_resolved = str(active_root)
    libs: list[dict[str, Any]] = []
    for p in _candidate_library_paths():
        try:
            resolved = str(p.resolve())
        except OSError:
            resolved = str(p)
        libs.append({
            "id": _library_id_for_path(p),
            "name": _library_name_for_path(p),
            "path": str(p),
            "active": resolved == active_resolved,
        })
    if not libs:
        libs.append({
            "id": _library_id_for_path(active_root),
            "name": _library_name_for_path(active_root),
            "path": str(active_root),
            "active": True,
        })
    return libs


def get_active_library() -> dict[str, Any]:
    for lib in discover_libraries():
        if lib.get("active"):
            return lib
    root = _get_active_vault_root()
    return {
        "id": _library_id_for_path(root),
        "name": _library_name_for_path(root),
        "path": str(root),
        "active": True,
    }


def _restore_vault_snapshot(target_root: Path) -> bool:
    """Restore cached in-memory index for target_root if unchanged on disk."""
    global _folder_tree, _folder_by_id, _smart_folder_tree, _smart_folders_by_id, _items_by_smart_folder, _smart_folder_counts
    global _deleted_items, _items_by_id, _items_by_folder, _items_by_tag, _tag_summary, _folder_counts, _folder_path_cache, _sort_cache, _locked_folder_ids, _last_load_stats, _loaded
    try:
        key = str(target_root.resolve())
    except OSError:
        key = str(target_root)
    snap = _vault_snapshots.get(key)
    if not snap:
        return False
    expected_rev = str(snap["last_load_stats"].get("sourceShallowRevision") or "")
    if expected_rev and _source_revision(deep=False) != expected_rev:
        return False
    _vault_snapshots.move_to_end(key)
    _folder_tree = snap["folder_tree"]
    _folder_by_id = snap["folder_by_id"]
    _smart_folder_tree = snap["smart_folder_tree"]
    _smart_folders_by_id = snap["smart_folders_by_id"]
    _items_by_smart_folder = snap["items_by_smart_folder"]
    _smart_folder_counts = snap["smart_folder_counts"]
    _items_by_id = snap["items_by_id"]
    _deleted_items = snap["deleted"]
    _items_by_folder = snap["items_by_folder"]
    _items_by_tag = snap["items_by_tag"]
    _tag_summary = snap["tag_summary"]
    _folder_counts = snap["folder_counts"]
    _folder_path_cache = snap["folder_path_cache"]
    _sort_cache = snap["sort_cache"]
    _locked_folder_ids = snap["locked_folder_ids"]
    _last_load_stats = snap["last_load_stats"]
    _loaded = True
    logger.info("Vault switched instantaneously from cache (%s)", target_root)
    return True


def switch_library(library_id: str) -> dict[str, Any]:
    """Switch the active Eagle library (reusing in-memory snapshot when unchanged)."""
    global _active_vault_root
    target = None
    for lib in discover_libraries():
        if lib["id"] == library_id:
            target = lib
            break
    if target is None:
        raise ValueError(f"Unknown library id: {library_id}")
    with _load_lock:
        _active_vault_root = Path(target["path"])
        if not _restore_vault_snapshot(_active_vault_root):
            load_vault()
    return {
        "ok": True,
        "library": get_active_library(),
        "stats": get_cache_stats(),
        "status": get_library_status(deep=False),
    }


_item_stamps: dict[str, bytes] = {}


def _stamp(label: str, path: Path) -> bytes:
    try:
        stat = path.stat()
        value = f"{label}\0{stat.st_mtime_ns}\0{stat.st_size}\n"
    except OSError:
        value = f"{label}\0missing\n"
    return value.encode("utf-8", errors="surrogatepass")


def _write_revision(item_id: str | list[str] | None) -> str:
    root = _get_active_vault_root()
    for key in (item_id if isinstance(item_id, list) else [item_id] if item_id else []):
        label = key + ".info"
        _item_stamps[label] = _stamp(label, root / "images" / label / "metadata.json")
    digest = hashlib.sha256()
    digest.update(_stamp("library", root / "metadata.json"))
    digest.update(_stamp("images", root / "images"))
    for name in sorted(_item_stamps):
        digest.update(_item_stamps[name])
    return digest.hexdigest()[:24]


def _source_revision(deep: bool = False, remember: bool = False) -> str:
    """Return a read-only fingerprint of the mounted Eagle library.

    The shallow form is intentionally cheap enough for foreground polling. The
    deep form also includes every item metadata file and is used less often to
    catch tag or note edits that do not add a new ``.info`` folder.
    """
    root = _get_active_vault_root()
    images_dir = root / "images"
    digest = hashlib.sha256()

    if remember:
        _item_stamps.clear()

    def add_stat(label: str, path: Path) -> None:
        stamp = _stamp(label, path)
        if remember and label.endswith(".info"):
            _item_stamps[label] = stamp
        digest.update(stamp)

    add_stat("library", root / "metadata.json")
    add_stat("images", images_dir)
    if deep and images_dir.is_dir():
        try:
            info_dirs = sorted(
                (entry for entry in images_dir.iterdir() if entry.is_dir() and entry.name.endswith(".info")),
                key=lambda entry: entry.name,
            )
        except OSError:
            info_dirs = []
        for info_dir in info_dirs:
            add_stat(info_dir.name, info_dir / "metadata.json")
    return digest.hexdigest()[:24]

# Used only for preferring image/video as thumbnail; main file can be any type
PREFERRED_MEDIA_EXTENSIONS = {
    ".bmp", ".gif", ".heic", ".heif", ".ico", ".jpeg", ".jpg", ".png",
    ".svg", ".tif", ".tiff", ".webp", ".avif", ".jfif", ".jxl",
    ".mp4", ".webm", ".mov", ".m4v", ".mp3", ".wav", ".m4a", ".aac", ".flac", ".ogg",
    ".pdf", ".txt", ".doc", ".docx", ".xls", ".xlsx", ".ppt", ".pptx",
    ".psd", ".ai", ".sketch", ".fig", ".xd", ".ttf", ".otf", ".woff", ".woff2",
}

# Type filter: image, video, document, audio, other (ext lowercase without dot)
IMAGE_EXTS = {"bmp", "gif", "heic", "heif", "ico", "jpeg", "jpg", "png", "svg", "tif", "tiff", "webp", "avif", "jfif", "jxl"}
VIDEO_EXTS = {"mp4", "webm", "mov", "m4v", "avi", "mkv", "flv", "wmv"}
AUDIO_EXTS = {"mp3", "wav", "m4a", "aac", "flac", "ogg", "wma"}
DOCUMENT_EXTS = {"pdf", "txt", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "xmind", "mindnode", "graffle", "numbers", "psd", "ai", "sketch", "fig", "xd", "ttf", "otf", "woff", "woff2"}
VALID_TYPE_FILTERS = {"all", "image", "video", "document", "audio", "other"}
VALID_SORT_FIELDS = {"mtime", "btime", "name", "size", "ext"}
VALID_SORT_DIR = {"asc", "desc"}


def _load_library_metadata() -> dict[str, Any]:
    path = _get_active_vault_root() / "metadata.json"
    if not path.exists():
        return {"folders": []}
    with open(path, "r", encoding="utf-8") as f:
        return json.load(f)


def _normalize_folders_data(lib: dict[str, Any]) -> list[dict]:
    """Extract folder tree as list of root nodes. Handles array, { children: [] }, single root, or { "0": f0, "1": f1 }."""
    raw = lib.get("folders")
    if isinstance(raw, list):
        return raw
    if isinstance(raw, dict):
        if "children" in raw and isinstance(raw["children"], list):
            return raw["children"]
        if "id" in raw and "children" not in raw:
            return [raw]
        vals = [v for v in raw.values() if isinstance(v, dict) and v.get("id") is not None]
        if vals:
            return vals
    return []


def _collect_locked_folder_ids(folders_data: list[dict]) -> set[str]:
    """Return password-protected folder IDs and every descendant ID."""
    locked: set[str] = set()
    if not folders_data:
        return locked
    is_flat = any("parent" in entry for entry in folders_data)
    if is_flat:
        by_id = {str(entry.get("id")): entry for entry in folders_data if entry.get("id") is not None}
        locked.update(folder_id for folder_id, entry in by_id.items() if entry.get("password"))
        changed = True
        while changed:
            changed = False
            for folder_id, entry in by_id.items():
                parent_id = str(entry.get("parent")) if entry.get("parent") is not None else ""
                if folder_id not in locked and parent_id in locked:
                    locked.add(folder_id)
                    changed = True
        return locked

    def visit(entry: dict, inherited_locked: bool = False) -> None:
        folder_id = str(entry.get("id")) if entry.get("id") is not None else ""
        entry_locked = inherited_locked or bool(entry.get("password"))
        if entry_locked and folder_id:
            locked.add(folder_id)
        for child in entry.get("children", []):
            if isinstance(child, dict):
                visit(child, entry_locked)

    for entry in folders_data:
        visit(entry)
    return locked


def _build_folder_node(data: dict[str, Any], locked_folder_ids: set[str], parent_id: str | None = None) -> FolderNode:
    """Build one node from nested format (has 'children' array). Sets parent so path from root works."""
    node_id = str(data["id"]) if data.get("id") is not None else ""
    node = FolderNode(
        id=node_id,
        name=data.get("name", ""),
        description=data.get("description", ""),
        parent=str(data["parent"]) if data.get("parent") is not None else (str(parent_id) if parent_id else None),
        locked=node_id in locked_folder_ids,
        children=[],
    )
    if node.locked:
        return node
    for child in data.get("children", []):
        child_node = _build_folder_node(child, locked_folder_ids, parent_id=node.id)
        node.children.append(child_node)
    return node


def _build_folder_tree_from_flat(folders_data: list[dict], locked_folder_ids: set[str]) -> list[FolderNode]:
    """Build tree from flat list where each folder has optional 'parent' id."""
    if not folders_data:
        return []
    nodes: dict[str, FolderNode] = {}
    for f in folders_data:
        nid = str(f["id"]) if f.get("id") is not None else ""
        pid = f.get("parent")
        n = FolderNode(
            id=nid,
            name=f.get("name", ""),
            description=f.get("description", ""),
            parent=str(pid) if pid is not None else None,
            locked=nid in locked_folder_ids,
            children=[],
        )
        nodes[n.id] = n
    roots: list[FolderNode] = []
    for n in nodes.values():
        if n.parent is None or n.parent == "" or n.parent not in nodes:
            roots.append(n)
        elif not nodes[n.parent].locked:
            nodes[n.parent].children.append(n)
    return roots


def _build_folder_tree(folders_data: list[dict], locked_folder_ids: set[str]) -> list[FolderNode]:
    """Build folder tree. Supports both nested (children) and flat (parent) format."""
    if not folders_data:
        return []
    first = folders_data[0]
    # If any folder has 'parent' key, treat as flat list
    if "parent" in first or any("parent" in f for f in folders_data):
        return _build_folder_tree_from_flat(folders_data, locked_folder_ids)
    roots: list[FolderNode] = []
    for f in folders_data:
        roots.append(_build_folder_node(f, locked_folder_ids, parent_id=None))
    return roots


def _find_main_file(info_dir: Path, meta: dict) -> tuple[str, str]:
    """Return (main_file_path, thumbnail_path). Any file except metadata/thumbnail is valid as main."""
    vault_root = _get_active_vault_root().resolve()
    main_path = ""
    main_candidate_media = ""  # prefer image/video for "main" if multiple
    thumb_path = ""
    for f in sorted(info_dir.iterdir(), key=lambda p: p.name.lower()):
        if f.is_dir():
            continue
        name_lower = f.name.lower()
        if name_lower == "metadata.json":
            continue
        if "thumbnail" in name_lower:
            try:
                resolved_thumb = f.resolve(strict=True)
            except OSError:
                continue
            if not resolved_thumb.is_relative_to(vault_root):
                logger.warning("Skipping Vault thumbnail outside root: %s", f)
                continue
            thumb_path = str(resolved_thumb)
            continue
        try:
            resolved_path = f.resolve(strict=True)
        except OSError:
            continue
        if not resolved_path.is_relative_to(vault_root):
            logger.warning("Skipping Vault file outside root: %s", f)
            continue
        resolved = str(resolved_path)
        if not main_path:
            main_path = resolved
        if f.suffix.lower() in PREFERRED_MEDIA_EXTENSIONS and not main_candidate_media:
            main_candidate_media = resolved
    # Prefer a known media file as main when present (for preview); else use first file
    if main_candidate_media:
        main_path = main_candidate_media
    return main_path, thumb_path


def _normalize_item_folder_ids(raw_folders: Any) -> list[str]:
    """Normalize item metadata 'folders' to list of folder id strings. Handles array, dict, or single value."""
    if raw_folders is None:
        return []
    if isinstance(raw_folders, list):
        return [str(x) for x in raw_folders if x is not None]
    if isinstance(raw_folders, dict):
        # e.g. {"0": "id1", "1": "id2"} -> use values
        return [str(v) for v in raw_folders.values() if v is not None]
    return [str(raw_folders)]


def _normalize_source_domain(value: str) -> str:
    raw = (value or "").strip().lower()
    if not raw:
        return ""
    candidate = raw if "://" in raw else f"https://{raw}"
    host = urlparse(candidate).hostname or raw.split("/", 1)[0]
    if host.startswith("www."):
        host = host[4:]
    return host[:255]


def _nonnegative_float(value: Any) -> float:
    try:
        return max(0.0, float(value or 0))
    except (TypeError, ValueError):
        return 0.0


def _load_items(locked_folder_ids: set[str], item_id: str | None = None, deleted=None) -> tuple[dict[str, ItemInfo], dict[str, list[ItemInfo]], dict[str, int]]:
    active_root = _get_active_vault_root()
    images_dir = active_root / "images"
    vault_root = active_root.resolve()
    by_id: dict[str, ItemInfo] = {}
    by_folder: dict[str, list[ItemInfo]] = {}
    stats = {
        "info_dirs": 0,
        "loaded_items": 0,
        "skipped_missing_metadata": 0,
        "skipped_bad_metadata": 0,
        "skipped_deleted": 0,
        "skipped_locked_items": 0,
        "skipped_missing_file": 0,
    }

    if not images_dir.exists():
        return by_id, by_folder, stats

    # Sorted traversal keeps index order deterministic across filesystems
    # (APFS vs ext4 enumerate directories differently).
    entries = [images_dir / f"{item_id}.info"] if item_id else sorted(images_dir.iterdir(), key=lambda entry: entry.name)
    for subdir in entries:
        if not subdir.is_dir() or not subdir.name.endswith(".info"):
            continue
        stats["info_dirs"] += 1
        meta_path = subdir / "metadata.json"
        if not meta_path.exists():
            stats["skipped_missing_metadata"] += 1
            logger.warning("Skipping item %s: metadata.json missing", subdir.name)
            continue
        try:
            if not meta_path.resolve(strict=True).is_relative_to(vault_root):
                stats["skipped_bad_metadata"] += 1
                logger.warning("Skipping metadata outside Vault root: %s", meta_path)
                continue
        except OSError:
            stats["skipped_bad_metadata"] += 1
            logger.warning("Skipping unresolved metadata: %s", meta_path)
            continue
        try:
            with open(meta_path, "r", encoding="utf-8") as f:
                meta = json.load(f)
        except (json.JSONDecodeError, OSError) as exc:
            stats["skipped_bad_metadata"] += 1
            logger.warning("Skipping item %s: unreadable metadata (%s)", subdir.name, exc)
            continue
        if not isinstance(meta, dict) or "id" not in meta:
            stats["skipped_bad_metadata"] += 1
            logger.warning("Skipping item %s: metadata has no id", subdir.name)
            continue
        if meta.get("isDeleted"):
            if (deleted is not None and meta["id"] == subdir.stem
                    and not locked_folder_ids.intersection(_normalize_item_folder_ids(meta.get("folders")))):
                deleted[meta["id"]] = dict(id=meta["id"], name=meta.get("name", ""), ext=meta.get("ext", ""),
                                           mtime=meta.get("modificationTime", meta.get("mtime", 0)))
            stats["skipped_deleted"] += 1
            logger.debug("Skipping item %s: marked deleted", subdir.name)
            continue

        raw_folders = meta.get("folders", [])
        folder_ids = _normalize_item_folder_ids(raw_folders)
        if any(folder_id in locked_folder_ids for folder_id in folder_ids):
            stats["skipped_locked_items"] += 1
            logger.debug("Skipping item %s: belongs to locked folder", subdir.name)
            continue

        main_path, thumb_path = _find_main_file(subdir, meta)
        if not main_path:
            stats["skipped_missing_file"] += 1
            logger.warning("Skipping item %s: no main file found", subdir.name)
            continue
        item = ItemInfo(
            id=meta["id"],
            name=meta.get("name", ""),
            ext=meta.get("ext", ""),
            folders=folder_ids,
            width=meta.get("width", 0),
            height=meta.get("height", 0),
            size=meta.get("size", 0),
            tags=meta.get("tags", []),
            url=meta.get("url", ""),
            annotation=meta.get("annotation", ""),
            duration=_nonnegative_float(meta.get("duration")),
            bpm=_nonnegative_float(meta.get("bpm")),
            star=int(meta.get("star") or 0),
            btime=meta.get("btime", meta.get("creationTime", 0)),
            mtime=meta.get("modificationTime", meta.get("mtime", 0)),
            main_file_path=main_path,
            thumbnail_path=thumb_path,
            colors=[entry["color"] for entry in (meta["palettes"][:5] if isinstance(meta.get("palettes"), list) else [])
                    if isinstance(entry, dict) and isinstance(entry.get("color"), list)
                    and len(entry["color"]) == 3 and all(type(c) is int and 0 <= c <= 255 for c in entry["color"])],
        )
        by_id[item.id] = item
        stats["loaded_items"] += 1
        for fid in folder_ids:
            by_folder.setdefault(fid, []).append(item)

    return by_id, by_folder, stats


def _build_tag_index(items_by_id: dict[str, ItemInfo]) -> tuple[dict[str, list[ItemInfo]], list[dict]]:
    by_tag: dict[str, list[ItemInfo]] = {}
    counts: dict[str, int] = {}
    for item in items_by_id.values():
        for tag in item.tags or []:
            if not tag:
                continue
            by_tag.setdefault(tag, []).append(item)
            counts[tag] = counts.get(tag, 0) + 1
    summary = [
        {"name": name, "count": count}
        for name, count in sorted(counts.items(), key=lambda pair: (-pair[1], pair[0].lower()))
    ]
    return by_tag, summary


def _collect_folder_by_id(nodes: list[FolderNode], out: dict) -> None:
    for n in nodes:
        if n.id:
            out[n.id] = n
            # Index by int too when id is numeric (Eagle may use number in JSON)
            try:
                if str(int(n.id)) == n.id:
                    out[int(n.id)] = n
            except (ValueError, TypeError):
                pass
        _collect_folder_by_id(n.children, out)


def _find_node_in_tree(nodes: list[FolderNode], folder_id: str) -> FolderNode | None:
    """Find folder node by id by walking the tree (fallback when not in _folder_by_id)."""
    fid = str(folder_id).strip() if folder_id is not None else ""
    if not fid:
        return None
    for n in nodes:
        if str(n.id).strip() == fid:
            return n
        found = _find_node_in_tree(n.children, folder_id)
        if found:
            return found
    return None


def _path_from_node(node: FolderNode) -> str:
    """Build path string from node to root using parent chain."""
    parts: list[str] = []
    while node:
        parts.append(node.name or "(未命名)")
        if not node.parent:
            break
        parent = _folder_by_id.get(str(node.parent))
        if not parent:
            break
        node = parent
    parts.reverse()
    return " / ".join(parts)


def _get_folder_path(folder_id: str) -> str:
    """Return path string like 'Root / Sub / Leaf' for the folder."""
    fid = str(folder_id).strip() if folder_id is not None else ""
    if not fid:
        return ""
    if fid in _folder_path_cache:
        return _folder_path_cache[fid]
    node = _folder_by_id.get(fid)
    if not node:
        # Try int key in case library/item use numeric id
        try:
            if str(int(fid)) == fid:
                node = _folder_by_id.get(int(fid))
        except (ValueError, TypeError):
            pass
    if not node:
        node = _find_node_in_tree(_folder_tree, fid)
        if node and fid and fid not in _folder_by_id:
            _folder_by_id[fid] = node
    if not node:
        _folder_path_cache[fid] = ""
        return ""
    path = _path_from_node(node)
    _folder_path_cache[fid] = path
    return path


def get_folder_path(folder_id: str) -> str:
    ensure_loaded()
    return _get_folder_path(folder_id)


def get_folder_paths_for_item(item: ItemInfo) -> list[str]:
    """Return list of folder path strings (root to leaf) for each folder this item belongs to."""
    ensure_loaded()
    paths: list[str] = []
    for fid in item.folders or []:
        p = _get_folder_path(fid)
        if p and p not in paths:
            paths.append(p)
    return paths


def get_subfolders(folder_id: str) -> list[dict]:
    """Return direct children of the folder: [{id, name}, ...]."""
    ensure_loaded()
    fid = str(folder_id) if folder_id is not None else ""
    node = _folder_by_id.get(fid)
    if not node or node.locked:
        return []
    return [{"id": c.id, "name": c.name or "(未命名)", "locked": c.locked} for c in node.children]


def _compute_folder_counts(
    nodes: list[FolderNode],
    items_by_folder: dict[str, list[ItemInfo]],
) -> dict[str, int]:
    counts: dict[str, int] = {}

    def walk(node: FolderNode) -> int:
        total = len(items_by_folder.get(node.id, []))
        for child in node.children:
            total += walk(child)
        counts[node.id] = total
        return total

    for node in nodes:
        walk(node)
    return counts


def _build_smart_folder_tree(raw_list: Any) -> list[SmartFolderNode]:
    if not isinstance(raw_list, list):
        return []
    nodes: list[SmartFolderNode] = []
    for entry in raw_list:
        if not isinstance(entry, dict) or not entry.get("id"):
            continue
        nodes.append(
            SmartFolderNode(
                id=str(entry["id"]),
                name=str(entry.get("name") or "(未命名)"),
                description=str(entry.get("description") or ""),
                conditions=entry.get("conditions") if isinstance(entry.get("conditions"), list) else [],
                children=_build_smart_folder_tree(entry.get("children") or []),
            )
        )
    return nodes


def _eval_smart_rule(item: ItemInfo, rule: dict[str, Any]) -> bool:
    prop = str(rule.get("property") or "").strip().lower()
    method = str(rule.get("method") or "equal").strip()
    val = rule.get("value")

    def str_match(actual: str, expected: Any) -> bool:
        a = (actual or "").lower()
        e = str(expected or "").lower()
        if method in ("equal", "is"):
            return a == e
        if method in ("notEqual", "isNot"):
            return a != e
        if method in ("contain", "include"):
            return e in a
        if method in ("notContain", "exclude"):
            return e not in a
        if method == "startWith":
            return a.startswith(e)
        if method == "endWith":
            return a.endswith(e)
        if method == "empty":
            return a == ""
        if method == "notEmpty":
            return a != ""
        if method == "regex":
            try:
                return bool(re.search(str(expected or ""), actual or "", re.IGNORECASE))
            except re.error:
                return False
        return False

    def num_match(actual: float, expected: Any) -> bool:
        if method == "between" and isinstance(expected, (list, tuple)) and len(expected) >= 2:
            try:
                return float(expected[0]) <= actual <= float(expected[1])
            except (TypeError, ValueError):
                return False
        try:
            e = float(expected)
        except (TypeError, ValueError):
            return False
        if method == "equal":
            return actual == e
        if method == "notEqual":
            return actual != e
        if method in ("greater", "gt"):
            return actual > e
        if method in ("greaterOrEqual", "gte"):
            return actual >= e
        if method in ("less", "lt"):
            return actual < e
        if method in ("lessOrEqual", "lte"):
            return actual <= e
        return False

    if prop in ("type", "ext"):
        if isinstance(val, list):
            lows = {str(v).lower().lstrip(".") for v in val}
            ext = (item.ext or "").lower().lstrip(".")
            return (ext in lows) if method not in ("notEqual", "notContain", "exclude") else (ext not in lows)
        return str_match((item.ext or "").lstrip("."), str(val or "").lstrip("."))
    if prop == "name":
        return str_match(item.name, val)
    if prop == "url":
        return str_match(item.url, val)
    if prop in ("annotation", "note"):
        return str_match(item.annotation, val)
    if prop in ("tags", "tag"):
        tags_lower = [str(t).lower() for t in (item.tags or [])]
        if method == "empty":
            return len(tags_lower) == 0
        if method == "notEmpty":
            return len(tags_lower) > 0
        expected_list = [str(v).lower() for v in (val if isinstance(val, list) else [val]) if v is not None]
        if method in ("equal", "include", "contain", "union"):
            return any(t in tags_lower for t in expected_list)
        if method == "intersection":
            return all(t in tags_lower for t in expected_list)
        if method in ("notEqual", "notContain", "exclude"):
            return all(t not in tags_lower for t in expected_list)
        return False
    if prop in ("folders", "folder"):
        fids = [str(f) for f in (item.folders or [])]
        if method == "empty":
            return len(fids) == 0
        if method == "notEmpty":
            return len(fids) > 0
        expected_list = [str(v) for v in (val if isinstance(val, list) else [val]) if v is not None]
        if method in ("equal", "include", "contain", "union"):
            return any(f in fids for f in expected_list)
        if method in ("notEqual", "notContain", "exclude"):
            return all(f not in fids for f in expected_list)
        return False
    if prop == "width":
        return num_match(float(item.width or 0), val)
    if prop == "height":
        return num_match(float(item.height or 0), val)
    if prop in ("size", "fileSize".lower()):
        return num_match(float(item.size or 0), val)
    if prop in ("star", "rating"):
        return num_match(float(item.star or 0), val)
    if prop == "duration":
        return num_match(float(item.duration or 0), val)
    if prop == "btime":
        return num_match(float(item.btime or 0), val)
    if prop == "mtime":
        return num_match(float(item.mtime or 0), val)
    return False


def _match_smart_conditions(item: ItemInfo, conditions: list[dict[str, Any]]) -> bool:
    if not conditions:
        return False
    for group in conditions:
        if not isinstance(group, dict):
            continue
        rules = group.get("rules")
        if not isinstance(rules, list) or not rules:
            continue
        match_mode = str(group.get("match") or "AND").upper()
        if match_mode == "OR":
            matched = any(_eval_smart_rule(item, r) for r in rules if isinstance(r, dict))
        else:
            matched = all(_eval_smart_rule(item, r) for r in rules if isinstance(r, dict))
        if str(group.get("boolean") or "TRUE").upper() == "FALSE":
            matched = not matched
        if not matched:
            return False
    return True


def _build_smart_folder_index(
    nodes: list[SmartFolderNode],
    items: list[ItemInfo],
) -> tuple[dict[str, SmartFolderNode], dict[str, list[ItemInfo]], dict[str, int]]:
    by_id: dict[str, SmartFolderNode] = {}
    items_by_sf: dict[str, list[ItemInfo]] = {}
    counts: dict[str, int] = {}

    def walk(node: SmartFolderNode) -> None:
        by_id[node.id] = node
        matched = [it for it in items if _match_smart_conditions(it, node.conditions)]
        items_by_sf[node.id] = matched
        counts[node.id] = len(matched)
        for child in node.children:
            walk(child)

    for n in nodes:
        walk(n)
    return by_id, items_by_sf, counts


def refresh_written_item(item_id: str | list[str] | None) -> None:
    """Rebuild derived indexes from RAM, reading only the changed item from disk."""
    with _load_lock:
        _publish_vault(True, item_id)


def load_vault() -> None:
    with _load_lock:
        _publish_vault(False, None)


def _publish_vault(incremental: bool, item_id: str | list[str] | None) -> None:
    """Load vault from disk and populate global cache."""
    global _folder_tree, _folder_by_id, _smart_folder_tree, _smart_folders_by_id, _items_by_smart_folder, _smart_folder_counts
    global _deleted_items, _items_by_id, _items_by_folder, _items_by_tag, _tag_summary, _folder_counts, _folder_path_cache, _sort_cache, _locked_folder_ids, _last_load_stats, _loaded
    started = time.time()
    active_root = _get_active_vault_root()
    lib = _load_library_metadata()
    folders_data = _normalize_folders_data(lib)
    locked_folder_ids = _collect_locked_folder_ids(folders_data)
    folder_tree = _build_folder_tree(folders_data, locked_folder_ids)
    folder_by_id: dict[str, FolderNode] = {}
    _collect_folder_by_id(folder_tree, folder_by_id)
    incremental = incremental and _loaded and locked_folder_ids == _locked_folder_ids
    if incremental:
        items_by_id = _items_by_id.copy()
        deleted = _deleted_items.copy()
        for key in (item_id if isinstance(item_id, list) else [item_id] if item_id else []):
            deleted.pop(key, None)
            updated, _, _ = _load_items(locked_folder_ids, key, deleted)
            if key in deleted:
                items_by_id.pop(key, None)
            elif key in updated:
                items_by_id[key] = updated[key]
            else:
                raise ValueError("无法从原生库读回素材")
        items_by_folder = {}
        for item in items_by_id.values():
            for folder_id in item.folders:
                items_by_folder.setdefault(folder_id, []).append(item)
        load_stats = {k: v for k, v in _last_load_stats.items() if k.startswith("skipped_")}
        load_stats["loaded_items"] = len(items_by_id)
    else:
        deleted = {}
        items_by_id, items_by_folder, load_stats = _load_items(locked_folder_ids, deleted=deleted)
    items_by_tag, tag_summary = _build_tag_index(items_by_id)
    folder_counts = _compute_folder_counts(folder_tree, items_by_folder)
    smart_folder_tree = _build_smart_folder_tree(lib.get("smartFolders", []))
    smart_folders_by_id, items_by_smart_folder, smart_folder_counts = _build_smart_folder_index(
        smart_folder_tree, list(items_by_id.values())
    )
    elapsed_ms = int((time.time() - started) * 1000)
    logger.info(
        "Vault loaded (%s): %d folders, %d smart folders, %d items, %d tags, %d locked folders in %dms (skipped: %s)",
        active_root,
        len(folder_by_id),
        len(smart_folders_by_id),
        len(items_by_id),
        len(items_by_tag),
        len(locked_folder_ids),
        elapsed_ms,
        ", ".join(f"{k}={v}" for k, v in load_stats.items() if v),
    )
    cache_stats = {
        "folders": len(folder_by_id),
        "smartFolders": len(smart_folders_by_id),
        "items": len(items_by_id),
        "tags": len(items_by_tag),
        "lockedFolders": len(locked_folder_ids),
    }

    with _load_lock:
        _folder_tree = folder_tree
        _folder_by_id = folder_by_id
        _smart_folder_tree = smart_folder_tree
        _smart_folders_by_id = smart_folders_by_id
        _items_by_smart_folder = items_by_smart_folder
        _smart_folder_counts = smart_folder_counts
        _deleted_items = deleted
        _items_by_id = items_by_id
        _items_by_folder = items_by_folder
        _items_by_tag = items_by_tag
        _tag_summary = tag_summary
        _folder_counts = folder_counts
        _folder_path_cache = {}
        _sort_cache = {}
        _locked_folder_ids = locked_folder_ids
        _last_load_stats = {
            **cache_stats,
            **load_stats,
            "loadDurationMs": elapsed_ms,
            "loadedAt": int(time.time() * 1000),
            "vaultRoot": str(active_root),
            "libraryName": _library_name_for_path(active_root),
            "sourceRevision": _write_revision(item_id) if incremental else _source_revision(deep=True, remember=True),
            "sourceShallowRevision": _source_revision(deep=False),
        }
        _loaded = True
        try:
            snap_key = str(active_root.resolve())
        except OSError:
            snap_key = str(active_root)
        _vault_snapshots[snap_key] = {
            "folder_tree": _folder_tree,
            "folder_by_id": _folder_by_id,
            "smart_folder_tree": _smart_folder_tree,
            "smart_folders_by_id": _smart_folders_by_id,
            "items_by_smart_folder": _items_by_smart_folder,
            "smart_folder_counts": _smart_folder_counts,
            "items_by_id": _items_by_id,
            "deleted": _deleted_items,
            "items_by_folder": _items_by_folder,
            "items_by_tag": _items_by_tag,
            "tag_summary": _tag_summary,
            "folder_counts": _folder_counts,
            "folder_path_cache": _folder_path_cache,
            "sort_cache": _sort_cache,
            "locked_folder_ids": _locked_folder_ids,
            "last_load_stats": _last_load_stats,
        }
        _vault_snapshots.move_to_end(snap_key)
        while len(_vault_snapshots) > MAX_CACHED_LIBRARIES:
            _vault_snapshots.popitem(last=False)


def ensure_loaded() -> None:
    if _loaded:
        return
    with _load_lock:
        if not _loaded:
            load_vault()


def get_cache_stats() -> dict[str, int]:
    ensure_loaded()
    return dict(_last_load_stats)


def get_library_status(deep: bool = False) -> dict[str, Any]:
    """Report whether the mounted library changed since the last index load."""
    ensure_loaded()
    cached_key = "sourceRevision" if deep else "sourceShallowRevision"
    observed_revision = _source_revision(deep=deep)
    cached_revision = str(_last_load_stats.get(cached_key) or "")
    return {
        "ok": True,
        "changed": bool(cached_revision and observed_revision != cached_revision),
        "mode": "deep" if deep else "shallow",
        "revision": cached_revision,
        "observedRevision": observed_revision,
        "version": APP_VERSION,
        "loadedAt": int(_last_load_stats.get("loadedAt") or 0),
        "stats": {
            "folders": int(_last_load_stats.get("folders") or 0),
            "items": int(_last_load_stats.get("items") or 0),
            "tags": int(_last_load_stats.get("tags") or 0),
        },
    }


def get_folder_tree() -> list[FolderNode]:
    ensure_loaded()
    return _folder_tree


def get_item(item_id: str) -> ItemInfo | None:
    ensure_loaded()
    return _items_by_id.get(item_id)


def get_items_in_folder(folder_id: str) -> list[ItemInfo]:
    ensure_loaded()
    fid = str(folder_id) if folder_id is not None else ""
    if fid in _locked_folder_ids:
        return []
    return _items_by_folder.get(fid, [])


def is_folder_locked(folder_id: str) -> bool:
    ensure_loaded()
    return str(folder_id) in _locked_folder_ids


def get_deleted_items():
    return _deleted_items.copy()


def get_all_items() -> list[ItemInfo]:
    """Return all items (flat list, no folder structure)."""
    ensure_loaded()
    return list(_items_by_id.values())


def get_all_tags() -> list[dict]:
    """Return all tags with counts: [{name, count}, ...] sorted by count desc."""
    ensure_loaded()
    return list(_tag_summary)


def get_items_by_tag(tag: str) -> list[ItemInfo]:
    """Return items that have the given tag (case-sensitive match)."""
    ensure_loaded()
    if not tag:
        return []
    return list(_items_by_tag.get(tag, []))


def search_items(q: str) -> list[ItemInfo]:
    """Search by keyword in name, tags, annotation, or file extension (case-insensitive)."""
    ensure_loaded()
    if not q or not q.strip():
        return []
    key = q.strip().lower().lstrip(".")
    out: list[ItemInfo] = []
    for item in _items_by_id.values():
        if key in (item.name or "").lower():
            out.append(item)
        elif any(key in (t or "").lower() for t in item.tags):
            out.append(item)
        elif key in (item.annotation or "").lower():
            out.append(item)
        elif item.ext and key == (item.ext or "").lower():
            # Match file extension: "pdf", ".pdf" -> ext "pdf"
            out.append(item)
    return out


def _item_type(ext: str) -> str:
    e = (ext or "").strip().lower().lstrip(".")
    if e in IMAGE_EXTS:
        return "image"
    if e in VIDEO_EXTS:
        return "video"
    if e in AUDIO_EXTS:
        return "audio"
    if e in DOCUMENT_EXTS:
        return "document"
    return "other"


def filter_items_by_type(items: list[ItemInfo], type_filter: str) -> list[ItemInfo]:
    """Filter items by type: all, image, video, document, audio, other."""
    if not type_filter or type_filter.lower() == "all":
        return items
    t = type_filter.lower().strip()
    if t not in VALID_TYPE_FILTERS:
        return items
    return [it for it in items if _item_type(it.ext) == t]


def sort_items(
    items: list[ItemInfo],
    order_by: str = "mtime",
    order_dir: str = "desc",
) -> list[ItemInfo]:
    """Sort items by mtime, btime, name, size, or ext. dir: asc | desc."""
    if not items:
        return []
    ob = order_by.lower() if order_by else "mtime"
    od = (order_dir or "desc").lower()
    if ob not in VALID_SORT_FIELDS:
        ob = "mtime"
    if od not in VALID_SORT_DIR:
        od = "desc"
    reverse = od == "desc"

    def key_mtime(it: ItemInfo):
        return it.mtime or 0

    def key_btime(it: ItemInfo):
        return it.btime or 0

    def key_name(it: ItemInfo):
        return (it.name or "").lower()

    def key_size(it: ItemInfo):
        return it.size or 0

    def key_ext(it: ItemInfo):
        return (it.ext or "").lower()

    key_fn = {"mtime": key_mtime, "btime": key_btime, "name": key_name, "size": key_size, "ext": key_ext}[ob]
    cache_key = (tuple(str(item.id) for item in items), ob, od)
    cached = _sort_cache.get(cache_key)
    if cached is not None:
        return list(cached)
    ordered = sorted(items, key=key_fn, reverse=reverse)
    if len(_sort_cache) >= 128:
        _sort_cache.pop(next(iter(_sort_cache)))
    _sort_cache[cache_key] = ordered
    return list(ordered)


def get_recent_items(days: int = 7) -> list[ItemInfo]:
    """Items added or modified in the last N days (by mtime, ms)."""
    ensure_loaded()
    if days <= 0:
        return []
    now_ms = int(time.time() * 1000)
    cutoff = now_ms - days * 24 * 60 * 60 * 1000
    return [it for it in _items_by_id.values() if (it.mtime or 0) >= cutoff]


def folder_tree_to_dict(nodes: list[FolderNode]) -> list[dict]:
    ensure_loaded()
    return [
        {
            "id": n.id,
            "name": n.name,
            "description": n.description or "",
            "children": [] if n.locked else folder_tree_to_dict(n.children),
            "count": 0 if n.locked else _folder_counts.get(n.id, 0),
            "locked": n.locked,
        }
        for n in nodes
    ]


def get_smart_folder_tree() -> list[SmartFolderNode]:
    ensure_loaded()
    return _smart_folder_tree


def get_smart_folder(smart_folder_id: str) -> SmartFolderNode | None:
    ensure_loaded()
    return _smart_folders_by_id.get(str(smart_folder_id))


def get_items_in_smart_folder(smart_folder_id: str) -> list[ItemInfo]:
    ensure_loaded()
    return list(_items_by_smart_folder.get(str(smart_folder_id), []))


def smart_folder_tree_to_dict(nodes: list[SmartFolderNode]) -> list[dict]:
    ensure_loaded()
    return [
        {
            "id": n.id,
            "name": n.name,
            "description": n.description or "",
            "count": _smart_folder_counts.get(n.id, 0),
            "children": smart_folder_tree_to_dict(n.children),
        }
        for n in nodes
    ]


def item_to_dict(item: ItemInfo, include_folder_paths: bool = False) -> dict:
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
        "sourceDomain": _normalize_source_domain(item.url),
        "annotation": item.annotation or "",
        "duration": item.duration or 0,
        "bpm": item.bpm or 0,
        "btime": item.btime,
        "star": item.star,
        "mtime": item.mtime,
        "hasThumbnail": bool(item.thumbnail_path),
    }
    if include_folder_paths:
        d["folderPaths"] = get_folder_paths_for_item(item)
    return d


def item_to_list_dict(item: ItemInfo, include_folder_paths: bool = False) -> dict:
    """Return the collection payload without the potentially large note field."""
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
        "sourceDomain": _normalize_source_domain(item.url),
        "duration": item.duration or 0,
        "bpm": item.bpm or 0,
        "btime": item.btime,
        "star": item.star,
        "mtime": item.mtime,
        "hasThumbnail": bool(item.thumbnail_path),
    }
    if include_folder_paths:
        result["folderPaths"] = get_folder_paths_for_item(item)
    return result
