import logging
import re
import threading
import os
import json
import hmac
from contextlib import asynccontextmanager
from pathlib import Path
from urllib.parse import parse_qs

from fastapi import FastAPI, HTTPException, Request, Form
from pydantic import BaseModel
from app.api import review
from fastapi.responses import FileResponse, Response, RedirectResponse, HTMLResponse
from fastapi.staticfiles import StaticFiles
from starlette.middleware.sessions import SessionMiddleware
from starlette.types import ASGIApp

from app.config import (
    VIEWER_API_TOKEN,
    VIEWER_PASSWORD,
    VIEWER_READ_PASSWORD,
    VIEWER_SECRET_KEY,
    VIEWER_WRITE_KEY,
)
from app.api.folders import router as folders_router
from app.api.items import router as items_router, verify_drag_token
from app.vault import (
    APP_VERSION,
    discover_libraries,
    get_active_library,
    get_cache_stats,
    get_library_status,
    load_vault,
    switch_library,
)

STUDIO_ENABLED = False
if os.getenv("EAGLE_WRITE") == "1":
    from app.api import studio
    STUDIO_ENABLED = studio.ENABLED

if VIEWER_PASSWORD and not VIEWER_SECRET_KEY:
    raise RuntimeError("VIEWER_SECRET_KEY must be set when VIEWER_PASSWORD is enabled")

# uvicorn 默认不配置 root logger（app.* 的 effective level 为 WARNING），
# 导致 parser 等模块的 INFO 日志在默认部署下不可见。这里显式给 root
# 配置 INFO + StreamHandler；uvicorn 自身的 loggers 经 dictConfig 后
# propagate=False，不会因此重复输出。
logging.basicConfig(level=logging.INFO)

logger = logging.getLogger(__name__)


def has_valid_api_token(headers: list[tuple[bytes, bytes]], token: str) -> bool:
    """Constant-time validation for an optional API-client Bearer token."""
    if not token:
        return False
    authorization = dict(headers).get(b"authorization", b"").decode("latin-1")
    return authorization.startswith("Bearer ") and hmac.compare_digest(authorization[7:], token)


def has_studio_session(request: Request | None = None) -> bool:
    """Return True when Studio writes are enabled and allowed for this request/session."""
    if not STUDIO_ENABLED:
        return False
    if request is None:
        return True
    if has_valid_api_token(request.scope.get("headers") or [], VIEWER_API_TOKEN):
        return True
    if not VIEWER_PASSWORD:
        return True
    session = request.scope.get("session") or {}
    return bool(session.get("logged_in")) and session.get("role", "studio") == "studio"


def verify_login_credential(mode: str, credential: str) -> str | None:
    """Validate login credential for dual-entry login ('studio' full key vs 'viewer' read-only)."""
    if not credential:
        return None
    normalized = "viewer" if mode == "viewer" or not STUDIO_ENABLED else "studio"
    if normalized == "studio":
        if VIEWER_WRITE_KEY:
            accepted = [s for s in (VIEWER_WRITE_KEY, VIEWER_API_TOKEN) if s]
        else:
            accepted = [s for s in (VIEWER_API_TOKEN, VIEWER_PASSWORD) if s]
        if any(hmac.compare_digest(credential, secret) for secret in accepted):
            return "studio"
        return None
    accepted_viewer = [s for s in (VIEWER_READ_PASSWORD, VIEWER_PASSWORD) if s]
    if any(hmac.compare_digest(credential, secret) for secret in accepted_viewer):
        return "viewer"
    return None


PUBLIC_LOGIN_ASSETS = frozenset({
    "/static/eagle-app-icon.png",
    "/static/favicon.png",
    "/static/apple-touch-icon.png",
    "/static/icon-192.png",
    "/static/icon-512.png",
    "/static/icon.svg",
    "/manifest.json",
})


_DRAG_FILE_PATH_RE = re.compile(r"^/api/items/([a-zA-Z0-9_-]+)/file(?:/[^/]+)?$")


def _has_valid_drag_token(scope: dict) -> bool:
    if scope.get("method") not in ("GET", "HEAD"):
        return False
    m = _DRAG_FILE_PATH_RE.match(scope.get("path", ""))
    if not m:
        return False
    qs = parse_qs((scope.get("query_string") or b"").decode("latin-1"), keep_blank_values=False)
    token = (qs.get("drag") or [""])[0]
    return verify_drag_token(m.group(1), token, VIEWER_SECRET_KEY)


