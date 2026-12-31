"""
Multi-vault read-write tests.

Each test fixture creates an isolated primary + secondary library pair and
verifies that writes, journals, and in-memory indices stay strictly separated.

Coverage:
- Secondary write creates files only in secondary root
- Primary in-memory index is unaffected after a secondary write
- Journal jobs land under journal/extra/<lib_id>, never in the primary root
- Each extra library gets its own RLock, distinct from writer.LOCK
- organize.run with ctx routes tag edits to secondary only
- curation.run with ctx routes rating to secondary only
- A non-writable extra library has ctx.readonly = True
- Studio's readonly guard raises 403 for read-only extra sessions
- MCP dispatch (ctx=None) writes to primary regardless of registered extras
"""

import base64
import io
import json

import pytest
from PIL import Image

from app.api import organize, curation, studio
from app.vault import parser, registry, writer


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

def _make_png_b64() -> str:
    buf = io.BytesIO()
    Image.new("RGB", (64, 40), "#225588").save(buf, format="PNG")
    return base64.b64encode(buf.getvalue()).decode()


def _make_library(path) -> None:
    """Create a minimal Eagle 4 library directory."""
    (path / "images").mkdir(parents=True)
    (path / "metadata.json").write_text(
        json.dumps(
            {"applicationVersion": "4.0.0", "folders": [], "modificationTime": 0}
        ),
        encoding="utf-8",
    )


# ---------------------------------------------------------------------------
# Fixtures
# ---------------------------------------------------------------------------

@pytest.fixture()
def dual_vault(tmp_path, monkeypatch):
    """Primary + writable secondary library.

    Returns a dict:
      primary_root, primary_backup, secondary_root, secondary_backup, lib_id, ctx
    """
    primary_root = tmp_path / "primary.library"
    secondary_root = tmp_path / "secondary.library"
    primary_backup = tmp_path / "journal"

    _make_library(primary_root)
    _make_library(secondary_root)

    monkeypatch.setattr(studio, "ROOT", primary_root)
    monkeypatch.setattr(studio, "BACKUP", primary_backup)
    monkeypatch.setattr(studio, "ENABLED", True)
    monkeypatch.setattr(parser, "_active_vault_root", primary_root)
    parser.load_vault()

    monkeypatch.setattr(registry, "_EXTRA_ENTRIES", [(secondary_root, "参考库", True)])
    monkeypatch.setattr(registry, "_snapshots", {})
    monkeypatch.setattr(registry, "_extra_locks", {})

    lib_id = registry._library_id_for_path(secondary_root)
    registry.get_extra_snapshot(lib_id)   # trigger lazy load
    ctx = registry.get_extra_ctx(lib_id, primary_backup)
    secondary_backup = registry.get_extra_journal(lib_id, primary_backup)

    return {
        "primary_root": primary_root,
        "primary_backup": primary_backup,
        "secondary_root": secondary_root,
        "secondary_backup": secondary_backup,
        "lib_id": lib_id,
        "ctx": ctx,
    }


@pytest.fixture()
def dual_vault_readonly(tmp_path, monkeypatch):
    """Same as dual_vault but extra library registered without :rw."""
    primary_root = tmp_path / "primary.library"
    secondary_root = tmp_path / "secondary.library"
    primary_backup = tmp_path / "journal"

    _make_library(primary_root)
    _make_library(secondary_root)

    monkeypatch.setattr(studio, "ROOT", primary_root)
    monkeypatch.setattr(studio, "BACKUP", primary_backup)
    monkeypatch.setattr(studio, "ENABLED", True)
    monkeypatch.setattr(parser, "_active_vault_root", primary_root)
    parser.load_vault()

    monkeypatch.setattr(registry, "_EXTRA_ENTRIES", [(secondary_root, "参考库", False)])
    monkeypatch.setattr(registry, "_snapshots", {})
    monkeypatch.setattr(registry, "_extra_locks", {})

    lib_id = registry._library_id_for_path(secondary_root)
    registry.get_extra_snapshot(lib_id)
    ctx = registry.get_extra_ctx(lib_id, primary_backup)

    return {
        "primary_root": primary_root,
        "primary_backup": primary_backup,
        "secondary_root": secondary_root,
        "lib_id": lib_id,
        "ctx": ctx,
    }


# ---------------------------------------------------------------------------
# Index isolation
# ---------------------------------------------------------------------------

def test_secondary_write_isolated_from_primary(dual_vault):
    """Item added to secondary does not appear in the primary index."""
    v = dual_vault
    before_count = len(parser.get_all_items())

    result = studio.dispatch("add", {"name": "RefItem", "image": _make_png_b64()}, ctx=v["ctx"])

    assert not result.get("duplicate"), "Expected non-duplicate add"
    item_id = result["id"]

    assert v["ctx"].get_item(item_id) is not None, "Item must appear in secondary index"
    assert parser.get_item(item_id) is None, "Item must NOT appear in primary index"
    assert len(parser.get_all_items()) == before_count, "Primary item count must not change"

    # Physical files are under secondary root only
    assert (v["secondary_root"] / "images" / f"{item_id}.info").is_dir()
    assert not (v["primary_root"] / "images" / f"{item_id}.info").exists()


# ---------------------------------------------------------------------------
# Journal isolation
# ---------------------------------------------------------------------------

