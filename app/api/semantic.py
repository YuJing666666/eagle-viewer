"""Local CLIP service. Only currently visible, version-matched rows can be returned."""

import base64
import logging
import threading
from typing import Literal

import httpx
from pydantic import BaseModel, Field

from app.api.vision import preview
from app.api.visual_index import TYPES, read_image, stamp
from app.vault import parser, writer

log = logging.getLogger(__name__)


class Request(BaseModel):
    op: Literal["status", "start", "stop", "query"]
    text: str = Field("", max_length=400)
    id: str = Field("", max_length=100)
    image: str = Field("", max_length=22400000)
    offset: int = Field(0, ge=0, le=240)


def call(backup, op, **fields):
    socket = backup / "semantic" / "clip.sock"
    writer.check(socket.is_socket(), "本地语义服务尚未就绪")
    try:
        with httpx.Client(transport=httpx.HTTPTransport(uds=str(socket)), trust_env=False, timeout=90) as client:
            result = client.post("http://localhost/", json=dict(op=op, **fields))
            result.raise_for_status()
            return result.json()
    except httpx.HTTPError as exc:
        raise ValueError("语义服务暂不可用，请检查参考图或稍后重试") from exc


def images():
    return {i.id: i for i in parser.get_all_items() if i.ext.lower() in TYPES}


def encode(raw):
    return base64.b64encode(raw).decode()


class Index:
    def __init__(self):
        self.lock = threading.Lock()
        self.stop = threading.Event()
        self.state = dict(status="idle", ready=0, total=0, skipped=0)

    def control(self, root, backup, op):
        with self.lock:
            if op == "start" and self.state["status"] != "running":
                writer.check((backup / "semantic" / "clip.sock").is_socket(), "本地语义服务尚未就绪")
                self.stop.clear()
                self.state.update(status="running", ready=0, total=0, skipped=0)
                threading.Thread(target=self.build, args=(root, backup), daemon=True).start()
            if op == "stop":
                self.stop.set()
            return self.state.copy()

    def build(self, root, backup):
        try:
            existing = call(backup, "list")
            items = images()
            missing = [v for k, v in items.items() if existing.get(k) != str(stamp(v))]
            ready = len(items) - len(missing)
            skipped = 0
            with self.lock:
                self.state.update(ready=ready, total=len(items))
            for start in range(0, len(missing), 4):
                if self.stop.is_set() or (start and self.stop.wait(0.65)):
                    break
                entries = []
                for item in missing[start : start + 4]:
                    try:
                        if parser.get_item(item.id) is item:
                            raw = read_image(root, item)
                            data = preview(raw).split(",", 1)[1] if len(raw) > 2 * 1024**2 else encode(raw)
                            entries.append((item.id, str(stamp(item)), data))
                    except (ValueError, OSError):
                        pass
                added = len(call(backup, "add", entries=entries)) if entries else 0
                ready += added
                skipped += min(4, len(missing) - start) - added
                with self.lock:
                    self.state.update(ready=ready, skipped=skipped)
                if start in (0, 12, 60) or start % 1024 == 0:
                    log.info("Semantic progress %d / %d, skipped %d", ready, len(items), skipped)
            with self.lock:
                self.state.update(status="paused" if self.stop.is_set() else "done")
            log.info("Semantic indexing stopped: %d ready, %d skipped", ready, skipped)
        except Exception:
            log.exception("Semantic indexing failed")
            with self.lock:
                self.state.update(status="failed")


index = Index()


def run(root, backup, data):
    p = Request.model_validate(data)
    writer.check(root == parser._get_active_vault_root().resolve(), "图库已切换")
    if p.op != "query":
        return index.control(root, backup, p.op)
    text = p.text.strip()
    writer.check((text or p.id or p.image) and not (p.id and p.image), "请输入描述或选择参考图")
    items = images()
    if p.id:
        writer.check(p.id in items, "图片不可用")
    image = encode(read_image(root, items[p.id])) if p.id else p.image
    visible = {k: str(stamp(v)) for k, v in items.items() if k != p.id}
    results = call(backup, "query", text=text, image=image, visible=visible)
    rows = [(k, score) for k, score in results if k in visible and parser.get_item(k) is items[k]]
    return dict(
        totalItems=len(rows),
        offset=p.offset,
        items=[dict(parser.item_to_dict(items[k]), similarity=score) for k, score in rows[p.offset : p.offset + 60]],
    )
