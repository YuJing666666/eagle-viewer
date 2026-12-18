"""Paged material list plus a review inbox kept outside the Eagle library."""

import hashlib
import json
import secrets
import sqlite3
import time
from contextlib import closing
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from app.vault import parser


class Page(BaseModel):
    model_config = ConfigDict(extra="forbid")
    query: str = Field("", max_length=250)
    status: Literal["all", "pending", "approved", "rejected", "unclassified", "untagged", "unrated", "untouched"] = (
        "all"
    )
    sort: Literal["name", "mtime", "size", "star", "ext"] = "mtime"
    desc: bool = True
    offset: int = Field(0, ge=0)
    limit: int = Field(50, ge=1, le=100)
    ids: list[str] = Field(default_factory=list, max_length=100)
    folder: str = Field("", max_length=100)


class Decision(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str = Field(min_length=1, max_length=100)
    version: str = Field(min_length=1, max_length=128)
    tags: list[str] | None = Field(None, max_length=50)


class Batch(BaseModel):
    model_config = ConfigDict(extra="forbid")
    action: Literal["stage", "approve", "reject"]
    items: list[Decision] = Field(min_length=1, max_length=100)


def connect(directory: Path):
    directory.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(directory / "reviews.sqlite3", timeout=10)
    conn.row_factory = sqlite3.Row
    conn.execute("""CREATE TABLE IF NOT EXISTS reviews (
        id TEXT PRIMARY KEY, status TEXT NOT NULL, tags TEXT NOT NULL,
        revision TEXT NOT NULL, token TEXT NOT NULL, changed INTEGER NOT NULL)""")
    return conn


def revision(v):
    value = [v.id, v.mtime, v.size, v.name, v.tags, v.folders, v.star, v.annotation, v.url]
    return hashlib.sha256(json.dumps(value, ensure_ascii=False).encode()).hexdigest()


def material(v, entry):
    rev = revision(v)
    return dict(
        id=v.id,
        name=v.name,
        ext=v.ext,
        width=v.width,
        height=v.height,
        size=v.size,
        star=v.star,
        tags=v.tags or [],
        folders=parser.get_folder_paths_for_item(v),
        mtime=v.mtime,
        url=v.url or "",
        annotation=v.annotation or "",
        status=entry["status"] if entry else "untouched",
        suggestions=json.loads(entry["tags"]) if entry else [],
        version=rev + (":" + entry["token"] if entry else ""),
        stale=bool(entry and entry["status"] == "pending" and entry["revision"] != rev),
    )


def page(params, directory=None):
    p = Page.model_validate(params)
    q = p.query.strip().casefold()
    ids = set(p.ids)
    rows = {}
    if directory is not None:
        with closing(connect(directory)) as db:
            rows = {row["id"]: row for row in db.execute("SELECT * FROM reviews")}
    with parser._load_lock:
        items = []
        counts = dict(all=0, untagged=0, unclassified=0, pending=0, approved=0, rejected=0, untouched=0, unrated=0)
        for v in parser.get_all_items():
            entry = rows.get(v.id)
            status = entry["status"] if entry else "untouched"
            counts["all"] += 1
            counts[status] += 1
            if not v.tags:
                counts["untagged"] += 1
            if not v.folders:
                counts["unclassified"] += 1
            if not v.star:
                counts["unrated"] += 1
            if (ids and v.id not in ids) or (p.folder and p.folder not in v.folders):
                continue
            if p.status not in ("all", status):
                if not (
                    (p.status == "untagged" and not v.tags)
                    or (p.status == "unclassified" and not v.folders)
                    or (p.status == "unrated" and not v.star)
                ):
                    continue
            if (
                q
                and q
                not in " ".join(
                    [v.name, v.annotation or "", v.url or "", v.ext, *v.tags, entry["tags"] if entry else ""]
                ).casefold()
            ):
                continue
            items.append(v)
        items.sort(key=lambda v: (getattr(v, p.sort), v.id), reverse=p.desc)
        return dict(
            total=len(items),
            counts=counts,
            items=[material(v, rows.get(v.id)) for v in items[p.offset : p.offset + p.limit]],
        )


def decide(db, root, directory, action, item):
    from app.vault import writer

    with writer.LOCK, parser._load_lock, db:
        db.execute("BEGIN IMMEDIATE")
        v = parser.get_item(item.id)
        writer.check(v is not None, "素材不存在或无权限")
        entry = db.execute("SELECT * FROM reviews WHERE id=?", (v.id,)).fetchone()
        current = material(v, entry)
        writer.check(current["version"] == item.version, "素材或审核记录已变更，请刷新")
        tags = current["suggestions"]
        if action == "stage":
            writer.check(item.tags is not None, "请提供待审核标签")
            tags = list(dict.fromkeys(t.strip() for t in item.tags if t.strip()))
            writer.check(tags and all(len(t) <= 100 and t.isprintable() for t in tags), "标签无效")
            status = "pending"
        else:
            writer.check(current["status"] == "pending", "仅可处理待审核素材")
            status = "approved" if action == "approve" else "rejected"
            if action == "approve":
                writer.check(not current["stale"], "素材已变化，请重新提交建议")
                merged = list(dict.fromkeys(v.tags + tags))
                writer.check(len(merged) <= 100, "合并后超过 100 个标签")
                if merged != v.tags:
                    writer.execute(root, directory, "edit", {"id": v.id, "tags": merged})
                    v = parser.get_item(item.id)
        db.execute(
            "INSERT OR REPLACE INTO reviews VALUES (?,?,?,?,?,?)",
            (v.id, status, json.dumps(tags, ensure_ascii=False), revision(v), secrets.token_hex(8), time.time_ns()),
        )
        return status


def batch(root, directory, params):
    b = Batch.model_validate(params)
    results = []
    with closing(connect(directory)) as db:
        for item in b.items:
            try:
                status = decide(db, root, directory, b.action, item)
                results.append({"id": item.id, "status": status})
            except (OSError, ValueError, sqlite3.Error) as exc:
                results.append(
                    {"id": item.id, "error": str(exc) if type(exc) is ValueError else "读写失败，请刷新核对"}
                )
    return {"results": results}
