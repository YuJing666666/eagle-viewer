"""Background, resumable local index. No original images or filenames in SQLite."""

import logging
import sqlite3
import threading
from contextlib import closing
from pathlib import Path

from app.api.visual_features import Descriptor, describe
from app.vault import writer

logger = logging.getLogger(__name__)
TYPES = {"jpg", "jpeg", "png", "gif", "webp", "bmp", "tif", "tiff", "avif"}


def read_image(root, item):
    for source in (item.thumbnail_path, item.main_file_path):
        if not source:
            continue
        path = Path(source)
        try:
            if path.parent != root / "images" / (item.id + ".info") or path.resolve() != path or not path.is_file():
                continue
            if path.stat().st_size <= writer.MAX_BYTES:
                with path.open("rb") as stream:
                    raw = stream.read(writer.MAX_BYTES + 1)
                if 0 < len(raw) <= writer.MAX_BYTES:
                    return raw
        except (OSError, RuntimeError):
            continue
    raise ValueError("没有可读取的缩略图或原图")


def stamp(item):
    return (item.mtime, item.size, item.width, item.height)


class VisualIndex:
    def __init__(self):
        self.lock = threading.Lock()
        self.stop = threading.Event()
        self.features = {}
        self.state = dict(status="idle", done=0, total=0, skipped=0)
        self.scope = None

    def snapshot(self, root, backup, items, action):
        with self.lock:
            scope = (root, backup)
            if self.scope != scope:
                writer.check(self.state["status"] != "running", "请等待前一个图库索引结束")
                self.scope = scope
                self.features.clear()
                self.state = dict(status="idle", done=0, total=0, skipped=0)
            if action == "cancel":
                self.stop.set()
            if action == "start" and self.state["status"] != "running":
                self.stop.clear()
                self.state = dict(status="running", done=0, total=len(items), skipped=0)
                threading.Thread(target=self.build, args=(root, backup, items), daemon=True).start()
            state = self.state.copy()
            records = self.features.copy()
        features = {key: v for key, (version, v) in records.items() if key in items and stamp(items[key]) == version}
        state.update(ready=len(features), total=len(items))
        return state, features

    def build(self, root, backup, items):
        skipped = 0
        status = "failed"
        try:
            backup.mkdir(parents=True, exist_ok=True)
            with closing(sqlite3.connect(backup / "visual-v1.sqlite")) as db:
                db.execute(
                    "CREATE TABLE IF NOT EXISTS descriptors (id TEXT PRIMARY KEY, stamp TEXT, edges BLOB, layout BLOB, aspect REAL)"
                )
                cached = {}
                for key, version, bits, layout, aspect in db.execute("SELECT * FROM descriptors"):
                    if key in items and version == str(stamp(items[key])):
                        cached[key] = (stamp(items[key]), Descriptor(int.from_bytes(bits, "big"), layout, aspect))
                with self.lock:
                    self.features = cached
                    self.state.update(done=len(cached))
                done = len(cached)
                pending = {}
                for key, item in items.items():
                    if self.stop.is_set():
                        break
                    if key in cached:
                        continue
                    try:
                        feature = describe(read_image(root, item))
                    except (ValueError, OSError, RuntimeError):
                        skipped += 1
                    else:
                        pending[key] = (stamp(item), feature)
                        db.execute(
                            "INSERT OR REPLACE INTO descriptors VALUES (?,?,?,?,?)",
                            (key, str(stamp(item)), feature.edges.to_bytes(16, "big"), feature.layout, feature.aspect),
                        )
                    done += 1
                    if done % 64 == 0:
                        db.commit()
                        with self.lock:
                            self.features.update(pending)
                            self.state.update(done=done, skipped=skipped)
                        pending.clear()
                        if done % 2048 == 0:
                            logger.info("Visual index progress: %d / %d", done, len(items))
                db.commit()
                with self.lock:
                    self.features.update(pending)
                    self.state.update(done=done, skipped=skipped)
                status = "cancelled" if self.stop.is_set() else "done"
        except (OSError, sqlite3.Error):
            logger.exception("Visual cache unavailable")
        finally:
            with self.lock:
                self.state["status"] = status
                logger.info("Visual index %s: %d ready, %d skipped", status, len(self.features), skipped)
