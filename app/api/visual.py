"""Studio and MCP visual queries. Only explicit 'assist' calls reach Magpie."""

import base64
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from app.api import vision
from app.api.visual_features import describe, groups, score
from app.api.visual_index import TYPES, VisualIndex, read_image
from app.vault import parser, writer

index = VisualIndex()


class Query(BaseModel):
    model_config = ConfigDict(extra="forbid")
    op: Literal["status", "start", "cancel", "search", "groups", "assist"]
    id: str = Field("", max_length=100)
    image: str = Field("", max_length=22400000)
    model: str = Field("", max_length=256)
    tags: list[str] = Field(default_factory=list, max_length=8)
    threshold: int = Field(90, ge=80, le=100)
    offset: int = Field(0, ge=0)


def run(root, backup, data):
    p = Query.model_validate(data)
    writer.check(root == parser._get_active_vault_root().resolve(), "图库已切换")
    items = {v.id: v for v in parser.get_all_items() if v.ext.lower() in TYPES}
    state, features = index.snapshot(root, backup, items, p.op)
    if p.op in ("start", "cancel", "status"):
        return state
    if p.op == "groups":
        clusters = groups(features, p.threshold)
        rows = [(key, value, n) for n, cluster in enumerate(clusters, 1) for key, value in cluster]
        state["groupCount"] = len(clusters)
    else:
        writer.check(bool(p.image) != bool(p.id), "请选择一张参考图")
        writer.check(not p.id or p.id in items, "参考图不可访问")
        reference = features.get(p.id)
        if p.op == "assist" or reference is None:
            raw = base64.b64decode(p.image, validate=True) if p.image else read_image(root, items[p.id])
            if p.op == "assist":
                return dict(tags=vision.suggest(raw, p.model))
            reference = describe(raw)
        tags = {v.strip().casefold() for v in p.tags if 0 < len(v.strip()) <= 24}

        def rank(key):
            value = score(reference, features[key])
            if tags:
                item = items[key]
                text = " ".join([item.name, *item.tags]).casefold()
                hits = sum(t in text for t in tags)
                value = round(value * 0.8 + 20 * min(1, hits / min(3, len(tags))), 1)
            return value

        rows = sorted(((k, rank(k), None) for k in features if k != p.id), key=lambda row: (-row[1], row[0]))[:240]
    state.update(
        totalItems=len(rows),
        items=[
            dict(parser.item_to_dict(items[key]), similarity=value, group=group)
            for key, value, group in rows[p.offset : p.offset + 60]
            if parser.get_item(key)
        ],
    )
    return state