class AuthMiddleware:
    """未设置密码时放行；设置了密码则校验 session，未登录时 API 返回 401、页面重定向到 /login。"""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: dict, receive, send):
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        if _alias and scope.get("method") == "GET" and scope["path"] in ("/", "/index.html", "/mobile.html", "/login"):
            host = dict(scope.get("headers", [])).get(b"host", b"").decode("latin1")
            if host == _alias["from"]:
                await RedirectResponse(_alias["to"], status_code=307)(scope, receive, send)
                return
        path = scope.get("path", "")
        if path == "/health":
            await self.app(scope, receive, send)
            return
        if path.startswith("/api/") and has_valid_api_token(scope.get("headers") or [], VIEWER_API_TOKEN):
            await self.app(scope, receive, send)
            return
        if not VIEWER_PASSWORD:
            if path.startswith("/api/") and VIEWER_API_TOKEN:
                from starlette.responses import Response
                response = Response(status_code=401, content="Unauthorized")
                await response(scope, receive, send)
                return
            await self.app(scope, receive, send)
            return
        if path in ("/login", "/logout") or path in PUBLIC_LOGIN_ASSETS:
            await self.app(scope, receive, send)
            return
        # Session 由 SessionMiddleware 填充，需在 Auth 之前执行
        session = scope.get("session") or {}
        if session.get("logged_in"):
            await self.app(scope, receive, send)
            return
        if _has_valid_drag_token(scope):
            await self.app(scope, receive, send)
            return
        if path.startswith("/api/"):
            from starlette.responses import Response
            response = Response(status_code=401, content="Unauthorized")
            await response(scope, receive, send)
            return
        response = RedirectResponse(url="/login", status_code=302)
        await response(scope, receive, send)
        return


# Optional local alias for installations retaining a legacy LAN bookmark.
_alias_file = Path(__file__).with_name("studio-entry.json")
_alias = json.loads(_alias_file.read_bytes()) if _alias_file.is_file() else {}


class SecurityHeadersMiddleware:
    """Apply conservative browser security headers to every HTTP response."""

    headers = (
        (b"x-content-type-options", b"nosniff"),
        (b"x-frame-options", b"DENY"),
        (b"referrer-policy", b"no-referrer"),
        (b"permissions-policy", b"camera=(), microphone=(), geolocation=()"),
        (b"cross-origin-resource-policy", b"same-origin"),
    )

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: dict, receive, send):
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        async def send_with_security_headers(message: dict) -> None:
            if message["type"] == "http.response.start":
                response_headers = list(message.get("headers") or [])
                existing = {name.lower() for name, _value in response_headers}
                response_headers.extend((name, value) for name, value in self.headers if name not in existing)
                message["headers"] = response_headers
            await send(message)

        await self.app(scope, receive, send_with_security_headers)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    if STUDIO_ENABLED:
        with studio.writer.locked(studio.ROOT, studio.BACKUP):
            pass
    try:
        load_vault()
        if STUDIO_ENABLED and os.getenv("EAGLE_VISUAL_PRELOAD", "1") == "1":
            studio.visual.run(studio.ROOT, studio.BACKUP, {"op": "start"})
            if (studio.BACKUP / "semantic" / "clip.sock").is_socket():
                studio.semantic.run(studio.ROOT, studio.BACKUP, {"op": "start"})
    except Exception:
        logger.exception("Failed to preload Eagle vault on startup")
    if STUDIO_ENABLED:
        studio.inbox.stop.clear()
        worker = threading.Thread(target=studio.inbox.run, daemon=True, name="studio-inbox")
        worker.start()
    try:
        yield
    finally:
        if STUDIO_ENABLED:
            studio.inbox.stop.set()
            worker.join(timeout=5)


app = FastAPI(title="Eagle Vault Viewer", description="Read-only viewer for Eagle library on NAS", lifespan=lifespan)

# 先加 Session，后加 Auth：请求时先执行 Session（解码 cookie 写入 scope），再执行 Auth（校验）
if VIEWER_PASSWORD or VIEWER_API_TOKEN:
    app.add_middleware(AuthMiddleware)
if VIEWER_PASSWORD:
    app.add_middleware(
        SessionMiddleware,
        session_cookie="eagle_studio" if STUDIO_ENABLED else "session",
        secret_key=VIEWER_SECRET_KEY or "eagle-viewer-session",
    )
app.add_middleware(SecurityHeadersMiddleware)

app.include_router(folders_router)
app.include_router(items_router)
if STUDIO_ENABLED:
    app.include_router(studio.router)


@app.get("/health")
def health():
    return {"ok": True}


@app.post("/api/materials")
def materials(payload: review.Page):
    return review.page(payload.model_dump(), studio.BACKUP if STUDIO_ENABLED else None)


