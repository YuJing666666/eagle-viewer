import asyncio

import pytest
from fastapi import HTTPException
from starlette.requests import Request

import app.api.folders as folders_api
import app.api.items as items_api


def test_all_items_pagination_and_type_filter(sample_library):
    first_page = folders_api.api_all_items(limit=2)
    documents = folders_api.api_all_items(type="document")

    assert first_page["total"] == 18
    assert len(first_page["items"]) == 2
    assert first_page["nextOffset"] == 2
    assert first_page["hasMore"] is True
    assert {item["id"] for item in documents["items"]} == {
        "item-three",
        "item-xmind",
        "item-doc",
        "item-graffle",
        "item-pdf",
        "item-notes",
    }
    assert "annotation" not in first_page["items"][0]
    assert "bpm" in first_page["items"][0]
    assert "annotation" in items_api.api_item_detail(first_page["items"][0]["id"])


def test_folder_tag_search_and_recent_lists(sample_library):
    folder = folders_api.api_folder_items("child", sort="name", dir="asc")
    tagged = folders_api.api_tag_items("blue")
    searched = folders_api.api_search("First")
    recent = folders_api.api_recent(days=7)

    assert folder["folderId"] == "child"
    assert tagged["tag"] == "blue"
    assert searched["query"] == "First"
    assert [item["id"] for item in searched["items"]] == ["item-one"]
    assert recent["days"] == 7


def test_eagle_password_folder_and_item_endpoints_cannot_be_bypassed(sample_library):
    tree = folders_api.api_tree()["folders"]
    protected = next(node for node in tree[0]["children"] if node["id"] == "protected")

    assert protected == {
        "id": "protected",
        "name": "Protected",
        "description": "Eagle password folder",
        "children": [],
        "count": 0,
        "locked": True,
    }
    with pytest.raises(HTTPException) as folder_exc:
        folders_api.api_folder_items("protected-child")
    assert folder_exc.value.status_code == 423
    with pytest.raises(HTTPException) as item_exc:
        items_api.api_item_detail("item-locked")
    assert item_exc.value.status_code == 404


def test_resolve_items_returns_current_metadata(sample_library):
    result = items_api.api_resolve_items(["item-two", "missing", "item-one"])
    assert [item["id"] for item in result["items"]] == ["item-two", "item-one"]


def test_proprietary_asset_thumbnail_and_download_keep_distinct_paths(sample_library):
    detail = items_api.api_item_detail("item-graffle")
    thumbnail = items_api.api_item_thumbnail("item-graffle")
    original = items_api.api_item_file("item-graffle", download=True)

    assert detail["hasThumbnail"] is True
    assert str(thumbnail.path).endswith("remote-review-workflow_thumbnail.svg")
    assert str(original.path).endswith("remote-review-workflow.graffle")
    assert "remote%20review%20workflow.graffle" in original.headers["content-disposition"].lower()


def test_media_file_supports_mobile_ranges_and_pdf_embedding(sample_library):
    range_request = Request({"type": "http", "headers": [(b"range", b"bytes=0-9")]})
    media = items_api.api_item_file("item-mp4", request=range_request)

    assert media.status_code == 206
    assert media.headers["content-range"] == "bytes 0-9/32"
    assert media.headers["accept-ranges"] == "bytes"
    async def collect_body():
        return b"".join([chunk async for chunk in media.body_iterator])

    assert asyncio.run(collect_body()) == (sample_library / "images" / "item-mp4.info" / "product-clip.mp4").read_bytes()[:10]

    pdf = items_api.api_item_file("item-pdf")
    assert pdf.headers["x-frame-options"] == "SAMEORIGIN"
    assert pdf.headers["content-security-policy"] == "frame-ancestors 'self'"


def test_webp_and_modern_image_extensions_resolve_image_mime_types(tmp_path, monkeypatch):
    webp_file = tmp_path / "sample.webp"
    webp_file.write_bytes(b"RIFF\x00\x00\x00\x00WEBPVP8 ")
    item = type(
        "StubItem",
        (),
        {
            "id": "stub-webp",
            "name": "sample",
            "ext": "webp",
            "main_file_path": str(webp_file),
            "thumbnail_path": "",
        },
    )()
    monkeypatch.setattr(items_api, "get_item", lambda _id: item)
    monkeypatch.setattr(items_api.mimetypes, "guess_type", lambda _p: (None, None))

    thumb = items_api.api_item_thumbnail("stub-webp")
    assert thumb.media_type == "image/webp"
    assert str(thumb.path) == str(webp_file)

    original = items_api.api_item_file("stub-webp")
    assert original.media_type == "image/webp"


def test_named_item_file_route_serves_original_image(sample_library):
    from fastapi.testclient import TestClient
    from app.main import app

    client = TestClient(app)
    base = client.get("/api/items/item-one/file")
    res = client.get("/api/items/item-one/file/First%20Asset.png")
    assert base.status_code == 200
    assert res.status_code == 200
    assert res.headers["content-type"] == base.headers["content-type"]
    assert res.content == base.content

    # Cosmetic filename never influences filesystem lookup
    res_other = client.get("/api/items/item-one/file/anything.png")
    assert res_other.status_code == 200
    assert res_other.content == base.content


def test_fast_webp_preview_compresses_large_png_and_protects_svg_and_locked(tmp_path, monkeypatch, sample_library):
    from fastapi.testclient import TestClient
    from PIL import Image
    from app.main import app

    client = TestClient(app)

    # SVG passes through with sandbox CSP; locked item returns 404
    svg_res = client.get("/api/items/item-svg/preview?w=1200")
    assert svg_res.status_code == 200
    assert svg_res.headers["x-preview-mode"] == "original"
    assert "sandbox" in svg_res.headers["content-security-policy"]
    assert client.get("/api/items/item-locked/preview").status_code == 404

    # Large noisy PNG (>280KB, 2400x1600) is transcoded to smaller WebP at bucket 1200 and cached
    big_png = tmp_path / "big.png"
    import os
    raw_img = Image.frombytes("RGB", (2400, 1600), os.urandom(2400 * 1600 * 3))
    raw_img.save(big_png, format="PNG")
    orig_size = big_png.stat().st_size
    assert orig_size > 300_000

    stub = type(
        "BigStub",
        (),
        {
            "id": "stub-big-png",
            "name": "big",
            "ext": "png",
            "width": 2400,
            "height": 1600,
            "main_file_path": str(big_png),
            "thumbnail_path": "",
        },
    )()
    monkeypatch.setattr(items_api, "_PREVIEW_CACHE_DIR", tmp_path / "pvcache")
    monkeypatch.setattr(items_api, "get_item", lambda item_id: stub if item_id == "stub-big-png" else None)

    res1 = client.get("/api/items/stub-big-png/preview?w=1200")
    assert res1.status_code == 200
    assert res1.headers["content-type"] == "image/webp"
    assert res1.headers["x-preview-mode"] == "webp"
    assert len(res1.content) < orig_size * 0.5
    # Verify decoded dimensions fit within 1200x1200
    import io
    with Image.open(io.BytesIO(res1.content)) as out_img:
        assert max(out_img.size) == 1200

    # Second hit serves from disk cache identically
    res2 = client.get("/api/items/stub-big-png/preview?w=1200")
    assert res2.status_code == 200
    assert res2.content == res1.content

