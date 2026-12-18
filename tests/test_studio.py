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

    def single_only(locked, item_id=None):
        assert item_id
        return original(locked, item_id)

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
