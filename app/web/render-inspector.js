'use strict';

var apiModule = EagleViewer.modules.api = EagleViewer.modules.api || {};

// ===== Inspector panel =====
function openInspector(item) {
  if (isBatchSelectionMode()) return;
  if (EagleViewer.modules.interactions && EagleViewer.modules.interactions.rememberViewedItem) {
    EagleViewer.modules.interactions.rememberViewedItem(item);
  }
  state.inspectorItem = item;
  renderModule.hideHoverPreview();
  state.pendingItemId = item && item.id ? item.id : '';
  rememberFocusedItem(item);
  var panel = document.getElementById('inspector');
  var inner = document.getElementById('inspectorInner');
  var actions = document.getElementById('inspectorActions');
  var thumbUrl = API + '/api/items/' + item.id + '/thumbnail' + (item.hasThumbnail ? '' : '?v=2');
  var fileUrl = API + '/api/items/' + item.id + '/file';
  var fileUrlDownload = fileUrl + '?download=true';
  var downloadName = (item.name || 'file') + (item.ext ? '.' + item.ext : '');

  var html = '';

  html += '<div class="inspector-preview" id="inspectorPreview"></div>';

  html += '<div class="inspector-identity">';
  html += '<div class="inspector-kind">' + escapeHtml(getInspectorTypeLabel(item)) + '</div>';
  html += '<h2>' + escapeHtml(item.name || '未命名素材') + '</h2>';
  html += '<div class="inspector-file-line">' + escapeHtml(downloadName) + '</div>';
  var statusPills = renderInspectorStatusPills(item);
  if (statusPills) html += '<div class="inspector-status-row">' + statusPills + '</div>';
  html += '</div>';

  html += '<div class="inspector-fields">';

  var specHtml = '';
  specHtml += renderInspectorSpec('格式', item.ext ? '<span class="inspector-badge">' + escapeHtml(item.ext.toUpperCase()) + '</span>' : '—', 'format');
  specHtml += renderInspectorSpec('大小', item.size ? escapeHtml(formatSize(item.size)) : '—');
  if (item.width && item.height) specHtml += renderInspectorSpec('尺寸', escapeHtml(item.width + ' × ' + item.height));
  if (item.duration) specHtml += renderInspectorSpec('时长', escapeHtml(formatMediaDuration(item.duration)));
  if (item.bpm) specHtml += renderInspectorSpec('BPM', escapeHtml(String(Math.round(item.bpm))));
  specHtml += renderInspectorSpec('创建', escapeHtml(formatDate(item.btime)));
  specHtml += renderInspectorSpec('修改', escapeHtml(formatDate(item.mtime)));
  html += renderInspectorSection('规格', '<div class="inspector-spec-grid">' + specHtml + '</div>');

  var paths = item.folderPaths || [];
  var locationHtml = '';
  locationHtml += renderInspectorField('文件夹', paths.length ? '<div class="inspector-path-list">' + renderInspectorFolderLinks(item) + '</div>' : '<span class="inspector-muted">未归档</span>');
  locationHtml += renderInspectorField('标签', (item.tags && item.tags.length) ? '<div class="inspector-tags">' + renderInspectorTagLinks(item.tags) + '</div>' : '<span class="inspector-muted">未添加标签</span>');
  html += renderInspectorSection('位置', locationHtml);

  var contextHtml = '';
  var sourceHtml = '<span class="inspector-muted">未记录来源</span>';
  if (item.url) {
    var safeUrl = safeExternalUrl(item.url);
    var sourceLabel = escapeHtml(item.url.length > 80 ? item.url.substring(0, 80) + '…' : item.url);
    sourceHtml = safeUrl
      ? '<a class="inspector-source-link" href="' + escapeHtml(safeUrl) + '" target="_blank" rel="noopener">' + sourceLabel + ' ' + iconExternalLink() + '</a>'
      : '<span class="inspector-source-link inspector-source-plain">' + sourceLabel + '</span>';
  }
  contextHtml += renderInspectorField('来源', sourceHtml);
  contextHtml += renderInspectorField('Eagle 备注', item.annotation ? '<div class="inspector-note">' + escapeHtml(item.annotation) + '</div>' : '<span class="inspector-muted">暂无 Eagle 备注</span>');
  html += renderInspectorSection('上下文', contextHtml);

  html += '</div>';
  inner.innerHTML = html;
  window.galleryTools?.mountInspector(item,inner);
  renderInspectorMobileSummary(item);
  renderInspectorPreview(document.getElementById('inspectorPreview'), item, thumbUrl, fileUrl);
  bindInspectorPreviewAction(item, fileUrl);

  var actionsHtml = '';
  if (isItemPreviewable(item)) {
    actionsHtml += '<button type="button" class="primary inspector-action-main" onclick="window._previewInspectorItem()">' + iconEye() + ' 预览</button>';
  }
  var downloadDisabled = isRemoteAccessUnavailableForRender();
  actionsHtml += '<button type="button" class="btn-download-original' + (downloadDisabled ? ' requires-remote' : '') + '" data-id="' + escapeHtml(item.id) + '"' + (downloadDisabled ? ' disabled title="下载原文件需要连接远程 Vault"' : '') + '>' + iconDownload() + ' ' + (downloadDisabled ? '需联网' : '下载') + '</button>';
  if (canCopyImage(item.ext)) {
    actionsHtml += '<button type="button" class="btn-copy" data-id="' + escapeHtml(item.id) + '">' + iconCopy() + ' 复制</button>';
  } else {
    actionsHtml += '<button type="button" class="btn-share-link" data-id="' + escapeHtml(item.id) + '">' + iconCopy() + ' 复制</button>';
  }
  actions.innerHTML = actionsHtml;

  panel.classList.add('open');
  panel.classList.remove('mobile-expanded');
  document.body.classList.add('inspector-open');
  syncInspectorToggleBtn(true);
  try { localStorage.setItem(INSPECTOR_PINNED_KEY, 'true'); } catch (e) {}
  setupInspectorSwipe();
  requestAnimationFrame(refreshMasonryLayout);
  setTimeout(refreshMasonryLayout, 270);
  updateInspectorNav();
  syncFocusedItem(item.id);
  updateReturnToCurrentItemButton();
  updateUrlFromState();

  // Collection responses intentionally omit the potentially large note field.
  // Hydrate the inspector only when the user opens it.
  if (!Object.prototype.hasOwnProperty.call(item, 'annotation') && apiModule && apiModule.fetchItemDetail) {
    apiModule.fetchItemDetail(item.id).then(function(detail) {
      if (!detail || !state.inspectorItem || state.inspectorItem.id !== item.id) return;
      openInspector(Object.assign({}, item, detail));
    }).catch(function() {});
  }
}

