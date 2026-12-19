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
    from app.api.organize import bin_preview
    assert Image.open(io.BytesIO(bin_preview(root, key))).size == (64, 40)
    with pytest.raises(ValueError):
        bin_preview(root, "../" + key)
    run(root, backup, dict(op="restore", items=[dict(id=key, mtime=row["mtime"])]))
    with pytest.raises(ValueError):
        bin_preview(root, key)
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


def test_properties_and_folder_moves(library):
    from app.api.organize import run

    def change(op, **values):
        return run(studio.ROOT, studio.BACKUP, dict(op=op, **values))

    a = change("create", title="A")["id"]
    b = change("create", title="B")["id"]
    c = change("create", title="C", target=a)["id"]
    key = studio.dispatch("add", dict(**library, folders=[c], tags=["old"]))["id"]
    row = dict(id=key, mtime=parser.get_item(key).mtime, name="new")
    change("properties", items=[row], add=["tag"], remove=["old"], star=5, annotation="notes")
    with pytest.raises(ValueError):
        change("properties", items=[row], star=0)
    with pytest.raises(ValueError):
        change("move", folder=a, target=c)
    change("move", folder=b, target=a, position="before")
    change("move", folder=c, target=b)
    change("renameFolder", folder=b, title="Updated")
    parser.load_vault()
    roots = parser.get_folder_tree()
    assert [v.id for v in roots] == [b, a]
    assert roots[0].name == "Updated" and roots[0].children[0].id == c
    item = parser.get_item(key)
    assert (item.name, item.tags, item.star, item.annotation, item.folders) == ("new", ["tag"], 5, "notes", [c])
    assert parser.item_to_dict(item)["star"] == 5
    assert not parser.get_library_status(deep=True)["changed"]


def test_folder_changes_reject_protected_or_stale_tree(library):
    from app.api.organize import run

    root, backup = studio.ROOT, studio.BACKUP
    path = root / "metadata.json"
    nodes = [
        dict(id="locked", name="Locked", password="protected", children=[dict(id="child", name="Hidden")]),
        dict(id="other", name="Other"),
    ]
    path.write_text(json.dumps(dict(applicationVersion="4.0", folders=nodes)))
    parser.load_vault()
    before = path.read_bytes()
    for payload in [
        dict(op="move", folder="other", target="locked"),
        dict(op="move", folder="child", target="other"),
        dict(op="renameFolder", folder="child", title="Changed"),
        dict(op="create", target="child", title="New"),
        dict(op="move", folder="other", target="missing"),
        dict(op="deleteFolder", folder="locked"),
        dict(op="deleteFolder", folder="child"),
        dict(op="deleteFolder", folder="missing"),
    ]:
        with pytest.raises(ValueError):
            run(root, backup, payload)
        assert path.read_bytes() == before
    path.write_bytes(before + b" ")
    with pytest.raises(ValueError):
        run(root, backup, dict(op="move", folder="other"))
    assert path.read_bytes() == before + b" "


def test_discovery_rules_and_stale_edit(library):
    from app.api import discovery

    def run(op, **payload):
        return discovery.run(studio.ROOT, studio.BACKUP, dict(op=op, **payload))

    item = studio.dispatch("add", library)
    rules = [
        dict(
            match="OR",
            rules=[
                dict(property="width", method="greater", value=60),
                dict(property="name", method="equal", value="Other"),
            ],
        ),
        dict(match="AND", boolean="FALSE", rules=[dict(property="type", method="equal", value="jpg")]),
    ]
    assert run("search", conditions=rules)["items"][0]["id"] == item["id"]
    assert run("random", seed=4, offset=1)["items"] == []
    revision = run("list")["revision"]
    key = run("save", conditions=rules, name="Demo", revision=revision)["id"]
    assert parser.get_items_in_smart_folder(key)[0].id == item["id"]
    with pytest.raises(ValueError):
        run("save", id=key, conditions=rules, name="Stale", revision=revision)
    rules[0]["rules"][0]["value"] = 120
    run("save", id=key, conditions=rules, name="Updated", revision=run("list")["revision"])
    assert not parser.get_items_in_smart_folder(key)
    assert run("list")["entries"][0]["name"] == "Updated"


