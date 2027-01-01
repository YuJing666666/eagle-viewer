"""
FastAPI dependency helpers that resolve the vault write-target for the current
browser session.

- Session has ``active_lib_id`` pointing at a configured extra library:
  returns a dict describing that library (snapshot, ctx, root, backup,
  readonly).  Writable extra libraries get full Studio write support routed
  through ``registry._ExtraCtx``.
- Otherwise returns ``None``, which callers interpret as "use the primary
  vault globals in parser.py / writer.py" (the existing behaviour).

``/api/eagle-mcp`` never calls this: MCP dispatch always stays pinned to the
primary library regardless of any browser session state.
"""
from __future__ import annotations

import os
from pathlib import Path
from typing import Any

from fastapi import Request

from app.vault import registry


def vault_ctx(request: Request) -> dict[str, Any] | None:
    """Return the extra-library context for this request/session, or None for primary."""
    explicit = (
        request.query_params.get("library")
        or request.query_params.get("libraryId")
        or request.headers.get("x-eagle-library")
        or ""
    ).strip()
    if explicit:
        lib_id = explicit
    else:
        session = getattr(request, "session", None) or request.scope.get("session") or {}
        lib_id = session.get("active_lib_id", "") or ""
    if not lib_id:
        return None
    if not registry.is_extra_library(lib_id):
        # Primary library id or stale id: fall back to primary vault globals.
        return None
    snap = registry.get_extra_snapshot(lib_id)
    if snap is None:
        return None
    entry = registry.get_extra_entry(lib_id)
    if entry is None:
        return None
    lib_path, _, writable = entry
    base_journal = Path(os.environ.get("EAGLE_JOURNAL", "/journal"))
    ctx = registry.get_extra_ctx(lib_id, base_journal)
    if ctx is None:
        return None
    return {
        **snap,
        "snap": snap,
        "lib_id": lib_id,
        "root": ctx.root,
        "backup": ctx.backup or registry.get_extra_journal(lib_id, base_journal),
        "ctx": ctx,
        "readonly": ctx.readonly,
    }
