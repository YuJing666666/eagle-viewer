import base64
import io
import json
from concurrent.futures import ThreadPoolExecutor
from PIL import Image
import pytest
from app.api import studio
from app.vault import parser, writer


@pytest.fixture
def library(tmp_path, monkeypatch):
    root = tmp_path / "sample.library"
    (root / "images").mkdir(parents=True)
    (root / "metadata.json").write_text('{"applicationVersion":"4.0.0","folders":[]}')
    monkeypatch.setattr(studio, "ROOT", root)
    monkeypatch.setattr(studio, "BACKUP", tmp_path / "journal")
    monkeypatch.setattr(parser, "_active_vault_root", root)
    parser.load_vault()
    buf = io.BytesIO()
    Image.new("RGB", (64, 40), "#99aa33").save(buf, format="PNG")
    return dict(name="Test", image=base64.b64encode(buf.getvalue()).decode())


def test_readback(library):
    folder = studio.dispatch("folder", dict(name="test"))["id"]
    item = studio.dispatch("add", library)
    data = dict(
        id=item["id"], folders=[folder], tags=["测试", "测试"], star=4, url="https://example.org", annotation="notes"
    )
    studio.dispatch("edit", data)
    parser.load_vault()
    result = parser.get_items_in_folder(folder)[0]
    assert result.tags == ["测试"] and result.star == 4 and result.annotation == "notes"
    assert result.id in json.loads((studio.ROOT / "mtime.json").read_text())
    assert json.loads((studio.ROOT / "tags.json").read_text())["historyTags"] == ["测试"]
    assert studio.dispatch("search", dict(query="测试"))["total"] == 1


def test_concurrent(library):
    with ThreadPoolExecutor(4) as ex:
        results = list(ex.map(lambda _: studio.dispatch("add", library), range(4)))
    assert sum(not i["duplicate"] for i in results) == 1
    assert len({i["id"] for i in results}) == 1


def test_recovery(library, monkeypatch):
    old = writer.atomic

    def fail(path, content):
        if path == studio.ROOT / "tags.json":
            raise OSError("test interruption")
        old(path, content)

    monkeypatch.setattr(writer, "atomic", fail)
    with pytest.raises(OSError):
        studio.dispatch("add", library)
    assert not list((studio.ROOT / "images").glob("*.info"))
    assert not (studio.ROOT / "mtime.json").exists()
    assert parser.get_all_items() == []


def test_invalid(library):
    for url in ["https://127.0.0.1/test", "http://example.org", "https://[::1]/", "https://169.254.169.254/"]:
        with pytest.raises(ValueError):
            studio.fetch_image(url)
    with pytest.raises(ValueError):
        studio.dispatch("edit", dict(id="../metadata", tags=["oops"]))
    with pytest.raises(ValueError):
        studio.dispatch("add", dict(name="No", image="bm90YW5pbWFnZQ=="))
    with pytest.raises(ValueError):
        studio.dispatch("add", dict(**library, folders=["missing"]))


def test_recover_interrupted_index(library):
    original = (studio.ROOT / "metadata.json").read_bytes()
    job = studio.BACKUP / "1"
    job.mkdir(parents=True)
    (job / "metadata.json").write_bytes(original)
    (job / "pending").write_text(json.dumps(dict(existing=["metadata.json"], absent=[], new=None)))
    (studio.ROOT / "metadata.json").write_text("{}")
    assert studio.dispatch("search", {})["total"] == 0
    assert (studio.ROOT / "metadata.json").read_bytes() == original
    assert (job / "rolled-back").exists()


def test_locked_folder(library):
    path = studio.ROOT / "metadata.json"
    meta = json.loads(path.read_text())
    meta["folders"] = [dict(id="locked", name="secret", password="protected", children=[dict(id="sub", name="hidden")])]
    path.write_text(json.dumps(meta))
    assert not studio.dispatch("search", {})["folders"]
    with pytest.raises(ValueError):
        studio.dispatch("add", dict(**library, folders=["sub"]))


