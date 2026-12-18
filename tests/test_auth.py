import tomllib
from pathlib import Path

from fastapi.responses import PlainTextResponse
from starlette.testclient import TestClient

import app.main as main
from app.main import AuthMiddleware, has_valid_api_token


def test_valid_bearer_token_is_accepted():
    assert has_valid_api_token([(b"authorization", b"Bearer native-token")], "native-token")


def test_invalid_or_missing_bearer_token_is_rejected():
    assert not has_valid_api_token([], "native-token")
    assert not has_valid_api_token([(b"authorization", b"Bearer wrong")], "native-token")
    assert not has_valid_api_token([(b"authorization", b"Basic native-token")], "native-token")


def test_token_only_middleware_protects_api_and_exposes_health(monkeypatch):
    async def endpoint(scope, receive, send):
        await PlainTextResponse("ok")(scope, receive, send)

    monkeypatch.setattr(main, "VIEWER_PASSWORD", "")
    monkeypatch.setattr(main, "VIEWER_API_TOKEN", "native-token")
    client = TestClient(AuthMiddleware(endpoint))

    assert client.get("/api/info").status_code == 401
    assert client.get("/api/info", headers={"Authorization": "Bearer native-token"}).status_code == 200
    assert client.get("/health").status_code == 200


def test_api_info_declares_native_capabilities(monkeypatch):
    monkeypatch.setattr(main, "VIEWER_PASSWORD", "web-password")
    monkeypatch.setattr(main, "VIEWER_API_TOKEN", "native-token")

    info = main.api_info()
    expected_version = tomllib.loads(
        (Path(__file__).resolve().parents[1] / "pyproject.toml").read_text(encoding="utf-8")
    )["project"]["version"]
    assert info["version"] == expected_version
    assert info["apiVersion"] == 1
    assert info["auth"] == {"session": True, "bearer": True}
    assert "favorites" not in info["features"]
    assert "recentViewed" not in info["features"]
    assert set(info["features"]) == {
        "browse",
        "search",
        "preview",
        "download",
        "bearerAuth",
        "protectedFolders",
        "materials",
    }
    assert "sharedState" not in info["features"]


def test_security_headers_are_applied_to_health_and_static_pages():
    client = TestClient(main.app)

    for path in ("/health", "/"):
        response = client.get(path)
        assert response.headers["x-content-type-options"] == "nosniff"
        assert response.headers["x-frame-options"] == "DENY"
        assert response.headers["referrer-policy"] == "no-referrer"
        assert response.headers["permissions-policy"] == "camera=(), microphone=(), geolocation=()"
        assert response.headers["cross-origin-resource-policy"] == "same-origin"


def test_login_brand_assets_are_public_when_password_enabled(monkeypatch):
    monkeypatch.setattr(main, "VIEWER_PASSWORD", "secret")
    client = TestClient(AuthMiddleware(main.app))

    for asset in ("/static/eagle-app-icon.png", "/static/favicon.png", "/manifest.json"):
        res = client.get(asset, follow_redirects=False)
        assert res.status_code == 200, f"{asset} returned {res.status_code}"

    protected = client.get("/static/core.js", follow_redirects=False)
    assert protected.status_code == 302
    assert protected.headers["location"] == "/login"


def test_alias_redirects_only_the_legacy_host(monkeypatch):
    monkeypatch.setattr(main, "_alias", {"from": "legacy.test:8000", "to": "https://studio.test/"})
    monkeypatch.setattr(main, "VIEWER_PASSWORD", "test")
    client = TestClient(AuthMiddleware(main.app), follow_redirects=False)
    assert client.get("http://legacy.test:8000/").headers["location"] == "https://studio.test/"
    assert client.get("https://public.test/").headers["location"] == "/login"
    assert client.get("http://legacy.test:8000/health").status_code == 200
    assert client.post("http://legacy.test:8000/api/studio/review", json={}).status_code == 401


def test_readonly_routes_have_no_studio_writes():
    if not main.STUDIO_ENABLED:
        routes = {route.path for route in main.app.routes}
        assert "/api/materials" in routes
        assert "/api/studio/{action}" not in routes
        assert "/api/eagle-mcp" not in routes