def test_duplicate_scan_compares_contents(library, monkeypatch):
    from app.api import duplicates
    from types import SimpleNamespace

    items = []
    for key, content in zip("ABCD", [b"123", b"321", b"123", b"1"]):
        path = studio.ROOT / "images" / (key + ".info") / "file.png"
        path.parent.mkdir()
        path.write_bytes(content)
        items.append(SimpleNamespace(id=key, main_file_path=path, ext="png"))
    monkeypatch.setattr(duplicates, "_state", dict(status="running"))
    monkeypatch.setattr(duplicates, "_groups", [])
    monkeypatch.setattr(parser, "get_all_items", lambda: items)
    monkeypatch.setattr(parser, "item_to_dict", lambda i: dict(id=i.id))
    duplicates._scan(studio.ROOT, items)
    result = duplicates.scan(studio.ROOT, "status", 0)
    assert result["groups"] == 1
    assert [i["id"] for i in result["items"]] == ["A", "C"]
    items.pop(0)
    assert duplicates.scan(studio.ROOT, "status", 0)["groups"] == 0


def test_batch_preview_merge_and_guarded_undo(library):
    from app.api import curation

    def run(**payload):
        return curation.run(studio.ROOT, studio.BACKUP, payload)

    key = studio.dispatch("add", dict(**library, tags=["Old", "Keep", "New"]))["id"]
    merge = dict(op="merge", source="Old", target="New")
    preview = run(**merge)
    assert parser.get_item(key).tags == ["Old", "Keep", "New"]
    result = run(**merge, revision=preview["revision"])
    assert parser.get_item(key).tags == ["New", "Keep"]
    run(op="undo", revision=result["token"])
    assert parser.get_item(key).tags == ["Old", "Keep", "New"]
    rating = dict(op="rate", ids=[key], star=4)
    result = run(**rating, revision=run(**rating)["revision"])
    assert parser.get_item(key).star == 4
    studio.dispatch("edit", dict(id=key, annotation="later"))
    with pytest.raises(ValueError):
        run(op="undo", revision=result["token"])


def test_combination_ratio_and_palette(library):
    from app.api import discovery

    studio.dispatch("add", library)
    rules = [dict(property="color", method="equal", value="#99aa33"), dict(property="ratio", method="equal", value=1.6)]
    payload = dict(op="search", conditions=[dict(match="AND", rules=rules)])
    assert discovery.run(studio.ROOT, studio.BACKUP, payload)["total"] == 1
    rules[1]["value"] = 2
    assert discovery.run(studio.ROOT, studio.BACKUP, payload)["total"] == 0


def test_import_without_legacy_size_does_not_duplicate(library):
    key = studio.dispatch("add", library)["id"]
    path = studio.ROOT / "images" / (key + ".info") / "metadata.json"
    record = json.loads(path.read_text())
    record.pop("size")
    path.write_text(json.dumps(record))
    parser.load_vault()
    assert studio.dispatch("add", library)["duplicate"]
    assert len(parser.get_all_items()) == 1


def test_missing_palette_can_be_filled_without_writing(library):
    from app.api import discovery

    key = studio.dispatch("add", library)["id"]
    path = studio.ROOT / "images" / (key + ".info") / "metadata.json"
    record = json.loads(path.read_text())
    record.pop("palettes")
    path.write_text(json.dumps(record))
    parser.load_vault()
    payload = dict(
        op="search", conditions=[dict(match="AND", rules=[dict(property="color", method="equal", value="#99aa33")])]
    )
    assert discovery.run(studio.ROOT, studio.BACKUP, payload)["pending"] == 1
    result = discovery.run(studio.ROOT, studio.BACKUP, dict(**payload, fill=True))
    assert result["total"] == 1 and result["pending"] == 0
    assert json.loads(path.read_text()) == record