def test_delta_index_matches_full_reload(library, monkeypatch):
    original = parser._load_items

    def single_only(locked, item_id=None, deleted=None):
        assert item_id
        return original(locked, item_id, deleted)

    with monkeypatch.context() as ctx:
        ctx.setattr(parser, "_load_items", single_only)
        folder = studio.dispatch("folder", {"name": "Test"})["id"]
        item = studio.dispatch("add", library)
        studio.dispatch("edit", {"id": item["id"], "folders": [folder], "tags": ["test"], "star": 5})
        assert not parser.get_library_status(True)["changed"]
        assert parser.get_items_by_tag("test")[0].id == item["id"]
        assert parser.get_items_in_folder(folder)[0].star == 5
        before = studio.dispatch("search", {})
    parser.load_vault()
    assert before == studio.dispatch("search", {})


def test_external_change_blocks_write(library):
    path = studio.ROOT / "metadata.json"
    path.write_text(path.read_text() + " ")
    with pytest.raises(ValueError, match="外部图库"):
        studio.dispatch("add", library)


@pytest.fixture
def mock_vision(monkeypatch):
    from app.api import vision

    calls = []

    def fake_gateway(method, endpoint, **kwargs):
        if endpoint == "models":
            return {"data": [{"id": "test-vision"}]}
        assert method == "POST" and endpoint == "chat/completions"
        payload = kwargs["json"]
        assert payload["model"] == "test-vision"
        calls.append(payload)
        return {"choices": [{"message": {"content": '{"tags":["配色","绿","绿","<bad>"]}'}}]}

    monkeypatch.setattr(vision, "gateway", fake_gateway)
    return calls


def test_autotag_preview_and_merge(library, mock_vision):
    row = studio.dispatch("add", dict(**library, tags=["人工"], annotation="private note"))
    assert not mock_vision
    args = {"id": row["id"], "model": "test-vision"}
    assert studio.dispatch("vision_models", {})["models"] == ["test-vision"]
    result = studio.dispatch("autotag", args)
    assert result["suggestions"] == ["配色", "绿"] and not result["applied"]
    assert parser.get_item(row["id"]).tags == ["人工"]
    assert "private note" not in str(mock_vision)
    studio.dispatch("autotag", dict(**args, apply=True))
    parser.load_vault()
    assert parser.get_item(row["id"]).tags == ["人工", "配色", "绿"]


def test_autotag_import(library, mock_vision):
    out = studio.dispatch("add", dict(**library, model="test-vision", tags=["人工"]))
    assert out["tags"] == ["人工", "配色", "绿"]
    content = mock_vision[0]["messages"][0]["content"]
    image = content[1]["image_url"]["url"]
    assert image.startswith("data:image/jpeg;base64,")
    with Image.open(io.BytesIO(base64.b64decode(image.split(",")[1]))) as im:
        assert max(im.size) <= 1024 and not im.getexif()


def test_bad_model_or_image(library, mock_vision):
    for model in ("", "not-in-list"):
        with pytest.raises(ValueError):
            studio.dispatch("add", dict(**library, model=model))
    with pytest.raises(ValueError):
        studio.dispatch("autotag", {"id": "missing", "model": "test-vision"})
    assert not mock_vision and parser.get_all_items() == []


def test_invalid_suggestions_do_not_write(library, monkeypatch):
    from app.api import vision

    row = studio.dispatch("add", dict(**library, tags=["keep"]))
    monkeypatch.setattr(vision, "models", lambda: ["test-vision"])
    monkeypatch.setattr(vision, "gateway", lambda *a, **kw: {"choices": []})
    with pytest.raises(ValueError):
        studio.dispatch("autotag", {"id": row["id"], "model": "test-vision", "apply": True})
    assert parser.get_item(row["id"]).tags == ["keep"]


