import os

VAULT_ROOT = os.environ.get("EAGLE_VAULT_ROOT", "/vault")
# Optional parent directory containing multiple Eagle libraries (each with metadata.json)
VAULTS_DIR = os.environ.get("EAGLE_VAULTS_DIR", "").strip()
# Optional comma-separated list of explicit Eagle library paths
VAULT_ROOTS = os.environ.get("EAGLE_VAULT_ROOTS", "").strip()
# Optional display name override for the default VAULT_ROOT (useful when mounted as /vault)
LIBRARY_NAME = os.environ.get("EAGLE_LIBRARY_NAME", "").strip()
# Optional semicolon-separated list of extra Eagle library paths.
# Each entry:  <absolute-path>  or  <absolute-path>:<DisplayName>
#              optionally followed by :rw to allow Studio writes (default: read-only).
# Example:  /ref-vault:参考库:rw
# Extra libraries appear in the UI switcher.  Without :rw they are read-only.
# MCP is always pinned to the primary library regardless of this setting.
EAGLE_EXTRA_LIBRARIES = os.environ.get("EAGLE_EXTRA_LIBRARIES", "").strip()
HOST = os.environ.get("HOST", "0.0.0.0")
PORT = int(os.environ.get("PORT", "8000"))

# 访问密码：设置后打开页面需先登录；不设置则无需认证
VIEWER_PASSWORD = os.environ.get("VIEWER_PASSWORD", "").strip()
# 可选：独立的只读查看密码（未设置时查看入口复用 VIEWER_PASSWORD）
VIEWER_READ_PASSWORD = os.environ.get("VIEWER_READ_PASSWORD", "").strip()
# 免密只读查看：设为 1 时允许登录页免密进入只读浏览模式（编辑仍需密码）
VIEWER_GUEST_READ = os.environ.get("VIEWER_GUEST_READ", "").strip().lower() in ("1", "true", "yes", "on")
# 可选：独立的完整权限写入密钥（未设置时密钥登录接受 VIEWER_API_TOKEN 或 VIEWER_PASSWORD）
VIEWER_WRITE_KEY = os.environ.get("VIEWER_WRITE_KEY", "").strip()
# Automation tools and API clients can use this optional token instead of a browser session.
VIEWER_API_TOKEN = os.environ.get("VIEWER_API_TOKEN", "").strip()
# Session signing key. Never reuse the access password as the signing key.
VIEWER_SECRET_KEY = os.environ.get("VIEWER_SECRET_KEY", "").strip()
