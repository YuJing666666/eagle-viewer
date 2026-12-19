# Eagle Vault Viewer — Manual Regression Checklist

## Environment

- Use `tests/fixtures/sample.library` or a test vault with no private data.
- Desktop: verify at least Chrome; mobile: verify at least 390×844 viewport.
- Walk the main paths once per theme (light and dark).
- No unhandled browser console errors during testing.

## Login & Homepage

- With no password configured, the app loads directly; with password, login and error display work correctly.
- Homepage shows All Items; folder tree, tags, total asset count, and vault status are correct.
- Light / dark themes cover toolbar, sidebar, canvas, Inspector, overlays, and mobile sheet consistently; body text and buttons have sufficient contrast.
- Desktop body/filename text ≥ 12px, mobile search input ≥ 16px, primary touch buttons ≥ 40px height.
- Password-protected folders and their descendants are excluded from indexing, search, thumbnails, and file endpoints.

## Streamlined Navigation

- Desktop sidebar shows only: All Items, Recent Additions, Folders, and Tags.
- Desktop sidebar does **not** show: pending review, done, workspaces, smart views, Eagle smart folders, or tool sections.
- Top bar does **not** show: advanced filters, saved views, statistics, duplicates, command palette, or list export.
- Cards, list, Inspector, context menu, and fullscreen preview do **not** show: ratings, pending/done markers, workspaces, Viewer notes, review markers, or similar assets.
- Legacy `smart`, `eagle-smart`, `duplicates`, `colors`, `random` and non-folder collection URLs fall back safely to All Items.
- Reload library, canvas layout, theme, sidebar toggle, and Inspector toggle still work.

## Search & Navigation

- Search supports name, tag, and note matching.
- All Items, Recent Additions, Folders, Tags, and Search views switch correctly.
- Folder tree can expand, collapse, drag to resize, and hide; counts include child folders.
- Sorting works by: modified, created, name, size, format.
- Type filter works by: Image, Video, Document, Audio, Other.
- Current folder, tag, search, sort, type, and open asset are recoverable from the URL hash.
- Opening a folder or tag updates the breadcrumb, sidebar highlight, and asset results.

## Gallery & Canvas

- Waterfall and list views switch without overlap or horizontal overflow.
- Thumbnail density and fill/fit display settings take effect immediately.
- Desktop hover shows preview and detail actions only.
- Single-click opens floating preview; the Details action opens Inspector without changing the preview default.
- Images, video, audio, PDF, and plain text preview inline; other formats show a download prompt.
- Failed thumbnails show a placeholder or fallback without breaking the grid.

## Inspector & Preview

- Inspector shows: preview, format, dimensions, file size, folder path, tags, source URL, Eagle notes, and asset ID.
- Inspector supports previous / next navigation; closing returns to and highlights the current asset.
- On desktop, clicking empty space in the main gallery closes the Inspector without affecting cards or toolbar controls.
- Preview, copy link, and download are accessible from the Inspector.
- Fullscreen preview supports previous / next navigation for previewable assets in the current view.
- Image zoom-to-fit, fit-to-window, and zoom-in work correctly; video/audio native player controls work.
- Offline downloads clearly indicate that a Vault connection is required.

## Multi-Select & Output

- Selection and deselection work correctly without accidentally opening details.
- Batch bar shows count, total size, type breakdown, and thumbnail previews.
- Batch bar does **not** show: pending review, done markers, workspaces, or queue management.
- Multi-select copy links work; no batch download, Markdown/HTML reference, CSV/JSON export, or image comparison surface.

## Mobile

- Bottom navigation shows only: Library, Folders, and Search tabs; active state is accurate.
- Search sheet on empty input shows only Recent 7 Days as browsing entry points.
- More sheet shows only: connection status, sidebar toggle, canvas settings, refresh, theme, and other basic settings.
- Search and More sheets do **not** show: organization queues, workspaces, smart views, Eagle smart folders, advanced filters, duplicates, color spectrum, random walk, statistics, or command palette.
- Long-press action sheet groups into: Open, Actions, and Output — only shows select, copy link, download, and contextual navigation.
- Mobile Inspector and fullscreen preview do **not** show: pending/done markers, workspaces, Viewer notes, or review markers.
- Sheets close on swipe-down; Inspector supports half-screen / full-screen toggle, left/right swipe, and safe-area insets.
- No horizontal overflow; bottom actions are not obscured by the Home Indicator.
- Safari and home-screen standalone mode fill the viewport with dynamic viewport sizing; the top search and navigation have sufficient touch height; the three-tab bottom bar leaves no excess whitespace after Home Indicator avoidance.
- In home-screen standalone mode the full-screen preview overlay covers the viewport edge to edge, and its top close/share buttons show their icons in both themes.
- After a shell update, relaunching the home-screen PWA shows the bottom tab bar fully visible on launch with no scrolling needed (viewport-unit shell height, not `screen.height`); no background-colored band is visible below the tab bar, and the preview Download / Save-to-Album buttons stay fully visible above the Home Indicator.
- Paginated directory and search results (>120 items) hydrate thumbnails correctly on scroll, never showing a blank canvas (verify `setupInfinite` does not kill the lazy-hydration observer `__hio`).

