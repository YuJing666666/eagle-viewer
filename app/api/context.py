"""
FastAPI dependency that returns the vault snapshot appropriate for the current
browser session.

- If the session has ``active_lib_id`` set to an extra (read-only) library id,
  returns the snapshot from registry.py.
- Otherwise returns ``None``, which callers interpret as "use the primary vault
  globals in parser.py" (i.e. the existing behaviour).

Studio / MCP / write endpoints never use this dependency; they always operate on
the primary vault through parser.py directly.
"""
from __future__ import annotations

from typing import Any

from fastapi import Request

from app.vault import registry


def vault_ctx(request: Request) -> dict[str, Any] | None:
    """Return the extra-library snapshot for the current session, or None for the primary vault."""
    session = getattr(request, "session", None) or request.scope.get("session") or {}
    lib_id: str = session.get("active_lib_id", "")
    if not lib_id:
        return None
    if not registry.is_extra_library(lib_id):
        # Could be primary lib id or stale — fall back to primary
        return None
    return registry.get_extra_snapshot(lib_id)