def test_review_queue_and_stale_requests(library):
    from app.api import review

    db = studio.BACKUP
    item = studio.dispatch("add", dict(library, tags=["keep"]))

    def current():
        return review.page({}, db)["items"][0]

    def decision(action, v, tags=None):
        return review.batch(studio.ROOT, db, dict(action=action, items=[dict(id=item["id"], version=v, tags=tags)]))[
            "results"
        ][0]

    initial = current()
    assert decision("stage", initial["version"], ["red", "red"])["status"] == "pending"
    assert current()["tags"] == ["keep"]
    assert "error" in decision("approve", initial["version"])
    assert review.page({"status": "pending"}, db)["total"] == 1
    assert decision("reject", current()["version"])["status"] == "rejected"
    assert current()["tags"] == ["keep"]
    decision("stage", current()["version"], ["blue"])
    studio.dispatch("edit", dict(id=item["id"], annotation="external"))
    assert current()["stale"]
    assert "error" in decision("approve", current()["version"])
    decision("stage", current()["version"], ["blue"])
    assert decision("approve", current()["version"])["status"] == "approved"
    parser.load_vault()
    assert current()["tags"] == ["keep", "blue"]
    assert review.page({}, None)["items"][0]["suggestions"] == []


def test_review_partial_failure_and_paging(library):
    from app.api import review

    root, db = studio.ROOT, studio.BACKUP
    studio.dispatch("add", library)
    item = review.page({"status": "untagged", "limit": 1}, db)["items"][0]
    assert review.page({"offset": 1}, db)["items"] == []
    assert review.page({"status": "unclassified"}, db)["total"] == 1
    actions = [dict(id=item["id"], version=item["version"], tags=["coat"]), dict(id="missing", version="bad")]
    results = review.batch(root, db, dict(action="stage", items=actions))["results"]
    assert results[0]["status"] == "pending" and "error" in results[1]
    assert review.page({"query": "coat"}, db)["total"] == 1
    assert review.page({"status": "approved"}, db)["total"] == 0


def test_edit_old_record_without_source(library):
    row = studio.dispatch("add", library)
    path = studio.ROOT / "images" / (row["id"] + ".info") / "metadata.json"
    data = json.loads(path.read_bytes())
    data.pop("url")
    path.write_text(json.dumps(data))
    parser.load_vault()
    updated = studio.dispatch("edit", {"id": row["id"], "tags": ["ok"]})
    assert updated["tags"] == ["ok"] and updated["url"] == ""


def test_gallery_roundtrip(library):
    from app.api.organize import run

    root, backup = studio.ROOT, studio.BACKUP
    key = studio.dispatch("add", library)["id"]
    assert run(root, backup, dict(op="color", color="#99aa33"))["total"] == 1

    def act(op, **kwargs):
        row = dict(id=key, mtime=parser.get_item(key).mtime)
        return run(root, backup, dict(op=op, items=[row], **kwargs))

    act("tags", add=["棉", "夏季"])
    act("tags", remove=["棉"], add=["夏季"])
    item = parser.get_item(key)
    assert item.tags == ["夏季"]
    old = dict(id=key, mtime=item.mtime, name="衬衣 01")
    run(root, backup, dict(op="rename", items=[old]))
    assert (root / "images" / (key + ".info") / "衬衣 01.png").is_file()
    with pytest.raises(ValueError):
        run(root, backup, dict(op="trash", items=[old]))
    act("trash")
    assert not parser.get_item(key)
    parser.load_vault()
    row = run(root, backup, dict(op="bin"))["items"][0]
    assert row["name"] == "衬衣 01"
    run(root, backup, dict(op="restore", items=[dict(id=key, mtime=row["mtime"])]))
    assert not parser.get_deleted_items()
    assert parser.get_item(key).tags == ["夏季"]
    assert not parser.get_library_status(deep=True)["changed"]


def test_gallery_rename_rollback(library, monkeypatch):
    from app.api.organize import run

    key = studio.dispatch("add", library)["id"]
    item = parser.get_item(key)
    original = writer.atomic

    def fail_once(path, data):
        if path == studio.ROOT / "mtime.json":
            monkeypatch.setattr(writer, "atomic", original)
            raise OSError("interrupted")
        original(path, data)

    monkeypatch.setattr(writer, "atomic", fail_once)
    with pytest.raises(OSError):
        run(studio.ROOT, studio.BACKUP, dict(op="rename", items=[dict(id=key, mtime=item.mtime, name="New")]))
    assert parser.get_item(key).name == "Test"
    assert parser.get_item(key).main_file_path == item.main_file_path