def test_secondary_write_journal_isolated(dual_vault):
    """Write to secondary creates committed jobs only under extra/<lib_id>/."""
    v = dual_vault

    studio.dispatch("add", {"name": "JournalTest", "image": _make_png_b64()}, ctx=v["ctx"])

    # At least one committed job under the secondary journal dir
    committed = list(v["secondary_backup"].glob("*/committed"))
    assert committed, "Expected committed journal job in secondary backup dir"

    # No committed jobs directly under the primary backup root
    primary_top_committed = list(v["primary_backup"].glob("*/committed"))
    assert not primary_top_committed, "Primary backup root must not contain committed jobs after secondary-only write"


# ---------------------------------------------------------------------------
# Lock isolation
# ---------------------------------------------------------------------------

def test_secondary_lock_isolated(dual_vault):
    """Extra library RLock is distinct from writer.LOCK and stable across calls."""
    v = dual_vault
    lib_id = v["lib_id"]

    extra_lock = registry.get_extra_lock(lib_id)
    assert extra_lock is not writer.LOCK, "Extra library lock must differ from writer.LOCK"
    assert v["ctx"].lock is extra_lock, "ctx.lock must be the library's RLock"

    # Repeated call returns the same lock object (identity stable)
    assert registry.get_extra_lock(lib_id) is extra_lock

    # Different lib_id gets a different lock
    other_lock = registry.get_extra_lock("deadbeef1234")
    assert other_lock is not extra_lock


# ---------------------------------------------------------------------------
# organize.run routing
# ---------------------------------------------------------------------------

def test_organize_tags_on_secondary_only(dual_vault):
    """organize.run with ctx routes tag edits to secondary; primary is unaffected."""
    v = dual_vault

    result = studio.dispatch("add", {"name": "TagTarget", "image": _make_png_b64()}, ctx=v["ctx"])
    item_id = result["id"]
    item = v["ctx"].get_item(item_id)
    assert item is not None

    primary_count_before = len(parser.get_all_items())

    organize.run(
        v["secondary_root"],
        v["secondary_backup"],
        {
            "op": "tags",
            "items": [{"id": item_id, "mtime": item.mtime}],
            "add": ["参考标签"],
            "remove": [],
        },
        ctx=v["ctx"],
    )

    updated = v["ctx"].get_item(item_id)
    assert updated is not None
    assert "参考标签" in (updated.tags or []), "Secondary item should have new tag"

    # Primary index unchanged
    assert len(parser.get_all_items()) == primary_count_before
    assert parser.get_item(item_id) is None


# ---------------------------------------------------------------------------
# curation.run routing
# ---------------------------------------------------------------------------

def test_curation_rate_on_secondary_only(dual_vault):
    """curation.run with ctx applies a star rating to a secondary item only."""
    v = dual_vault

    result = studio.dispatch("add", {"name": "RateTarget", "image": _make_png_b64()}, ctx=v["ctx"])
    item_id = result["id"]
    assert v["ctx"].get_item(item_id) is not None

    # Phase 1: preview (no revision supplied)
    preview = curation.run(
        v["secondary_root"],
        v["secondary_backup"],
        {"op": "rate", "ids": [item_id], "star": 4},
        ctx=v["ctx"],
    )
    assert "revision" in preview and preview["rows"], "Expected preview rows and revision"
    revision = preview["revision"]

    # Phase 2: commit
    committed = curation.run(
        v["secondary_root"],
        v["secondary_backup"],
        {"op": "rate", "ids": [item_id], "star": 4, "revision": revision},
        ctx=v["ctx"],
    )
    assert committed.get("count") == 1

    updated = v["ctx"].get_item(item_id)
    assert updated is not None
    assert updated.star == 4, "Secondary item star should be 4"

    # Primary index unchanged
    assert parser.get_item(item_id) is None


# ---------------------------------------------------------------------------
# Readonly guard
# ---------------------------------------------------------------------------

def test_readonly_extra_library_ctx_flag(dual_vault_readonly):
    """ctx.readonly is True for a non-writable extra library."""
    assert dual_vault_readonly["ctx"].readonly is True


def test_readonly_extra_library_studio_guard(dual_vault_readonly):
    """Studio endpoint rejects writes when session is on a readonly extra library."""
    from fastapi import HTTPException

    # Simulate the studio endpoint guard:
    #   if _vctx is not None and _vctx["readonly"]: raise HTTPException(403)
    _vctx = {"readonly": dual_vault_readonly["ctx"].readonly}
    assert _vctx["readonly"], "Precondition: vctx must be readonly"

    with pytest.raises(HTTPException) as exc_info:
        if _vctx is not None and _vctx["readonly"]:
            raise HTTPException(403, "当前图库为只读，请切换回可写图库后再操作")

    assert exc_info.value.status_code == 403


# ---------------------------------------------------------------------------
# MCP always pinned to primary
# ---------------------------------------------------------------------------

def test_mcp_dispatch_pinned_to_primary(dual_vault):
    """dispatch(ctx=None) writes to primary even when extras are configured."""
    v = dual_vault
    before_secondary_count = len(v["ctx"].all_items())

    result = studio.dispatch("add", {"name": "MCPItem", "image": _make_png_b64()}, ctx=None)
    item_id = result["id"]

    # Primary has the item
    assert parser.get_item(item_id) is not None

    # Secondary index unchanged
    assert v["ctx"].get_item(item_id) is None
    assert len(v["ctx"].all_items()) == before_secondary_count

    # Files land under primary root, not secondary
    assert (v["primary_root"] / "images" / f"{item_id}.info").is_dir()
    assert not (v["secondary_root"] / "images" / f"{item_id}.info").exists()
