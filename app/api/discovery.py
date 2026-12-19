"""Shared advanced search and Eagle smart folder rule editing."""

import random
import re
import time
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError

from app.api import duplicates, palettes
from app.vault import parser, writer

NUMERIC = {"width", "height", "size", "star", "duration", "mtime", "btime"}
TEXT = {"name", "url", "annotation", "type", "ext", "tags", "folders"}


class Rule(BaseModel):
    model_config = ConfigDict(extra="forbid")
    property: str
    method: str
    value: str | float | list[str]


class Group(BaseModel):
    model_config = ConfigDict(extra="forbid")
    match: Literal["AND", "OR"]
    boolean: Literal["TRUE", "FALSE"] = "TRUE"
    rules: list[Rule] = Field(min_length=1, max_length=20)


class Query(BaseModel):
    op: Literal["search", "random", "list", "save", "start", "cancel", "status"]
    offset: int = Field(0, ge=0)
    fill: bool = False
    seed: int = Field(0, ge=0, le=2**32)
    id: str = ""
    revision: str = ""
    name: str = Field("", max_length=100)
    conditions: list[Group] = Field(default_factory=list, max_length=8)


def validate(groups, native=False):
    writer.check(groups, "请添加条件")
    for group in groups:
        for r in group.rules:
            field, method = r.property, r.method
            allowed = {"equal", "notEqual"}
            if field == "color" and not native:
                writer.check(
                    method in ("equal", "notEqual")
                    and isinstance(r.value, str)
                    and re.fullmatch("#[a-fA-F0-9]{6}", r.value),
                    "请选择颜色",
                )
                continue
            if field in NUMERIC or (field == "ratio" and not native):
                allowed.update(("greater", "less", "greaterOrEqual", "lessOrEqual"))
                writer.check(0 <= float(r.value if not isinstance(r.value, list) else -1) <= 10**16, "无效数值")
            else:
                writer.check(field in TEXT, "不支持的属性")
                allowed.update(("contain", "notContain", "empty", "notEmpty"))
                values = r.value if isinstance(r.value, list) else [r.value]
                writer.check(not isinstance(r.value, list) or field in {"tags", "folders", "type", "ext"}, "无效列表")
                if method not in ("empty", "notEmpty"):
                    writer.check(values and all(isinstance(v, str) and v.strip() for v in values), "请输入条件值")
            writer.check(method in allowed, "不支持的操作")
    return [g.model_dump() for g in groups]


def smart(root, backup, p):
    with writer.locked(root, backup), parser._load_lock:
        writer.check(root == parser._get_active_vault_root().resolve(), "图库已切换")
        path = writer.verify_path(root, "metadata.json")
        revision = str(path.stat().st_mtime_ns)
        meta = writer.load(path)
        nodes = meta.setdefault("smartFolders", [])

        def walk(entries):
            for node in entries:
                yield node
                yield from walk(node.get("children") or [])

        by_id = {v["id"]: v for v in walk(nodes)}
        if p.op == "list":
            entries = []
            for node in by_id.values():
                try:
                    conditions = validate([Group.model_validate(g) for g in node.get("conditions") or []], native=True)
                except (ValidationError, ValueError, TypeError):
                    conditions = None
                entries.append(dict(id=node["id"], name=node["name"], conditions=conditions))

            def folder_options(nodes, prefix=""):
                for entry in nodes:
                    if entry.get("password"):
                        continue
                    label = prefix + entry["name"]
                    yield dict(id=entry["id"], name=label)
                    yield from folder_options(entry.get("children") or [], label + " / ")

            return dict(entries=entries, revision=revision, folders=list(folder_options(meta["folders"])))
        writer.check(
            revision == p.revision and not parser.get_library_status()["changed"], "图库已变化，请重新打开规则"
        )
        writer.check(str(meta.get("applicationVersion", "")).startswith("4."), "仅支持 Eagle 4")
        writer.check(p.name.strip() and (not p.id or p.id in by_id), "名称或文件夹无效")
        node = by_id.get(p.id)
        if node is None:
            node = dict(id=writer.uid(), children=[], description="")
            nodes.append(node)
        else:
            validate([Group.model_validate(g) for g in node["conditions"]])
        now = int(time.time() * 1000)
        node.update(name=p.name.strip(), conditions=validate(p.conditions, native=True), modificationTime=now)
        meta["modificationTime"] = now
        writer.commit(root, backup, {"metadata.json": meta})
        return dict(id=node["id"])


def matches(item, groups, colors):
    def rule(r):
        prop = r["property"]
        if prop == "ratio":
            if not item.width or not item.height:
                return False
            ratio = round(item.width / item.height, 4)
            value = round(float(r["value"]), 4)
            return {
                "equal": ratio == value,
                "notEqual": ratio != value,
                "greater": ratio > value,
                "greaterOrEqual": ratio >= value,
                "less": ratio < value,
                "lessOrEqual": ratio <= value,
            }[r["method"]]
        if prop == "color":
            if not colors:
                return False
            target = bytes.fromhex(r["value"][1:])
            near = any(sum((a - b) ** 2 for a, b in zip(rgb, target)) <= 90**2 for rgb in colors)
            return near == (r["method"] == "equal")
        return parser._eval_smart_rule(item, r)

    for group in groups:
        aggregate = all if group["match"] == "AND" else any
        if aggregate(rule(r) for r in group["rules"]) != (group["boolean"] == "TRUE"):
            return False
    return True


def run(root, backup, data):
    p = Query.model_validate(data)
    writer.check(root == parser._get_active_vault_root().resolve(), "图库已切换")
    if p.op in ("list", "save"):
        return smart(root, backup, p)
    if p.op in ("start", "cancel", "status"):
        return duplicates.scan(root, p.op, p.offset)
    items = parser.get_all_items()
    pending = 0
    if p.conditions or p.op == "search":
        conditions = validate(p.conditions)
        colors = {}
        if any(r["property"] == "color" for g in conditions for r in g["rules"]):
            colors, pending = palettes.enrich(root, items, p.fill)
        items = [i for i in items if matches(i, conditions, colors.get(i.id, []))]
    if p.op == "random":
        random.Random(p.seed).shuffle(items)
    return dict(
        pending=pending, total=len(items), items=[parser.item_to_dict(i) for i in items[p.offset : p.offset + 60]]
    )