window._previewInspectorItem = function() {
  if (state.inspectorItem) {
    var fileUrl = API + '/api/items/' + state.inspectorItem.id + '/file';
    renderModule.previewItem(state.inspectorItem, fileUrl);
  }
};

var INSPECTOR_PINNED_KEY = 'eagle-viewer-inspector-pinned';

function isInspectorPanelOpen() {
  var panel = document.getElementById('inspector');
  return !!(panel && panel.classList.contains('open'));
}

function syncInspectorToggleBtn(isOpen) {
  var btn = document.getElementById('inspectorToggleBtn');
  if (!btn) return;
  btn.classList.toggle('active', !!isOpen);
  btn.setAttribute('aria-pressed', isOpen ? 'true' : 'false');
}

function openInspectorEmpty() {
  var panel = document.getElementById('inspector');
  var inner = document.getElementById('inspectorInner');
  var actions = document.getElementById('inspectorActions');
  if (!panel || !inner || !actions) return;
  state.inspectorItem = null;
  inner.innerHTML =
    '<div class="inspector-empty-state">' +
      '<div class="inspector-empty-icon">' + iconInspectorPanel() + '</div>' +
      '<strong>未选择素材</strong>' +
      '<p>单击任意素材在右侧查看详情，双击或按 Space 空格键进入全屏预览。</p>' +
      '<div class="inspector-shortcut-list">' +
        '<div><kbd>↑↓←→</kbd><span>移动选择</span></div>' +
        '<div><kbd>Space</kbd><span>快速预览</span></div>' +
        '<div><kbd>Shift + T</kbd><span>纯图模式</span></div>' +
        '<div><kbd>I</kbd><span>收起属性栏</span></div>' +
      '</div>' +
    '</div>';
  actions.innerHTML = '';
  panel.classList.add('open');
  panel.classList.remove('mobile-expanded');
  document.body.classList.add('inspector-open');
  syncInspectorToggleBtn(true);
  try { localStorage.setItem(INSPECTOR_PINNED_KEY, 'true'); } catch (e) {}
  requestAnimationFrame(refreshMasonryLayout);
  setTimeout(refreshMasonryLayout, 270);
  updateInspectorNav();
}

function toggleInspectorPanel() {
  var panel = document.getElementById('inspector');
  if (!panel) return;
  if (panel.classList.contains('open')) {
    closeInspector();
    return;
  }
  var focusedId = state.lastFocusedItemId;
  var item = focusedId ? (state.currentItems || []).find(function(it) { return it && it.id === focusedId; }) : null;
  if (!item && state.currentItems && state.currentItems.length) item = state.currentItems[0];
  if (item) openInspector(item);
  else openInspectorEmpty();
}

function closeInspector() {
  var focusItemId = state.inspectorItem && state.inspectorItem.id;
  var panel = document.getElementById('inspector');
  panel.classList.remove('open', 'mobile-expanded', 'sheet-dragging');
  panel.style.transform = '';
  document.body.classList.remove('inspector-open');
  syncInspectorToggleBtn(false);
  try { localStorage.setItem(INSPECTOR_PINNED_KEY, 'false'); } catch (e) {}
  var summary = document.getElementById('inspectorMobileSummary');
  if (summary) summary.innerHTML = '';
  state.inspectorItem = null;
  state.pendingItemId = '';
  requestAnimationFrame(refreshMasonryLayout);
  setTimeout(refreshMasonryLayout, 270);
  updateInspectorNav();
  updateUrlFromState();
  requestAnimationFrame(function() { returnFocusToItem(focusItemId); });
}
