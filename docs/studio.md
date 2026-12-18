# Eagle Studio 1.1

保留 Viewer 原有界面和只读部署方式。Studio 是本分支提供的可选编辑扩展，仅用于 Eagle 4 单个原生库。未在官方桌面客户端验证兼容性。

## 部署

1. 完整备份原库并演练恢复，先在副本上验证。保持单进程单写入，关闭其他写入客户端，避免同步软件同时改写索引。不要把写接口直接暴露到公网。
2. 从本分支构建镜像。不要依赖上游同版本的只读镜像。默认 Compose 保持只读。启用编辑时，单独将一个已有库的根目录以可读写方式挂到 /vault，将该库专用的持久化日志目录挂到 /journal。容器用户需要相应权限。不要挂整个素材库父目录。
3. 设置 EAGLE_WRITE=1、EAGLE_VAULT_ROOT=/vault，留空 EAGLE_VAULTS_DIR 和 EAGLE_VAULT_ROOTS。设置 VIEWER_PASSWORD 和独立随机的 VIEWER_SECRET_KEY，通过运行环境提供，切勿写入仓库。MCP 还需要独立随机的 VIEWER_API_TOKEN。建议仅绑定回环地址，远程使用受控私网或 HTTPS。
4. 登录后选择「＋ 录入」。支持 JPG、PNG、GIF、WebP，单张最多 16 MiB、3200 万像素。可拖放、粘贴、批量选择或输入不重定向的公网 HTTPS 图片直链。多张素材逐项提交，失败不会撤销此前成功条目。相同文件不会重复录入。编辑页可更改标签、文件夹、来源、备注和星级。
5. 关闭编辑时移除 EAGLE_WRITE，恢复只读挂载并重启。切换不同库时必须同时更换日志目录。

## MCP

向 /api/eagle-mcp 发送 Streamable HTTP POST，并以 Authorization Bearer 传入专用令牌。该令牌同时具有 API 读取能力，限受信任的客户端使用。未注册删除工具。

| 工具 | 主要参数 |
| --- | --- |
| eagle_search | query 可选，返回命中总数、前 50 项和文件夹 |
| eagle_get | id |
| eagle_add | name，加 image（原图 Base64）或 url（HTTPS 直链） |
| eagle_edit | id，加 tags、folders、star、annotation、url 中要修改的字段，数组整体替换 |
| eagle_folder | name，新建子目录可带 parent，重命名带 id |

## 一致性和维护

每次写入前保存受影响的 JSON，串行更新并从磁盘回读变更项。在内存中重建文件夹、标签和智能目录索引，避免重新读取所有图片目录。进程中断时，下一次启动检查 pending 标记并尝试回滚。出现外部变化提示时先核对来源并重新加载图库。日志是恢复辅助，不能替代独立备份。请监控日志容量，保留未提交事务。

## 回归记录

对照 [regression-checklist.md](regression-checklist.md) 验证桌面录入、窄屏触控入口、重复图片、标签、星级、MCP 查询和重启回读。自动化测试仅使用合成夹具。恢复副本测试验证新增、重复上传、编辑、检索及深度索引比对。保留已有的智能目录、等高布局、检查器和双击预览行为。
