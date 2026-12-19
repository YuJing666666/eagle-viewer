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


def test_dual_entry_login_credentials_and_role_separation(monkeypatch):
    monkeypatch.setattr(main, "STUDIO_ENABLED", True)
    monkeypatch.setattr(main, "VIEWER_PASSWORD", "shared-pass")
    monkeypatch.setattr(main, "VIEWER_READ_PASSWORD", "read-only-pass")
    monkeypatch.setattr(main, "VIEWER_WRITE_KEY", "write-secret-key")
    monkeypatch.setattr(main, "VIEWER_API_TOKEN", "api-token-key")

    # Studio (full permission) entry accepts write key and API token, rejects read-only password
    assert main.verify_login_credential("studio", "write-secret-key") == "studio"
    assert main.verify_login_credential("studio", "api-token-key") == "studio"
    assert main.verify_login_credential("studio", "read-only-pass") is None
    assert main.verify_login_credential("studio", "shared-pass") is None

    # Viewer (read-only) entry accepts read-only password or viewer password, never escalates to studio
    assert main.verify_login_credential("viewer", "read-only-pass") == "viewer"
    assert main.verify_login_credential("viewer", "shared-pass") == "viewer"
    assert main.verify_login_credential("viewer", "write-secret-key") is None

    # When VIEWER_WRITE_KEY is unset, studio entry accepts API token or VIEWER_PASSWORD
    monkeypatch.setattr(main, "VIEWER_WRITE_KEY", "")
    assert main.verify_login_credential("studio", "api-token-key") == "studio"
    assert main.verify_login_credential("studio", "shared-pass") == "studio"
    assert main.verify_login_credential("studio", "read-only-pass") is None


def test_dual_entry_login_flow_and_session_permissions(monkeypatch):
    from starlette.middleware.sessions import SessionMiddleware

    monkeypatch.setattr(main, "STUDIO_ENABLED", True)
    monkeypatch.setattr(main, "VIEWER_PASSWORD", "main-pass")
    monkeypatch.setattr(main, "VIEWER_READ_PASSWORD", "view-pass")
    monkeypatch.setattr(main, "VIEWER_API_TOKEN", "studio-key")
    monkeypatch.setattr(main, "VIEWER_WRITE_KEY", "")

    wrapped = SessionMiddleware(AuthMiddleware(main.app), secret_key="test-session-secret")
    client = TestClient(wrapped, follow_redirects=False)

    # Login page renders both UI entries
    page = client.get("/login")
    assert page.status_code == 200
    assert 'id="tabStudio"' in page.text
    assert 'id="tabViewer"' in page.text

    # Login via viewer entry -> read-only session (no "studio" in /api/info)
    res = client.post("/login", data={"mode": "viewer", "password": "view-pass"})
    assert res.status_code == 302 and res.headers["location"] == "/"
    info = client.get("/api/info").json()
    assert "studio" not in info["features"]
    assert info["permission"] == "readonly"

    # Logout clears session
    out = client.get("/logout")
    assert out.status_code == 302 and out.headers["location"] == "/login"
    assert client.get("/api/info").status_code == 401

    # Login via studio key entry -> full studio permission
    res2 = client.post("/login", data={"mode": "studio", "password": "studio-key"})
    assert res2.status_code == 302 and res2.headers["location"] == "/"
    info2 = client.get("/api/info").json()
    assert "studio" in info2["features"]
    assert info2["permission"] == "full"


def test_studio_origin_validation_behind_reverse_proxy():
    from starlette.requests import Request as StarletteRequest
    from app.api.studio import _valid_origin

    def make_req(scheme: str, headers: dict[str, str]):
        scope = {
            "type": "http",
            "method": "POST",
            "scheme": scheme,
            "path": "/api/studio/edit",
            "headers": [(k.lower().encode(), v.encode()) for k, v in headers.items()],
        }
        return StarletteRequest(scope)

    # Direct HTTP on LAN/Tailscale
    assert _valid_origin(make_req("http", {"host": "100.121.169.48:18126", "origin": "http://100.121.169.48:18126"}))
    # Cloudflare HTTPS tunnel forwarding over local HTTP
    assert _valid_origin(
        make_req(
            "http",
            {
                "host": "z-eagle.ashink.top",
                "origin": "https://z-eagle.ashink.top",
                "x-forwarded-proto": "https",
            },
        )
    )
    # Cross-origin attack blocked
    assert not _valid_origin(
        make_req(
            "http",
            {
                "host": "z-eagle.ashink.top",
                "origin": "https://evil.example",
                "x-forwarded-proto": "https",
            },
        )
    )
