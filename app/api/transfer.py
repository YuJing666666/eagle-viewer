"""Bounded export and opt-in, non-destructive inbox for a single Studio library."""

import io
import json
import logging
import os
import re
import stat
import threading
import zipfile
from pathlib import Path
from urllib.parse import quote

from fastapi import Response
from PIL import Image, ImageOps
from app.vault import parser, writer

gate = threading.BoundedSemaphore(1)


def export(root, data, ctx=None):
    ids, fmt, edge = data.get("ids"), data.get("format"), data.get("edge", 0)
    writer.check(
        isinstance(ids, list) and 1 <= len(ids) <= 50 and all(isinstance(i, str) for i in ids), "请选择 1–50 项"
    )
    writer.check(fmt in ("original", "jpg", "png", "webp"), "格式不支持")
    writer.check(type(edge) is int and (edge == 0 or 1 <= edge <= 8192), "长边应在 1–8192 之间")
    writer.check(not edge or fmt != "original", "调整尺寸请选择输出格式")
    writer.check(gate.acquire(False), "正在导出，请稍后再试")
    try:
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w") as archive:
            for n, key in enumerate(ids, 1):
                item = ctx.get_item(key) if ctx is not None else parser.get_item(key)
                writer.check(item is not None, "素材不可用")
                path = Path(item.main_file_path).resolve()
                writer.check(path.is_relative_to(root / "images") and path.is_file(), "文件不可用")
                writer.check(path.stat().st_size <= 64 * 1024**2, "单个文件超过 64 MiB")
                if fmt == "original":
                    raw = path.read_bytes()
                    ext = path.suffix.lstrip(".")
                else:
                    with Image.open(path, formats=list(writer.FORMATS)) as src:
                        writer.check(src.width * src.height <= 32000000, "图片超过 3200 万像素")
                        if edge:
                            src.thumbnail((edge, edge), Image.Resampling.LANCZOS)
                        img = ImageOps.exif_transpose(src).convert("RGBA")
                        if fmt == "jpg":
                            white = Image.new("RGB", img.size, "white")
                            white.paste(img, mask=img.getchannel("A"))
                            img = white
                        out = io.BytesIO()
                        img.save(out, format="JPEG" if fmt == "jpg" else fmt.upper(), quality=92)
                        raw, ext = out.getvalue(), fmt
                filename = re.sub(r'[\\/:*?"<>|\x00-\x1f]', "_", item.name[:64] + "." + ext).strip(" .") or "image"
                if len(ids) == 1:
                    break
                writer.check(buf.tell() + len(raw) <= 96 * 1024**2, "压缩包超过 96 MiB，请分批导出")
                archive.writestr(f"{n:02d}-{filename}", raw)
        if len(ids) > 1:
            raw, filename = buf.getvalue(), "Eagle.zip"
        return Response(
            raw,
            media_type="application/octet-stream",
            headers={
                "Cache-Control": "no-store",
                "Content-Disposition": "attachment; filename*=UTF-8''" + quote(filename),
            },
        )
    finally:
        gate.release()


class Inbox:
    def __init__(self, root, journal, ctx=None):
        self.root, self.journal, self.ctx = root, journal, ctx
        self.folder = Path(os.environ.get("EAGLE_INBOX") or journal / "auto-import" / "Eagle-Inbox")
        self.flag = journal / "inbox.enabled"
        self.history = journal / "inbox-history.json"
        self.previous = {}
        self.status = {}
        self.stop = threading.Event()
        self.lock = threading.Lock()

    def control(self, data):
        with self.lock:
            if "enabled" in data:
                writer.check(type(data["enabled"]) is bool, "无效开关")
                if data["enabled"]:
                    self.folder.mkdir(parents=True, exist_ok=True)
                    writer.check(
                        self.folder.is_dir()
                        and not self.folder.is_symlink()
                        and not self.folder.resolve().is_relative_to(self.root),
                        "收件箱目录无效",
                    )
                    writer.atomic(self.flag, str(self.folder.resolve()).encode())
                else:
                    self.flag.unlink(missing_ok=True)
                    self.previous.clear()
            return dict(enabled=self.flag.exists(), folder=self.folder.name, **self.status)

    def scan(self):
        if not self.flag.exists():
            return
        writer.check(
            not self.folder.is_symlink() and str(self.folder.resolve()) == self.flag.read_text(), "收件箱路径变化"
        )
        done = json.loads(self.history.read_text()) if self.history.exists() else {}
        before = done.copy()
        current = {}
        for path in self.folder.iterdir():
            if path.name.startswith(".") or path.suffix.lower() not in {".jpg", ".jpeg", ".png", ".gif", ".webp"}:
                continue
            st = path.lstat()
            if stat.S_ISREG(st.st_mode) and st.st_nlink == 1:
                current[path.name] = [st.st_ino, st.st_size, st.st_mtime_ns]
        pending = {k: v for k, v in current.items() if done.get(k) != v}
        failed = 0
        for name, sig in pending.items():
            if self.stop.is_set() or not self.flag.exists():
                return
            if self.previous.get(name) != sig:
                continue
            try:
                with os.fdopen(os.open(self.folder / name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK), "rb") as f:
                    raw = f.read(writer.MAX_BYTES + 1)
                    st = os.fstat(f.fileno())
                if sig != [st.st_ino, st.st_size, st.st_mtime_ns] or st.st_nlink != 1:
                    continue
                if not self.flag.exists():
                    return
                writer.execute(self.root, self.journal, "add", {"name": Path(name).stem}, raw, ctx=self.ctx)
                done[name] = sig
            except (OSError, ValueError, Image.DecompressionBombError):
                failed += 1
        self.previous = current
        saved = {k: v for k, v in done.items() if current.get(k) == v}
        if saved != before:
            writer.atomic(self.history, json.dumps(saved).encode())
        self.status = dict(processed=len(saved), pending=len(current) - len(saved) - failed, failed=failed)

    def run(self):
        while not self.stop.wait(15):
            try:
                self.scan()
            except Exception:
                self.status = {"error": "请检查收件箱和写入权限"}
                logging.exception("Inbox scan failed")
