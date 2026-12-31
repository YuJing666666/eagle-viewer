"""
Registry for extra Eagle libraries declared via EAGLE_EXTRA_LIBRARIES.

Each extra library is loaded independently into its own snapshot dict and is
NEVER mixed with the primary vault's global state in parser.py.  MCP writes
always go to the primary vault (EAGLE_VAULT_ROOT / VAULT_ROOT) and are
completely unaffected by which extra library a browser session is viewing.

Extra libraries are read-only by default.  Append ``:rw`` to an entry to
enable full Studio write support for that library.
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
#   /absolute/path/to/Some.library:Display Name:rw   (writable)
#   /absolute/path/to/Some.library:rw                (writable, name from path)
# ---------------------------------------------------------------------------

def _parse_extra_entries() -> list[tuple[Path, str, bool]]:
    """Return [(path, display_name, writable), ...] for every valid extra library entry."""
    raw = EAGLE_EXTRA_LIBRARIES
    if not raw:
        return []
    entries: list[tuple[Path, str, bool]] = []
    seen: set[str] = set()
    for token in raw.split(";"):
        token = token.strip()
        if not token:
            continue
        # Strip optional :rw / :ro suffix BEFORE display-name parsing so a
        # display name that happens to contain "rw" is not misread.
        writable = False
        lower = token.lower()
        if lower.endswith(":rw"):
            writable = True
            token = token[:-3]
        elif lower.endswith(":ro"):
            token = token[:-3]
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
        entries.append((p, display, writable))
    return entries


_EXTRA_ENTRIES: list[tuple[Path, str, bool]] = _parse_extra_entries()

# ---------------------------------------------------------------------------
# Per-library write locks (one RLock per writable extra library)
# ---------------------------------------------------------------------------

_extra_locks: dict[str, threading.RLock] = {}
_extra_locks_guard = threading.Lock()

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

def _load_snapshot(library_root: Path, display_name: str, writable: bool = False) -> dict[str, Any]:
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
        "readonly": not writable,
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

def get_extra_entry(lib_id: str) -> tuple[Path, str, bool] | None:
    """Return (path, display_name, writable) for a configured extra library id."""
    for entry in _EXTRA_ENTRIES:
        if _library_id_for_path(entry[0]) == lib_id:
            return entry
    return None


def is_extra_library(lib_id: str) -> bool:
    """Return True when lib_id refers to a configured extra library."""
    return get_extra_entry(lib_id) is not None


def is_extra_library_writable(lib_id: str) -> bool:
    """Return True only when the extra library was declared with :rw."""
    entry = get_extra_entry(lib_id)
    return bool(entry and entry[2])


def get_extra_lock(lib_id: str) -> threading.RLock:
    """Return the per-library writer lock (one RLock per writable extra library)."""
    with _extra_locks_guard:
        lock = _extra_locks.get(lib_id)
        if lock is None:
            lock = threading.RLock()
            _extra_locks[lib_id] = lock
        return lock


def get_extra_journal(lib_id: str, base_journal: "Path | str") -> "Path":
    """Return the journal subdirectory dedicated to one extra library.

    Each writable extra library gets its own subdirectory so rollback jobs for
    different libraries can never be mixed.
    """
    base = Path(base_journal)
    extra_dir = base / "extra" / lib_id
    extra_dir.mkdir(parents=True, exist_ok=True)
    return extra_dir


def discover_extra_libraries() -> list[dict[str, Any]]:
    """Return metadata dicts for every configured extra library (not the primary)."""
    result = []
    for path, display_name, writable in _EXTRA_ENTRIES:
        lib_id = _library_id_for_path(path)
        result.append({
            "id": lib_id,
            "name": display_name,
            "path": str(path),
            "active": False,       # caller sets active flag per session
            "readonly": not writable,
            "available": _is_eagle_library_dir(path),
        })
    return result


def get_extra_snapshot(lib_id: str) -> dict[str, Any] | None:
    """Return (and lazily load) the snapshot for an extra library by id.

    Returns None when lib_id does not refer to any configured extra library.
    """
    entry = get_extra_entry(lib_id)
    if entry is None:
        return None
    path, display_name, writable = entry
    with _snap_lock:
        if lib_id not in _snapshots:
            if not _is_eagle_library_dir(path):
                logger.warning("Extra library not accessible: %s", path)
                return None
            _snapshots[lib_id] = _load_snapshot(path, display_name, writable)
        return _snapshots[lib_id]


def refresh_extra_snapshot(lib_id: str, item_id: str | None = None) -> None:
    """Refresh ONLY this extra library's in-memory snapshot after a write.

    With item_id: incrementally reload that one item (mirrors the incremental
    path in parser._publish_vault).  Without item_id: full reload.
    """
    with _snap_lock:
        snap = _snapshots.get(lib_id)
        if snap is None:
            return
        entry = get_extra_entry(lib_id)
        if entry is None:
            return
        path, name, writable = entry
        root = snap.get("library_root") or path

        if item_id:
            from app.vault.parser import (
                _build_tag_index,
                _compute_folder_counts,
                _load_items,
            )
            locked_ids: set[str] = snap.get("locked_folder_ids") or set()
            deleted: dict[str, Any] = dict(snap.get("deleted") or {})
            deleted.pop(item_id, None)
            updated, _, _ = _load_items(locked_ids, item_id, deleted, root=root)
            items_by_id: dict[str, Any] = dict(snap["items_by_id"])
            if item_id in updated:
                items_by_id[item_id] = updated[item_id]
            else:
                # Item unreadable or moved to deleted after write — full reload.
                snap.clear()
                snap.update(_load_snapshot(root, name, writable))
                return
            items_by_folder: dict[str, list] = {}
            for item in items_by_id.values():
                for fid in item.folders:
                    items_by_folder.setdefault(fid, []).append(item)
            items_by_tag, tag_summary = _build_tag_index(items_by_id)
            folder_counts = _compute_folder_counts(snap["folder_tree"], items_by_folder)
            snap["items_by_id"] = items_by_id
            snap["items_by_folder"] = items_by_folder
            snap["items_by_tag"] = items_by_tag
            snap["tag_summary"] = tag_summary
            snap["folder_counts"] = folder_counts
            snap["deleted"] = deleted
            snap["folder_path_cache"] = {}
            snap["sort_cache"] = {}
        else:
            snap.clear()
            snap.update(_load_snapshot(root, name, writable))


class _ExtraCtx:
    """Write-context adapter for a writable extra (non-primary) Eagle library.

    Provides the same duck-type interface as writer._PrimaryCtx so that
    writer.locked(), writer.commit(), writer.execute() and all API modules can
    be driven by either context without special-casing the primary library.
    """

    def __init__(self, lib_id: str, snap: dict[str, Any], backup: "Path | None" = None) -> None:
        self.lib_id = lib_id
        self._snap = snap
        root_raw = snap.get("library_root")
        if root_raw is None:
            raise ValueError("extra-library snapshot is missing its library root")
        self.root: Path = Path(root_raw).resolve()
        self.backup: "Path | None" = Path(backup) if backup is not None else None
        self.lock: threading.RLock = get_extra_lock(lib_id)
        self.load_lock: threading.RLock = _snap_lock
        self.readonly: bool = not is_extra_library_writable(lib_id)

    def library_status(self) -> dict[str, Any]:
        # Extra-lib write sessions don't track external change fingerprints;
        # write-time external-change detection is not supported for extra libs.
        return {"changed": False, "ok": True}

    def all_items(self) -> list[Any]:
        return list((self._snap.get("items_by_id") or {}).values())

    def get_item(self, item_id: str) -> Any:
        return (self._snap.get("items_by_id") or {}).get(item_id)

    def get_deleted(self) -> dict[str, Any]:
        return dict(self._snap.get("deleted") or {})

    def refresh(self, changed: "str | list | None" = None) -> None:
        if isinstance(changed, str):
            refresh_extra_snapshot(self.lib_id, changed)
        else:
            refresh_extra_snapshot(self.lib_id, None)
        new_snap = _snapshots.get(self.lib_id)
        if new_snap is not None:
            self._snap = new_snap


def get_extra_ctx(lib_id: str, base_journal: "Path | str") -> "_ExtraCtx | None":
    """Return a write-context for the named extra library, or None if unavailable."""
    snap = get_extra_snapshot(lib_id)
    if snap is None:
        return None
    backup = get_extra_journal(lib_id, base_journal)
    return _ExtraCtx(lib_id, snap, backup=backup)


def preload_all() -> None:
    """Eagerly load all extra libraries (called at startup when configured)."""
    for path, display_name, writable in _EXTRA_ENTRIES:
        lib_id = _library_id_for_path(path)
        get_extra_snapshot(lib_id)