def test_visual_local_search_and_opt_in_ai(library, mock_vision, monkeypatch):
    from app.api import visual
    from app.api.visual_index import VisualIndex

    first = studio.dispatch("add", library)["id"]
    second = studio.dispatch("add", dict(name="Other", image=base64.b64encode(_visual_sample(160)).decode()))["id"]
    items = {i.id: i for i in parser.get_all_items()}
    index = VisualIndex()
    monkeypatch.setattr(visual, "index", index)

    def run(**params):
        return visual.run(studio.ROOT, studio.BACKUP, params)

    run(op="status")
    index.build(studio.ROOT, studio.BACKUP, items)
    assert run(op="status")["ready"] == 2
    assert studio.dispatch("visual_status", {})["ready"] == 2
    assert studio.dispatch("visual_search", {"id": first})["items"][0]["id"] == second
    assert run(op="search", id=first)["items"][0]["id"] == second
    assert run(op="search", image=library["image"])["items"][0]["id"] == first
    with pytest.raises(ValueError):
        run(op="search", id="hidden")
    with pytest.raises(ValueError):
        run(op="search", image="AAAA")
    assert not mock_vision
    assert run(op="assist", model="test-vision", image=library["image"])["tags"] == ["配色", "绿"]
    assert len(mock_vision) == 1 and not parser.get_item(first).tags
    monkeypatch.setattr(visual.parser, "get_all_items", lambda: [items[first]])
    assert run(op="search", id=first)["items"] == []
    with pytest.raises(ValueError):
        run(op="assist", id=second, model="test-vision")
    assert len(mock_vision) == 1