## PWA & Cache

- Manifest quick links only include: All Items and Search Vault.
- Service Worker upgrade fetches the latest static assets without blocking current sheets.
- Only the static shell is cached; no offline data management or snapshot UI is shown.
- Service Worker cache does **not** include any `/api` requests. Mobile IndexedDB may retain only bounded Eagle thumbnails; originals are never stored there and the status screen can clear the thumbnail cache.
- When the remote Vault reconnects, the current view refreshes gracefully.

## Refresh & Cache

- Manual library reload completes without errors; the current view recovers to a reasonable state.
- When a remote Vault update is detected, a prompt appears; after confirmation, the tree, tags, and current results refresh.
- Switching between background and foreground does not break preview, Inspector, or multi-select state.
- After a static asset version upgrade, the browser does not serve stale UI for an extended period.

## Minimum Pass Criteria

- No white screen, no main-path console errors.
- All Items, Recent, Folders, Tags, Search, detail, multi-select, download, and preview each work at least once.
- Desktop and mobile surfaces show no traces of removed features (organization queues, smart views, smart folders, tools).
- No obvious layout breakage, low-contrast text, or interaction regressions.

## Studio 2.2 画廊回归

写入操作只在独立测试库执行。准备三个普通文件夹、至少三张同时属于第一个和第三个文件夹的图片。

- [ ] 桌面工具栏与侧栏没有录入或审核入口。Ctrl / ⌘ + 逗号打开常用设置。窄屏「更多」与独立移动版「设置」可访问管理面板。
- [ ] 单击再 Ctrl / ⌘ 点选、Shift 连选、从空白处框选。右键可搜索操作。T 输入两个标签并回车，旧标签仍在。退出后立即打开设置。
- [ ] 从第一个文件夹拖到第二个，第三个归属不变。按住 Ctrl / ⌘ 重试应保留源归属。F 和 Shift + D 只追加。
- [ ] 将图片文件拖到文件夹、在画廊粘贴截图、再次粘贴查重。在文本输入框粘贴不会触发导入。
- [ ] J 输入拼音首字母，Tab 切换分类，方向键和回车选择，Esc 一次关闭。公开只读入口允许检索，不能写入。

## Studio 2.3

- [ ] 合成库中多选两项，F2 预览序号改名，检查原件、缩略图、元数据及原有标签。模拟中断应回滚文件名。
- [ ] Delete 可取消，确认后素材离开画廊，刷新后在回收站中恢复，深度索引一致。仅在隔离库执行。
- [ ] 色板筛选、预览、最近使用、标签置顶与取消置顶。公开浏览配置无整理写接口。
- [ ] 手机普通首页进入触屏版，长按及选择按钮均可多选，滚动不触发误选。批量打标、分类、加载更多、切回桌面版。正式库仅验证打开面板、取消和读取。

## 桌面快捷面板与预览

- [ ] J 查看目录层级、父目录提示和拼音搜索，Tab 切换类别。F 按图标或 Tab 查看最近使用与已归属，空状态居中。
- [ ] T 在素材旁显示两列标签和数量。方向键可移动，输入时左右键保留编辑功能。置顶面板后连续追加标签，只在测试库验证写入。
- [ ] 右键搜索操作时不显示文件信息。图片预览隐藏左上角信息，序号位于底部缩放栏，翻页切换后仍正确。

## 画廊选中样式

- [ ] 单击、Ctrl 点选、Shift 连选、框选和手机多选只在缩略图上显示蓝色描边。确认实图没有遮住描边，卡片无勾选框，批量栏不重复显示缩略图。取消选择或按 Esc 后描边清除。

## Studio 2.4

- [ ] 合成库中打开右侧属性，修改名称、星级、标签和备注，保存后刷新回读。冲突时拒绝覆盖，切换素材可恢复本页草稿。
- [ ] 新建文件夹和子文件夹，右键改名。上、下边缘拖动调整顺序，中央拖动设为子目录，拖到标题回顶层。自引用、移入后代和受保护路径应拒绝。检查原素材归属。
- [ ] 预览大图，验证滚轮定位、拖动、原始尺寸和复位。按左右键切换时缩放应独立，关闭后不拦截画廊快捷键。
- [ ] 选择 2、3、4 张图片对比，切换联动和独立模式，验证比例、平移、关闭。只读入口无属性写入和树编辑入口。
- [ ] 手机单选打开属性，保存后重开验证，更换素材不串用草稿。写入仅在测试库执行。

## Studio 2.5

