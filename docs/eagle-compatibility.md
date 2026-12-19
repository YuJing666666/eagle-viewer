# Eagle Studio 2.8 功能对照与迭代计划

以 [Eagle 桌面端帮助中心](https://cn.eagle.cool/support/desktop) 为参照，逐项核对本分支代码和浏览器能力。以下“可做”是开发判断，不代表已经上线。目标是保留 Eagle 4 原生素材，界面保留已有网页交互。

## 当前能用

| 方向 | 已覆盖 | 边界 |
| --- | --- | --- |
| [图片缩放](https://cn.eagle.cool/support/article/why-cant-i-zoom-images-using-the-mouse-wheel) | 指针位置缩放、拖动、1:1、适应、2–4 图同步和独立对比 | 对比为桌面画廊功能，未实现像素差异分析 |
| [文件夹管理](https://cn.eagle.cool/support/article/how-to-create-folders-and-import-content-in-eagle-by-drag-and-drop) | 桌面新建、改名、层级移动、同级排序，属性栏编辑名称、评分、标签、备注 | 仅嵌套树，未实现直接拖入系统文件夹创建目录或删除文件夹 |
| [批量重命名](https://cn.eagle.cool/support/article/batch-rename) | 多选、模板、起始序号、变更预览、原件与缩略图同步改名 | 不覆盖文件，不支持正则或文件夹批量改名 |
| [标签管理](https://cn.eagle.cool/support/article/organizing-tags) | 批量增删、置顶、搜索 | 置顶仅在本机保存 |
| 回收站、最近使用及颜色 | 可恢复删除、本机预览历史、色板近似检索 | 不清空回收站，不后台补算历史色板 |
| [快速操作](https://cn.eagle.cool/blog/post/11-productive-tips-to-make-the-best-use-of-eagle) | T 标签、F 分类、J 快速跳转、框选、多选拖放、剪贴板图片导入、右键搜索 | 仅网页内快捷键，移动修改文件夹归属，保留其他归属。文档检索不做拼音索引 |
| [素材整理](https://cn.eagle.cool/support/desktop/organize) | 浏览树状文件夹、按标签找素材、检索名称和备注、网格与列表、详情检查器 | Studio 编辑固定一个库，公开浏览模式仍按只读权限运行 |
| 收藏与编辑 | 本地多张图片、粘贴、拖放、单条 HTTPS 图片、标签、备注、来源、归类和[星级](https://cn.eagle.cool/support/article/star-ratings) | 写入支持 JPEG、PNG、WebP、GIF。不同于桌面端的全格式支持 |
| [智能文件夹](https://cn.eagle.cool/support/article/smart-folders) | 可视化组合筛选、创建和修改支持的 Eagle 4 规则 | 未支持的条件只读，尚未用官方客户端回读验证 |
| [批量标签](https://cn.eagle.cool/support/article/how-to-batch-edit-and-apply-tags-in-eagle) | 同批建议、逐条修订、审核后追加去重、保留人工标签 | 不会整批删除已有标签。审核队列为 Studio 扩展，存放在独立日志目录 |
| [CSV 导出](https://cn.eagle.cool/support/article/export-csv) | 表格导出所选或本页，包含标签、文件夹、建议、备注、来源和状态 | 每页 40 条，每批最多 100 条，未提供全库一次性导出 |
| 定位与筛选 | 未分类、无标签、未评分、按文件夹、名称、格式、备注、网址和建议查找，修改时间、评分、大小排序 | 未分类指没有文件夹，选择文件夹仅匹配直接归属。综合查询以表格为准 |
| 视觉与自动化 | 用户选择模型，逐张生成待审标签、可停止后续请求，另有 MCP 接口 | 本地后台生成特征，模型仅分析手动指定的参考图 |

## 可以继续在网页或 NAS 端实现

| 顺序 | 能力 | 实施条件与验收 |
| --- | --- | --- |
| P1 | [随机模式](https://cn.eagle.cool/support/article/random-mode)、快速访问、保存筛选器 | 已支持固定顺序随机翻页、桌面位置固定和本机筛选器。未做多端同步 |
| P1 | 组合筛选 | 已支持颜色、宽高比、日期选择器和按需提取色板。颜色与比例仅存本机 |
| P1 | 标签组、别名、合并、批量评星 | 分组和别名仅限本机。合并和评分写入原生库，预览并支持一次有条件撤销 |
| P1 | 跨库复制 | 支持 Studio 之间以图片中转包复制，尚无直接连接第二库或原生 Eaglepack 互通 |
| P2 | 动作模板、参考板、黑白预览、旋转、裁切、翻转 | 先支持无损预览，写回用副本。规则用官方样本做回归 |
| P2 | 图片去重、视觉搜图、相似推荐 | 已支持本地中文图文向量、参考图混合检索、相似图分组、Magpie 标签辅助排序。[官方以图搜图](https://cn.eagle.cool/support/article/reverse-image-search)中的外部引擎能力需单独接入 |
| P2 | [监控文件夹](https://cn.eagle.cool/support/article/the-auto-import)、多链接、转格式、指定尺寸导出 | NAS 监听授权目录，等待文件落盘，幂等导入。eaglepack 互通需实际格式样本 |
| P2 | 网页截图、整页网页收藏、浏览器一键采集 | 可自建扩展或授权浏览器，处理页面登录态、反盗链及内容使用许可 |

## 不能仅靠 NAS 网页完整复刻

| 桌面能力 | 限制与可选替代 |
| --- | --- |
| 全局快捷键、后台监控电脑剪贴板、跨应用拖放到悬浮窗、系统托盘 | 网页只能在获得权限的交互范围内操作。常驻能力需要本地客户端或扩展 |
| 直接访问任意本地路径、启动指定软件、系统字体安装与启停 | 浏览器沙箱限制。可下载原件、使用文件选择器或另接本地代理 |
| 在所有移动 App 的分享菜单接收原图和来源 | 取决于系统和来源 App，需 PWA 分享目标、快捷指令或原生分享扩展 |
| 直接运行官方插件、完整替代官方桌面 API、官方资源社区和账号授权 | 依赖官方运行时及服务。当前 MCP 是独立接口，不能推断兼容 [官方 API](https://api.eagle.cool/) 或 [浏览器扩展](https://cn.eagle.cool/extensions) |
| 未来库格式和完全一致的同步冲突处理 | 仍需官方规范、版本样本和桌面互读验证。保持单写入者和独立备份 |