def _visual_sample(width, reverse=False, quality=95):
    from PIL import ImageDraw

    image = Image.new("RGB", (400, 300), "#f7eacc")
    draw = ImageDraw.Draw(image)
    draw.rectangle((0, 185, 400, 300), fill="#194959")
    draw.ellipse((42, 24, 155, 137), fill="#dd592c")
    draw.polygon([(120, 220), (260, 57), (380, 220)], fill="#3d6c61")
    if reverse:
        image = image.transpose(Image.Transpose.FLIP_LEFT_RIGHT)
    buf = io.BytesIO()
    image.resize((width, width * 3 // 4)).save(buf, format="JPEG", quality=quality)
    return buf.getvalue()


def test_visual_groups_resized_and_recompressed():
    from app.api.visual_features import describe, groups, score

    ref = describe(_visual_sample(400))
    resized = describe(_visual_sample(128, quality=64))
    flipped = describe(_visual_sample(400, True))
    assert score(ref, resized) >= 90 > score(ref, flipped)
    assert len(groups(dict(a=ref, b=resized, c=flipped), 90)[0]) == 2


def test_visual_index_resume_and_stale_filter(library, monkeypatch):
    from app.api import visual_index

    key = studio.dispatch("add", library)["id"]
    item = parser.get_item(key)
    items = {key: item}

    def build():
        index = visual_index.VisualIndex()
        index.snapshot(studio.ROOT, studio.BACKUP, items, "status")
        index.build(studio.ROOT, studio.BACKUP, items)
        return index

    build()
    monkeypatch.setattr(visual_index, "read_image", lambda *args: pytest.fail("cache miss"))
    index = build()
    assert key in index.features
    item.mtime += 1
    assert not index.snapshot(studio.ROOT, studio.BACKUP, items, "status")[1]


def test_semantic_query_only_returns_current_visible_images(library, monkeypatch):
    from app.api import semantic

    key = studio.dispatch("add", library)["id"]
    calls = []

    def fake_call(backup, op, **fields):
        calls.append(fields)
        assert op == "query"
        return [["hidden", 81], [key, 43.5]]

    monkeypatch.setattr(semantic, "call", fake_call)
    assert studio.dispatch("semantic_search", {"query": "绿色海报"})["items"][0]["id"] == key
    assert set(calls[0]["visible"]) == {key}
    assert calls[0]["text"] == "绿色海报"
    assert not calls[0]["image"]
    assert semantic.run(studio.ROOT, studio.BACKUP, dict(op="query", id=key, text="参考"))["items"] == []
    with pytest.raises(ValueError):
        semantic.run(studio.ROOT, studio.BACKUP, dict(op="query", id="hidden"))
    with pytest.raises(ValueError):
        semantic.run(studio.ROOT, studio.BACKUP, dict(op="query", text="  "))
    assert len(calls) == 2


def test_semantic_index_incremental(library, monkeypatch):
    from app.api import semantic

    key = studio.dispatch("add", library)["id"]
    cached = {}

    def fake_call(backup, op, **fields):
        if op == "list":
            return cached
        assert op == "add" and not cached
        for k, stamp, raw in fields["entries"]:
            assert k == key and raw
            cached[k] = stamp
        return list(cached)

    monkeypatch.setattr(semantic, "call", fake_call)
    index = semantic.Index()
    index.build(studio.ROOT, studio.BACKUP)
    assert index.state["ready"] == 1
    index.build(studio.ROOT, studio.BACKUP)
    assert index.state["status"] == "done" and index.state["ready"] == 1


def test_quick_export(library):
    import zipfile
    from app.api.transfer import export

    key = studio.dispatch("add", library)["id"]
    jpg = export(studio.ROOT, dict(ids=[key], format="jpg", edge=32))
    with Image.open(io.BytesIO(jpg.body)) as photo:
        assert photo.size == (32, 20) and photo.format == "JPEG"
    archive = export(studio.ROOT, dict(ids=[key, key], format="original"))
    with zipfile.ZipFile(io.BytesIO(archive.body)) as z:
        assert len(set(z.namelist())) == 2
        assert z.read(z.namelist()[0]) == base64.b64decode(library["image"])
    for invalid in [dict(ids=[], format="png"), dict(ids=[key], format="webp", edge=-1),
                    dict(ids=[key]*51, format="jpg")]:
        with pytest.raises(ValueError):
            export(studio.ROOT, invalid)


def test_inbox_stability_and_restart(library, monkeypatch):
    from app.api.transfer import Inbox

    monkeypatch.delenv("EAGLE_INBOX", raising=False)
    studio.BACKUP.mkdir(exist_ok=True)
    box = Inbox(studio.ROOT, studio.BACKUP)
    assert not box.control({})["enabled"]
    box.control({"enabled": True})
    image = box.folder / "sample.png"
    image.write_bytes(b"partial")
    (box.folder / "link.png").symlink_to(image)
    box.scan()
    image.write_bytes(base64.b64decode(library["image"]))
    box.scan()
    assert box.status["pending"] == 1
    box.scan()
    assert box.status["processed"] == 1 and image.exists()
    assert studio.dispatch("search", {})["total"] == 1
    restarted = Inbox(studio.ROOT, studio.BACKUP)
    restarted.scan()
    assert restarted.status == dict(processed=1, pending=0, failed=0)
    restarted.control({"enabled": False})
    assert not restarted.control({})["enabled"]


def test_purge_requires_current_confirmation(library):
    from app.api.organize import run

    def act(op, **kw):
        return run(studio.ROOT, studio.BACKUP, dict(op=op, **kw))

    key = studio.dispatch("add", library)["id"]
    path = studio.ROOT / "images" / (key + ".info")
    visible = dict(id=key, mtime=parser.get_item(key).mtime)
    with pytest.raises(ValueError):
        act("purge", items=[visible])
    act("trash", items=[visible])
    selection = [dict(id=key, mtime=parser.get_deleted_items()[key]["mtime"])]
    plan = act("purge", items=selection)
    assert plan["count"] == 1 and path.exists()
    with pytest.raises(ValueError):
        act("emptyBin", confirmation=plan["confirmation"])
    old = act("emptyBin")
    act("restore", items=selection)
    act("trash", items=[dict(id=key, mtime=parser.get_item(key).mtime)])
    with pytest.raises(ValueError):
        act("emptyBin", confirmation=old["confirmation"])
    assert path.exists()
    act("emptyBin", confirmation=act("emptyBin")["confirmation"])
    assert not path.exists() and not parser.get_deleted_items()
    assert key not in json.loads((studio.ROOT / "mtime.json").read_text())
    assert not parser.get_library_status(deep=True)["changed"]


def test_folder_description_edit(library):
    from app.api.organize import run

    key = run(studio.ROOT, studio.BACKUP, dict(op="create", title="初稿"))["id"]
    run(studio.ROOT, studio.BACKUP, dict(op="renameFolder", folder=key, title="终稿", description="已确认"))
    folder = json.loads((studio.ROOT / "metadata.json").read_text())["folders"][0]
    assert folder["name"] == "终稿" and folder["description"] == "已确认"


def test_purge_rolls_back_on_write_failure(library, monkeypatch):
    from app.api.organize import run

    key = studio.dispatch("add", library)["id"]
    root, backup = studio.ROOT, studio.BACKUP
    run(root, backup, dict(op="trash", items=[dict(id=key, mtime=parser.get_item(key).mtime)]))
    plan = run(root, backup, dict(op="emptyBin"))
    original = writer.atomic

    def fail_once(path, content):
        if path == root / "mtime.json":
            monkeypatch.setattr(writer, "atomic", original)
            raise OSError("interrupted")
        original(path, content)

    monkeypatch.setattr(writer, "atomic", fail_once)
    with pytest.raises(OSError):
        run(root, backup, dict(op="emptyBin", confirmation=plan["confirmation"]))
    assert key in parser.get_deleted_items()
    assert (root / "images" / (key + ".info") / "Test.png").read_bytes() == base64.b64decode(library["image"])


def test_organize_folder_move_replaces_source_and_skips_noop(library):
    from app.api.organize import run

    root, backup = studio.ROOT, studio.BACKUP
    f1 = writer.execute(root, backup, "folder", {"name": "SourceA"})["id"]
    f2 = writer.execute(root, backup, "folder", {"name": "DestB"})["id"]
    added = writer.execute(root, backup, "add", {"name": "MoveMe", "folders": [f1]}, base64.b64decode(library["image"]))
    item = parser.get_item(added["id"])

    # Move from SourceA -> DestB in one single atomic organize call
    res = run(root, backup, {"op": "folder", "items": [{"id": item.id, "mtime": item.mtime}], "folder": f2, "target": f1})
    assert res["count"] == 1
    moved = parser.get_item(item.id)
    assert moved.folders == [f2]

    # Moving again to same folder is a no-op (count == 0)
    noop = run(root, backup, {"op": "folder", "items": [{"id": moved.id, "mtime": moved.mtime}], "folder": f2, "target": f1})
    assert noop["count"] == 0


def test_delete_folder_removes_subtree_and_cleans_item_refs(library):
    import base64
    import io
    from PIL import Image
    from app.api.organize import run

    parent = run(studio.ROOT, studio.BACKUP, dict(op="create", title="Parent"))["id"]
    child = run(studio.ROOT, studio.BACKUP, dict(op="create", title="Child", target=parent))["id"]
    keep = run(studio.ROOT, studio.BACKUP, dict(op="create", title="Keep"))["id"]

    buf = io.BytesIO()
    Image.new("RGB", (32, 24), (120, 140, 160)).save(buf, format="PNG")
    img2 = base64.b64encode(buf.getvalue()).decode()

    active_id = studio.dispatch("add", dict(**library, folders=[child, keep], tags=[]))["id"]
    trashed_id = studio.dispatch("add", dict(image=img2, name="Trashed", folders=[parent], tags=[]))["id"]
    assert active_id != trashed_id
    trashed_item = parser.get_item(trashed_id)
    run(
        studio.ROOT,
        studio.BACKUP,
        dict(op="trash", items=[dict(id=trashed_id, mtime=trashed_item.mtime)]),
    )

    res = run(studio.ROOT, studio.BACKUP, dict(op="deleteFolder", folder=parent))
    assert res["deleted"] == parent
    assert res["removedFolders"] == 2
    assert res["updatedItems"] == 2

    # Tree only retains Keep; both Parent and Child are gone
    tree_ids = [n.id for n in parser.get_folder_tree()]
    assert parent not in tree_ids and child not in tree_ids and keep in tree_ids

    # Active item survives intact with only `keep` remaining
    active_after = parser.get_item(active_id)
    assert active_after is not None
    assert active_after.folders == [keep]

    # Trashed item had its deleted folder ref cleaned and can still be restored cleanly
    deleted_row = parser.get_deleted_items()[trashed_id]
    run(
        studio.ROOT,
        studio.BACKUP,
        dict(op="restore", items=[dict(id=trashed_id, mtime=deleted_row["mtime"])]),
    )
    restored = parser.get_item(trashed_id)
    assert restored is not None and restored.folders == []