- On a 1440×900 desktop, fit a 1672×941 image, verify 1:1 width, drag and zoom by wheel. No sequence counter, selection byte total or floating locator.
- Preview an item. Check Recent and Trash in the main area, switch to Random, preview a result and return. At 390×844 check mobile Random fits the viewport.
- Use a temporary library with four byte-identical pairs. Expect four groups, eight images. Apply a name rule, save a smart folder, verify the sidebar after reload. Never test writes on production.
- Additional device checks: two-finger pinch in the desktop shell, restore a selection across pages, cancel during a large scan, verify saved rules in Eagle desktop on a copy.

## Studio 2.6

- Pin a view, assign a local group and alias to a tag, search by the alias, save ratio criteria and fill missing colors on a synthetic library. Verify numeric rating preview when the folder context menu exists but is hidden.
- Merge tags containing both the old and new value, undo, then edit another field before attempting undo again. Expect a conflict without overwriting later edits.
- Export a synthetic image to a second temporary library, repeat the import, verify one copy. Repeat with missing legacy size. Check 390px mobile date input and results width.
- On an isolated guest instance verify unauthenticated API denial, authenticated browsing, rating and undo, and blocked uploads and model requests.

## Studio 2.7

- On a temporary library, search by a card context menu, compare a group, press Escape and verify the results stay open. Upload a reference, mock the vision gateway, verify reranking, then return and open the search camera. Check the standalone mobile view at 390px.
- Confirm compressed/resized candidates score above the flipped control, cache survives a restart, changed stamps invalidate descriptors and inaccessible IDs never return. Verify that querying a reference does not insert it.
- Guest demo allows library-only searches. Verify upload, AI and MCP remain blocked. Monitor the production index through completion without sending library images to any model.

## Studio 2.8

- Delay the original file response. Desktop at 1440×900 should show a single centered status without displacing the stage. In the touch shell verify the preview is actually under /mobile.html, with a mobile user agent. Check 320×568, 375×667, 390×844, 430×932, 844×390, 568×320 and 768×1024. Check stage-relative centering, action-label overflow and switching before completion.
- With a real isolated CLIP worker, check natural-language search on the poster library. Verify a sunset and architecture query rank corresponding samples highly. Check that filtering rejects hidden and stale IDs, and a repeat build reuses vectors. Verify guest access cannot start/stop indexing, upload files or call AI.

### 回收站（1.193）
- 在独立测试库用右键及 Delete 移入两张图片。确认不打开弹窗，不显示成功提示，输入框和回收站内 Delete 不影响画廊。
- 验证缩略图、名称搜索、本页全选、单项和批量恢复、恢复后标签保留、恢复后回收站缩略图不可访问。
- 360px 手机版连续恢复两项，检查页面保持打开、无横向滚动及空状态。

### 回收站与手机交互（1.194）
- 只在临时样例库验证永久删除。选中后彻底删除，未选中时清空回收站，两者分别取消后验证数量不变，再确认并检查原件与索引。模拟确认过期、回收站变化和写入中断。
- 侧栏加号新建，行内按回车保存，Esc 取消。通过更多菜单编辑名称、描述和新建子文件夹。手机独立视图验证顶层与子目录创建及改名。
- 窄屏鼠标单击和模拟触屏轻触直接进入大图。长按验证一排四个动作。下拉刷新应在拖动超过阈值后才捕获指针。

### 统一多选栏和回收站（1.195）
- 在 820、1025、1440px 宽度多选。确认顶部没有选择开关，打标签、分类、更多、取消同在底部浮栏。更多向上展开，再点可收起。反选清空后浮栏隐藏，Delete 仍可用。
- 检查侧栏最近使用后为回收站，标签尾部更多进入标签管理。分类选择器仅同名文件夹显示父路径。
- 用测试库在桌面、平板、手机检查回收站缩略图、名称、日期、格式和选中描边。单项恢复不触发卡片选择。

### 回收站框选与图片拖出（1.196）
- 使用隔离样例库，拖框从空隙起选、从缩略图反向起选，Ctrl 或 Shift 追加，点击空白清选，Ctrl+A 全选本页，Esc 清选。检查触屏滑动不触发框选。
- 框选两项按 Delete 核对确认数量，取消后改选单项并确认，另一张仍可恢复。空选和搜索框内 Delete 均不能打开清空确认。
- 在安全上下文对单张素材按 Ctrl+C，检查剪贴板含 PNG。鼠标按下并等原图就绪，检查拖拽数据内单张、两张原文件的名称、类型和长度。浏览器模拟不代表系统或微信接收结果。

## 1.197 — Search
- In a test library, paste text into search, expand advanced search and verify the current gallery stays visible and the name field inherits the text. Apply, then collapse and verify the original view and URL.
- Paste a PNG into desktop and mobile search. Verify local matches, unchanged item count and no automatic AI request. Expand search settings to change the model or index.
- Check image and semantic search and similar-image grouping under Preferences → Asset management.
