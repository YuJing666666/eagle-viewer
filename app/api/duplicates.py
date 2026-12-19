"""One cancellable, read-only scan per Studio process."""

import hashlib
import threading
from collections import defaultdict
from pathlib import Path

from app.vault import parser

IMAGE_TYPES = set("jpg jpeg png gif webp bmp tiff tif heic avif svg ico psd jxl".split())
_lock = threading.Lock()
_stop = threading.Event()
_state = dict(status="idle")
_groups = []


def _scan(root, items):
    sizes = defaultdict(list)
    skipped = 0
    try:
        for n, item in enumerate(items):
            if _stop.is_set():
                return
            try:
                path = Path(item.main_file_path)
                if path.parent != root / "images" / (item.id + ".info") or path.resolve() != path or not path.is_file():
                    raise OSError
                stat = path.stat()
                if stat.st_size:
                    sizes[stat.st_size].append((item.id, path, stat))
            except (TypeError, OSError, RuntimeError):
                skipped += 1
            if n % 100 == 0:
                with _lock:
                    _state.update(done=n, skipped=skipped)
        candidates = [entry for batch in sizes.values() if len(batch) > 1 for entry in batch]
        with _lock:
            _state.update(phase="核对原图", done=0, total=len(candidates))
        hashes = defaultdict(list)
        for n, (key, path, stat) in enumerate(candidates):
            if _stop.is_set():
                return
            try:
                digest = hashlib.sha256()
                with path.open("rb") as stream:
                    while chunk := stream.read(1024 * 1024):
                        if _stop.is_set():
                            return
                        digest.update(chunk)
                after = path.stat()
                if (stat.st_ino, stat.st_size, stat.st_mtime_ns) != (after.st_ino, after.st_size, after.st_mtime_ns):
                    raise OSError
                hashes[digest.digest()].append(key)
            except OSError:
                skipped += 1
            with _lock:
                _state.update(done=n + 1, skipped=skipped)
        with _lock:
            _groups.extend(group for group in hashes.values() if len(group) > 1)
            _state.update(status="done", skipped=skipped)
    finally:
        with _lock:
            if _stop.is_set():
                _state.update(status="cancelled")
            elif _state["status"] == "running":
                _state.update(status="failed")


def scan(root, op, offset):
    items = [i for i in parser.get_all_items() if i.ext.lower() in IMAGE_TYPES] if op == "start" else []
    with _lock:
        if op == "start" and _state["status"] != "running":
            _groups.clear()
            _stop.clear()
            _state.update(status="running", phase="检查大小", done=0, skipped=0, total=len(items))
            threading.Thread(target=_scan, args=(root, items), daemon=True).start()
        if op == "cancel" and _state["status"] == "running":
            _stop.set()
        result = _state.copy()
        groups = _groups.copy() if result["status"] == "done" else []
    visible = {i.id: i for i in parser.get_all_items()} if groups else {}
    rows = []
    count = 0
    for group in groups:
        matches = [visible[key] for key in group if key in visible]
        if len(matches) > 1:
            count += 1
            rows.extend((count, item) for item in matches)
    result.update(
        groups=count,
        totalItems=len(rows),
        items=[dict(parser.item_to_dict(i), group=k) for k, i in rows[offset : offset + 60]],
    )
    return result
