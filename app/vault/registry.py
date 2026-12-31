"""
Read-only registry for extra Eagle libraries declared via EAGLE_EXTRA_LIBRARIES.

Each extra library is loaded independently into its own snapshot dict and is
NEVER mixed with the primary vault's global state in parser.py.  Studio / MCP
writes always go to the primary vault (EAGLE_VAULT_ROOT / VAULT_ROOT) and are
completely unaffected by which extra library a browser session is viewing.
"""
from __future__ import annotations

import hashlib
import logging
import threading
import time
from pathlib import Path
from typing import Any

from app.config import EAGLE_EXTRA_LIBRARIES, LIBRARY_NAME, VAULT_ROOT

logger = logging.getLogger(__name__)

# ---------------------------------------------------------------------------
# Parse EAGLE_EXTRA_LIBRARIES environment variable
# ---------------------------------------------------------------------------
# Format: semicolon-separated entries, each either
#   /absolute/path/to/Some.library
#   /absolute/path/to/Some.library:Display Name
# ---------------------------------------------------------------------------

def _parse_extra_entries() -> list[tuple[Path, str]]:
    """Return [(path, display_name), ...] for every valid extra library entry."""
    raw = EAGLE_EXTRA_LIBRARIES
    if not raw:
        return []
    entries: list[tuple[Path, str]] = []
    seen: set[str] = set()
    for token in raw.split(";"):
        token = token.strip()
        if not token:
            continue
        # Last colon separates optional display name, but only when it doesn't
        # look like a Windows drive letter (single char before colon).
        colon = token.rfind(":")
        if colon > 1:
            path_str = token[:colon].strip()
            display = token[colon + 1:].strip()
        else:
            path_str = token
            display = ""
        if not path_str:
            continue
        p = Path(path_str)
        try:
            key = str(p.resolve())
        except OSError:
            key = str(p)
        # Skip if same as primary vault
        try:
            primary_key = str(Path(VAULT_ROOT).resolve())
        except OSError:
            primary_key = str(VAULT_ROOT)
        if key == primary_key or key in seen:
            continue
        seen.add(key)
        if not display:
            display = p.name
            if display.lower().endswith(".library"):
                display = display[:-8]
        entries.append((p, display))
    return entries


_EXTRA_ENTRIES: list[tuple[Path, str]] = _parse_extra_entries()

# ---------------------------------------------------------------------------
# Per-library snapshot cache (independent of parser.py global state)
# ---------------------------------------------------------------------------

_snapshots: dict[str, dict[str, Any]] = {}   # lib_id -> snapshot
_snap_lock = threading.RLock()


def _library_id_for_path(path: Path) -> str:
    try:
        key = str(path.resolve())
    except OSError:
        key = str(path)
    return hashlib.sha1(key.encode("utf-8", errors="surrogatepass")).hexdigest()[:12]


def _is_eagle_library_dir(path: Path) -> bool:
    try:
        return path.is_dir() and (path / "metadata.json").is_file()
    except OSError:
        return False


# ---------------------------------------------------------------------------
# Snapshot builder (self-contained; mirrors parser's loading logic minimally)
# ---------------------------------------------------------------------------

