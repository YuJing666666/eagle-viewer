"""Private Chinese-CLIP worker, accessible only through the shared Unix socket."""

import base64
import io
import json
import logging
import os
import socketserver
import sqlite3
from http.server import BaseHTTPRequestHandler
from pathlib import Path

import numpy as np

from PIL import Image, ImageOps


ASSETS = Path(os.getenv("CLIP_MODELS", "/assets"))
CACHE = Path(os.getenv("CLIP_CACHE", "/cache"))
SOCKET = CACHE / "clip.sock"
MEAN = np.array([0.48145466, 0.4578275, 0.40821073], dtype=np.float32)
STD = np.array([0.26862954, 0.26130258, 0.27577711], dtype=np.float32)


def session(name):
    import onnxruntime as ort

    opts = ort.SessionOptions()
    opts.intra_op_num_threads = 2
    opts.inter_op_num_threads = 1
    opts.add_session_config_entry("session.intra_op.allow_spinning", "0")
    return ort.InferenceSession(str(ASSETS / name), opts, providers=["CPUExecutionProvider"])


def pixels(data):
    with Image.open(io.BytesIO(base64.b64decode(data, validate=True))) as image:
        if image.width * image.height > 32000000:
            raise ValueError("resolution")
        image.thumbnail((448, 448))
        rgba = ImageOps.exif_transpose(image).convert("RGBA")
        rgb = Image.new("RGB", rgba.size, "white")
        rgb.paste(rgba, mask=rgba.getchannel("A"))
        frame = rgb.resize((224, 224), Image.Resampling.BICUBIC)
        return np.asarray(frame)


def preprocess(frame):
    return ((np.asarray(frame, dtype=np.float32) / 255 - MEAN) / STD).transpose(2, 0, 1)


def normalized(matrix):
    norms = np.linalg.norm(matrix, axis=-1, keepdims=True)
    if not np.isfinite(norms).all() or np.any(norms == 0):
        raise ValueError("invalid vector")
    return matrix / norms


class Encoder:
    def __init__(self):
        from tokenizers import BertWordPieceTokenizer

        self.text = session("text.onnx")
        self.visual = session("visual.onnx")
        self.tokenizer = BertWordPieceTokenizer(str(ASSETS / "vocab.txt"), lowercase=True)
        self.tokenizer.enable_truncation(max_length=52)

    def encode_text(self, text):
        ids = np.array([self.tokenizer.encode(text).ids], dtype=np.int64)
        inputs = dict(input_ids=ids, attention_mask=np.ones_like(ids), token_type_ids=np.zeros_like(ids))
        return normalized(self.text.run(None, inputs)[0])[0]

    def images(self, frames):
        return normalized(self.visual.run(None, {"pixel_values": np.stack([preprocess(f) for f in frames])})[0])


class RemoteEncoder:
    """Use a private Tailscale peer. No item IDs, stamps or library paths leave the NAS."""

    def request(self, path, data, count):
        import http.client
        import time

        for attempt in range(3):
            peer = os.environ["CLIP_PEER"]
            proxy = os.getenv("CLIP_PROXY")
            conn = http.client.HTTPConnection(proxy or peer, timeout=24)
            if proxy:
                host, port = peer.split(":")
                conn.set_tunnel(host, int(port))
            try:
                conn.request("POST", path, data)
                response = conn.getresponse()
                if response.status != 200:
                    raise OSError("encoder unavailable")
                vectors = np.frombuffer(response.read(count * 2048 + 1), dtype="<f4").reshape(count, 512)
                if not np.isfinite(vectors).all():
                    raise ValueError("invalid vectors")
                return vectors
            except (OSError, http.client.HTTPException):
                if attempt == 2:
                    raise
                time.sleep(attempt + 1)
            finally:
                conn.close()

    def encode_text(self, text):
        return self.request("/text", text.encode(), 1)[0]

    def images(self, frames):
        import zlib

        return self.request("/frames", zlib.compress(np.stack(frames).tobytes(), 1), len(frames))


class Engine:
    def __init__(self):
        self.encoder = RemoteEncoder() if os.getenv("CLIP_PEER") else Encoder()
        self.db = sqlite3.connect(CACHE / "cnclip-b16-v1.sqlite")
        self.db.execute("CREATE TABLE IF NOT EXISTS vectors (id TEXT PRIMARY KEY, stamp TEXT, vector BLOB)")
        self.rows = {k: (s, np.frombuffer(v, dtype=np.float32)) for k, s, v in self.db.execute("SELECT * FROM vectors")}

    def insert(self, entries):
        accepted = []
        frames = []
        for key, version, data in entries:
            try:
                frames.append(pixels(data))
            except (ValueError, OSError, SyntaxError, Image.DecompressionBombError):
                continue
            accepted.append((key, version))
        if frames:
            vectors = self.encoder.images(frames)
            with self.db:
                self.db.executemany(
                    "INSERT OR REPLACE INTO vectors VALUES (?,?,?)",
                    [(k, s, v.tobytes()) for (k, s), v in zip(accepted, vectors)],
                )
            for (key, version), vector in zip(accepted, vectors):
                self.rows[key] = (version, vector)
            if len(self.rows) % 512 < len(frames):
                logging.info("Encoded %d images", len(self.rows))
        return [key for key, _ in accepted]

    def handle(self, payload):
        op = payload["op"]
        if op == "list":
            return {k: s for k, (s, _) in self.rows.items()}
        if op == "add":
            return self.insert(payload["entries"])
        if op != "query":
            raise ValueError("op")
        text = payload.get("text")
        vector = self.encoder.encode_text(text) if text else None
        if payload.get("image"):
            image = self.encoder.images([pixels(payload["image"])])[0]
            vector = image if vector is None else normalized(image * 0.7 + vector * 0.3)
        if vector is None:
            raise ValueError("empty query")
        keys = [k for k, s in payload["visible"].items() if k in self.rows and self.rows[k][0] == s]
        if not keys:
            return []
        values = np.stack([self.rows[k][1] for k in keys]) @ vector
        return [(keys[i], round(float(values[i]) * 100, 2)) for i in np.argsort(-values)[:240]]


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_POST(self):
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if not 0 < size <= 96 * 1024**2:
                raise ValueError("size")
            result = engine.handle(json.loads(self.rfile.read(size)))
            response = json.dumps(result, separators=(",", ":")).encode()
        except Exception:
            logging.exception("Encoding failed")
            self.send_error(400)
            return
        self.send_response(200)
        self.send_header("Content-Length", str(len(response)))
        self.end_headers()
        self.wfile.write(response)


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    CACHE.mkdir(parents=True, exist_ok=True)
    engine = Engine()
    pending = SOCKET.with_suffix(".pending")
    pending.unlink(missing_ok=True)
    with socketserver.UnixStreamServer(str(pending), Handler) as server:
        pending.chmod(0o600)
        pending.replace(SOCKET)
        logging.info("Chinese-CLIP ready: %d", len(engine.rows))
        server.serve_forever()