@app.get("/api/info")
def api_info(request: Request = None):
    studio_allowed = has_studio_session(request)
    return {
        "name": "Eagle Vault Viewer",
        "version": APP_VERSION,
        "apiVersion": 1,
        "features": ["browse", "search", "preview", "download", "bearerAuth", "protectedFolders", "materials"]
        + (["studio"] if studio_allowed else []),
        "auth": {"session": bool(VIEWER_PASSWORD), "bearer": bool(VIEWER_API_TOKEN)},
        "permission": "full" if studio_allowed else "readonly",
    }

class LibrarySwitchRequest(BaseModel):
    id: str


@app.get("/api/libraries")
def api_libraries():
    return {
        "libraries": discover_libraries(),
        "active": get_active_library(),
    }


@app.post("/api/libraries/switch")
def api_switch_library(payload: LibrarySwitchRequest):
    try:
        return switch_library(payload.id)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.post("/api/library/reload")
def reload_library():
    load_vault()
    return {"ok": True, "stats": get_cache_stats(), "status": get_library_status(deep=False)}


@app.get("/api/library/status")
def library_status(deep: bool = False):
    return get_library_status(deep=deep)

# Serve frontend at / (API routes under /api take precedence)
web_dir = Path(__file__).parent / "web"
_index_path = web_dir / "index.html"
_login_path = web_dir / "login.html"
_manifest_path = web_dir / "manifest.json"
_sw_path = web_dir / "sw.js"
_mobile_path = web_dir / "mobile.html"

app.mount("/static", StaticFiles(directory=web_dir, html=False), name="static")


@app.get("/login", response_class=HTMLResponse)
def login_page(request: Request, error: str = "", mode: str = "studio"):
    """登录页（双入口：密钥登录全部权限 / 只读查看入口）。"""
    if not VIEWER_PASSWORD:
        return RedirectResponse(url="/", status_code=302)
    if request.session.get("logged_in"):
        return RedirectResponse(url="/", status_code=302)
    if not _login_path.exists():
        return HTMLResponse("<h1>Login</h1><p>login.html not found</p>", status_code=500)
    active_mode = "viewer" if (mode == "viewer" or not STUDIO_ENABLED) else "studio"
    html = _login_path.read_text(encoding="utf-8")
    error_text = "密钥错误，请重试" if active_mode == "studio" else "查看密码错误，请重试"
    error_html = f'<p class="error">{error_text}</p>' if error else ""
    html = html.replace("__ERROR_HTML__", error_html)
    html = html.replace("__ACTIVE_MODE__", active_mode)
    html = html.replace("__STUDIO_ENABLED__", "1" if STUDIO_ENABLED else "0")
    return HTMLResponse(html)


@app.post("/login")
def login_submit(request: Request, password: str = Form(default=""), mode: str = Form(default="studio")):
    """校验密钥或查看密码并写入对应权限角色 session，成功后跳转首页。"""
    if not VIEWER_PASSWORD:
        return RedirectResponse(url="/", status_code=302)
    normalized_mode = "viewer" if (mode == "viewer" or not STUDIO_ENABLED) else "studio"
    role = verify_login_credential(normalized_mode, password)
    if role:
        request.session["logged_in"] = True
        request.session["role"] = role
        return RedirectResponse(url="/", status_code=302)
    return RedirectResponse(url=f"/login?error=1&mode={normalized_mode}", status_code=302)


@app.get("/logout")
@app.post("/logout")
def logout(request: Request):
    """清除当前登录会话并回到登录页。"""
    if "session" in request.scope:
        request.session.clear()
    return RedirectResponse(url="/login", status_code=302)


@app.get("/")
def index():
    if _index_path.exists():
        return FileResponse(_index_path)
    return {"message": "Eagle Vault Viewer API", "docs": "/docs"}


@app.get("/index.html")
def index_html():
    if _index_path.exists():
        return FileResponse(_index_path)
    return {"message": "Eagle Vault Viewer API", "docs": "/docs"}


@app.get("/manifest.json")
def manifest():
    if _manifest_path.exists():
        return FileResponse(_manifest_path, media_type="application/json")
    return {"name": "Eagle Vault Viewer", "start_url": "/", "display": "standalone"}


@app.get("/sw.js")
def sw():
    if _sw_path.exists():
        return FileResponse(_sw_path, media_type="application/javascript")
    return Response(content="", media_type="application/javascript")


@app.get("/mobile.html")
def mobile_page():
    if _mobile_path.exists():
        return FileResponse(_mobile_path, media_type="text/html")
    return RedirectResponse(url="/", status_code=302)