def _load_snapshot(library_root: Path, display_name: str) -> dict[str, Any]:
    """Load an Eagle library into an independent snapshot dict."""
    from app.vault.parser import (
        _build_folder_tree,
        _build_smart_folder_index,
        _build_smart_folder_tree,
        _build_tag_index,
        _collect_folder_by_id,
        _collect_locked_folder_ids,
        _compute_folder_counts,
        _library_name_for_path,
        _load_items,
        _load_library_metadata,
        _normalize_folders_data,
    )

    started = time.time()
    lib = _load_library_metadata(library_root)

    folders_data = _normalize_folders_data(lib)
    locked_folder_ids = _collect_locked_folder_ids(folders_data)
    folder_tree = _build_folder_tree(folders_data, locked_folder_ids)

    folder_by_id: dict[str, Any] = {}
    _collect_folder_by_id(folder_tree, folder_by_id)

    deleted: dict[str, dict] = {}
    items_by_id, items_by_folder, load_stats = _load_items(
        locked_folder_ids, deleted=deleted, root=library_root
    )
    items_by_tag, tag_summary = _build_tag_index(items_by_id)
    folder_counts = _compute_folder_counts(folder_tree, items_by_folder)
    smart_folder_tree = _build_smart_folder_tree(lib.get("smartFolders", []))
    smart_folders_by_id, items_by_smart_folder, smart_folder_counts = _build_smart_folder_index(
        smart_folder_tree, list(items_by_id.values())
    )
    elapsed_ms = int((time.time() - started) * 1000)
    lib_name = display_name or _library_name_for_path(library_root)
    logger.info(
        "Extra library loaded (%s): %d items, %d folders in %dms",
        library_root, len(items_by_id), len(folder_by_id), elapsed_ms,
    )
    snap = {
        "library_root": library_root,
        "library_name": lib_name,
        "readonly": True,
        "folder_tree": folder_tree,
        "folder_by_id": folder_by_id,
        "smart_folder_tree": smart_folder_tree,
        "smart_folders_by_id": smart_folders_by_id,
        "items_by_smart_folder": items_by_smart_folder,
        "smart_folder_counts": smart_folder_counts,
        "items_by_id": items_by_id,
        "deleted": deleted,
        "items_by_folder": items_by_folder,
        "items_by_tag": items_by_tag,
        "tag_summary": tag_summary,
        "folder_counts": folder_counts,
        "folder_path_cache": {},
        "sort_cache": {},
        "locked_folder_ids": locked_folder_ids,
        "last_load_stats": {
            "folders": len(folder_by_id),
            "smartFolders": len(smart_folders_by_id),
            "items": len(items_by_id),
            "tags": len(items_by_tag),
            "lockedFolders": len(locked_folder_ids),
            **load_stats,
            "loadDurationMs": elapsed_ms,
            "loadedAt": int(time.time() * 1000),
            "vaultRoot": str(library_root),
            "libraryName": lib_name,
        },
    }
    return snap


# ---------------------------------------------------------------------------
# Public API
# ---------------------------------------------------------------------------

def discover_extra_libraries() -> list[dict[str, Any]]:
    """Return metadata dicts for every configured extra library (not the primary)."""
    result = []
    for path, display_name in _EXTRA_ENTRIES:
        lib_id = _library_id_for_path(path)
        result.append({
            "id": lib_id,
            "name": display_name,
            "path": str(path),
            "active": False,       # caller sets active flag per session
            "readonly": True,
            "available": _is_eagle_library_dir(path),
        })
    return result


def get_extra_snapshot(lib_id: str) -> dict[str, Any] | None:
    """Return (and lazily load) the snapshot for an extra library by id.

    Returns None when lib_id does not refer to any configured extra library.
    """
    # Find the entry matching this lib_id
    target: tuple[Path, str] | None = None
    for path, display_name in _EXTRA_ENTRIES:
        if _library_id_for_path(path) == lib_id:
            target = (path, display_name)
            break
    if target is None:
        return None

    path, display_name = target
    with _snap_lock:
        if lib_id not in _snapshots:
            if not _is_eagle_library_dir(path):
                logger.warning("Extra library not accessible: %s", path)
                return None
            _snapshots[lib_id] = _load_snapshot(path, display_name)
        return _snapshots[lib_id]


def is_extra_library(lib_id: str) -> bool:
    """Return True when lib_id refers to a configured extra (read-only) library."""
    for path, _ in _EXTRA_ENTRIES:
        if _library_id_for_path(path) == lib_id:
            return True
    return False


def preload_all() -> None:
    """Eagerly load all extra libraries (called at startup when configured)."""
    for path, display_name in _EXTRA_ENTRIES:
        lib_id = _library_id_for_path(path)
        get_extra_snapshot(lib_id)
