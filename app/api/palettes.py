"""Fill missing colors on demand without changing Eagle sidecar files."""

from pathlib import Path
from threading import Lock

from PIL import Image, ImageOps

from app.vault import writer

_cache = {}
_lock = Lock()


def _extract(root, item):
    source = item.thumbnail_path or item.main_file_path
    if not source:
        return []
    path = Path(source)
    try:
        if path.parent != root / "images" / (item.id + ".info") or path.resolve() != path:
            return []
        if path.stat().st_size > writer.MAX_BYTES:
            return []
        with Image.open(path, formats=list(writer.FORMATS)) as image:
            if image.width * image.height > 32000000:
                return []
            image.thumbnail((96, 96))
            sample = ImageOps.exif_transpose(image).convert("RGB").quantize(colors=5)
            colors = sample.getpalette()
            return [colors[n * 3 : n * 3 + 3] for _, n in sample.getcolors()]
    except (OSError, ValueError, RuntimeError, Image.DecompressionBombError, SyntaxError):
        return []


def enrich(root, items, fill):
    missing = []
    snapshot = _cache.copy()
    for item in items:
        if not item.colors and item.ext.lower() in {"jpg", "jpeg", "png", "gif", "webp"}:
            key = (root, item.id, item.mtime)
            if key not in snapshot:
                missing.append((key, item))
    if fill and _lock.acquire(blocking=False):
        try:
            for key, item in missing[:32]:
                if key not in _cache:
                    _cache[key] = _extract(root, item)
        finally:
            _lock.release()
        snapshot = _cache.copy()
    return {i.id: i.colors or snapshot.get((root, i.id, i.mtime), []) for i in items}, sum(
        key not in snapshot for key, _ in missing
    )
