'use strict';

var state = EagleViewer.state;
var render = EagleViewer.modules.render;
var apiModule = EagleViewer.modules.api = EagleViewer.modules.api || {};
var activeListAbortController = null;

async function fetchJson(path, options) {
  var response = await fetch(API + path, options);
  if (handleAuthResponse(response)) return null;
  if (!response.ok) throw new Error(response.status === 503 ? 'offline' : 'request');
  return response.json();
}

async function fetchTree() {
  var data = await fetchJson('/api/tree');
  state.treeData = data ? (data.folders || []) : [];
  state.smartFoldersData = data ? (data.smartFolders || []) : [];
  state.libReadonly = !!(data && data.readonly);
  document.body.classList.toggle('lib-readonly', state.libReadonly);
  return state.treeData;
}

async function fetchLibraries() {
  try {
    var data = await fetchJson('/api/libraries');
    if (data) {
      state.librariesData = data.libraries || [];
      state.activeLibrary = data.active || null;
    }
  } catch (e) {}
  return state.librariesData;
}

async function switchLibrary(libraryId) {
  var bodyEl = document.getElementById('contentBody');
  if (bodyEl) bodyEl.innerHTML = '<div class="loading-spinner">正在切换资源库…</div>';
  var searchEl = document.getElementById('searchInput');
  if (searchEl) searchEl.value = '';
  var tagSearchEl = document.getElementById('tagSearchInput');
  if (tagSearchEl) tagSearchEl.value = '';
  state.searchQuery = '';
  state.uiFilters = { tags: [], shapes: [], exts: [], domains: [] };
  state.pendingItemId = '';
  state.lastFocusedItemId = '';
  state.folderExpanded = {};
  state.selectedIds.clear();
  if (render.closeInspector) render.closeInspector();
  if (render.updateBatchBar) render.updateBatchBar();

  var data = await fetchJson('/api/libraries/switch', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: libraryId })
  });
  if (!data) return null;
  state.activeLibrary = data.library || null;
  await fetchLibraries();
  if (render.renderLibrarySwitcher) render.renderLibrarySwitcher();
  await fetchTree();
  render.renderSidebar();
  await fetchTags();
  render.renderTagList();
  if (EagleViewer.modules.interactions && EagleViewer.modules.interactions.updateEagleFilterBarUI) {
    EagleViewer.modules.interactions.updateEagleFilterBarUI();
  }
  await loadAllItems(true);
  if (render.updateSidebarCounts) render.updateSidebarCounts();
  if (render.syncActiveNavigationState) render.syncActiveNavigationState();
  // Refresh session feature flags after switching (keeps studio-enabled in sync with /api/info).
  fetch('/api/info', { cache: 'no-store' }).then(function (r) { return r.ok ? r.json() : null; }).then(function (info) {
    if (info && info.features) document.body.classList.toggle('studio-enabled', info.features.indexOf('studio') >= 0);
  }).catch(function () {});
  return data;
}

async function fetchTags() {
  var data = await fetchJson('/api/tags');
  state.tagData = data ? (data.tags || []) : [];
  return state.tagData;
}

async function resolveItems(itemIds) {
  var data = await fetchJson('/api/items/resolve', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(itemIds || [])
  });
  return data ? (data.items || []) : [];
}

async function fetchItemDetail(itemId) {
  var data = await fetchJson('/api/items/' + encodeURIComponent(itemId));
  return data || null;
}

async function reloadLibrary() {
  var response = await fetch(API + '/api/library/reload', { method: 'POST' });
  if (handleAuthResponse(response)) return null;
  if (!response.ok) throw new Error('reload');
  await fetchLibraries();
  if (render.renderLibrarySwitcher) render.renderLibrarySwitcher();
  await fetchTree();
  render.renderSidebar();
  await fetchTags();
  render.renderTagList();
  await refreshCurrentView();
  return response.json();
}

async function fetchLibraryStatus(deep) {
  return fetchJson('/api/library/status' + (deep ? '?deep=true' : ''));
}

async function refreshCurrentView(options) {
  var silent = !!(options && options.silent);
  if (state.currentView === 'folder' && state.currentFolderId) return loadFolderItems(state.currentFolderId, true, silent);
  if (state.currentView === 'smart-folder' && state.currentSmartFolderId) return loadSmartFolderItems(state.currentSmartFolderId, true, silent);
  if (state.currentView === 'tag' && state.currentTagName) return loadTagItems(state.currentTagName, true, silent);
  if (state.currentView === 'tags-manager') {
    if (render.renderTagManager) render.renderTagManager();
    return;
  }
  if (state.currentView === 'recent') return loadRecentItems(state.recentDays, true, silent);
  if (state.currentView === 'search') return doSearch(true, silent);
  return loadAllItems(true, silent);
}

function closeMobileSidebarIfNeeded() {
  if (window.innerWidth <= 768) document.getElementById('sidebar').classList.remove('mobile-open');
}

function getViewModeStorageKey() {
  return window.innerWidth <= 768 ? 'eagle-viewer-view-mode-mobile' : 'eagle-viewer-view-mode-desktop';
}

function getPreferredViewMode() {
  var stored = localStorage.getItem(getViewModeStorageKey()) || localStorage.getItem('eagle-viewer-view-mode');
  if (stored === 'list') return 'list';
  if (stored === 'justified') return 'justified';
  return 'grid';
}

function findFolderPathById(folderId, nodes, trail) {
  for (var i = 0; i < (nodes || []).length; i++) {
    var node = nodes[i];
    var next = trail.concat(node.name || '文件夹');
    if (String(node.id) === String(folderId)) return next.join(' / ');
    var child = findFolderPathById(folderId, node.children || [], next);
    if (child) return child;
  }
  return '';
}

function findFolderNodeById(folderId, nodes) {
  for (var i = 0; i < (nodes || []).length; i++) {
    var node = nodes[i];
    if (String(node.id) === String(folderId)) return node;
    var child = findFolderNodeById(folderId, node.children || []);
    if (child) return child;
  }
  return null;
}

function buildBasicListQuery(limitOverride) {
  var params = new URLSearchParams();
  params.set('sort', state.listSort || state.sortKey || 'mtime');
  params.set('dir', state.listDir || state.sortDir || 'desc');
  params.set('type', state.listType || 'all');
  params.set('offset', String(state.incrementalOffset || 0));
  params.set('limit', String(limitOverride || INCREMENTAL_PAGE_SIZE));
  return params.toString();
}

async function loadIncrementalView(options) {
  var reset = options.reset !== false;
  var silent = !!options.silent;
  if (state.incrementalLoading && !reset) return;
  var requestId = reset ? state.activeListRequest + 1 : state.activeListRequest;
  var bodyEl = document.getElementById('contentBody');
  var prevScroll = bodyEl ? bodyEl.scrollTop : 0;
  var silentLimit = silent ? Math.min(500, Math.max(INCREMENTAL_PAGE_SIZE, state.currentItems.length)) : INCREMENTAL_PAGE_SIZE;
  if (reset) {
    state.activeListRequest = requestId;
    state.incrementalOffset = 0;
    state.incrementalHasMore = false;
    if (!silent) state.currentItems = [];
  }
  state.currentView = options.view;
  state.currentFolderId = options.folderId || null;
  state.currentSmartFolderId = options.smartFolderId || null;
  state.currentTagName = options.tagName || null;
  if (options.searchQuery !== undefined) state.searchQuery = options.searchQuery;
  if (options.days) state.recentDays = options.days;
  if (!silent) closeMobileSidebarIfNeeded();
  state.incrementalLoading = true;
  if (reset && activeListAbortController) activeListAbortController.abort();
  if (reset && typeof AbortController !== 'undefined') activeListAbortController = new AbortController();
  if (reset && !silent) {
    bodyEl.innerHTML = '<div class="loading-spinner">加载中…</div>';
    document.getElementById('contentToolbar').style.display = 'flex';
  }
  try {
    var separator = options.apiPath.indexOf('?') >= 0 ? '&' : '?';
    var data = await fetchJson(options.apiPath + separator + buildBasicListQuery(silent ? silentLimit : null), activeListAbortController ? { signal: activeListAbortController.signal } : undefined);
    if (!data || requestId !== state.activeListRequest) return;
    var newItems = data.items || [];
    state.currentTitle = options.title;
    state.currentSubfolders = reset && options.getSubfolders ? options.getSubfolders(data) : (reset ? [] : state.currentSubfolders);
    state.currentEmptyMsg = options.emptyMsg;
    state.currentTotal = Number(data.total || 0);
    state.incrementalOffset = Number(data.nextOffset != null ? data.nextOffset : state.incrementalOffset + newItems.length);
    state.incrementalHasMore = !!data.hasMore;
    state.currentItems = reset ? newItems : state.currentItems.concat(newItems);
    state.incrementalLoading = false;
    if (reset && render.syncActiveNavigationState) render.syncActiveNavigationState();
    render.updateContentTitle();
    if (!reset && state.viewMode === 'grid' && render.appendItemsToGrid(newItems)) {
      updateUrlFromState();
      return;
    }
    render.renderContent(silent ? { silent: true, preserveScroll: prevScroll } : undefined);
    updateUrlFromState();
  } catch (error) {
    if (error && error.name === 'AbortError') return;
    if (requestId !== state.activeListRequest) return;
    state.incrementalLoading = false;
    if (reset && !silent) {
      var title = error && error.message === 'offline' ? '远程 Vault 暂不可达' : '加载失败';
      bodyEl.innerHTML = '<div class="empty-state offline-state">' + iconFolderOutline() + '<strong>' + title + '</strong><span>请检查网络连接、VPN 或远程挂载状态。</span></div>';
    }
  } finally {
    if (reset && requestId === state.activeListRequest) activeListAbortController = null;
  }
}

function loadAllItems(reset, silent) {
  return loadIncrementalView({ view: 'all', apiPath: '/api/items', title: '全部文件', emptyMsg: '资源库中暂无素材', reset: reset, silent: silent });
}

function loadRecentItems(days, reset, silent) {
  days = Number(days) === 30 ? 30 : 7;
  setRecentActive(days);
  return loadIncrementalView({ view: 'recent', apiPath: '/api/recent?days=' + days, title: '最近 ' + days + ' 天', emptyMsg: '最近暂无素材', reset: reset, days: days, silent: silent });
}

function loadTagItems(tagName, reset, silent) {
  return loadIncrementalView({ view: 'tag', apiPath: '/api/tags/' + encodeURIComponent(tagName) + '/items', title: '标签「' + tagName + '」', emptyMsg: '该标签下暂无素材', reset: reset, tagName: tagName, silent: silent });
}

function loadFolderItems(folderId, reset, silent) {
  var folder = findFolderNodeById(folderId, state.treeData);
  if (folder && folder.locked) {
    if (render.showLockedFolderNotice) render.showLockedFolderNotice(folder);
    return Promise.resolve();
  }
  expandFolderPathTo(folderId, state.treeData);
  return loadIncrementalView({
    view: 'folder',
    apiPath: '/api/folders/' + encodeURIComponent(folderId) + '/items',
    title: findFolderPathById(folderId, state.treeData, []) || '文件夹',
    emptyMsg: '此文件夹暂无素材',
    reset: reset,
    silent: silent,
    folderId: folderId,
    getSubfolders: function(data) { return data.subfolders || []; }
  });
}

function findSmartFolderById(sfId, nodes) {
  for (var i = 0; i < (nodes || []).length; i++) {
    var node = nodes[i];
    if (String(node.id) === String(sfId)) return node;
    var child = findSmartFolderById(sfId, node.children || []);
    if (child) return child;
  }
  return null;
}

function loadSmartFolderItems(smartFolderId, reset, silent) {
  var sf = findSmartFolderById(smartFolderId, state.smartFoldersData);
  return loadIncrementalView({
    view: 'smart-folder',
    apiPath: '/api/smart-folders/' + encodeURIComponent(smartFolderId) + '/items',
    title: (sf && sf.name) || '智能文件夹',
    emptyMsg: '该智能文件夹下暂无匹配素材',
    reset: reset,
    silent: silent,
    smartFolderId: smartFolderId
  });
}

function doSearch(reset, silent) {
  var input = document.getElementById('searchInput');
  var query = String((input && input.value) || state.searchQuery || '').trim();
  if (!query) return loadAllItems(true, silent);
  return loadIncrementalView({ view: 'search', apiPath: '/api/search?q=' + encodeURIComponent(query), title: '搜索「' + query + '」', emptyMsg: '没有匹配的素材', reset: reset, silent: silent, searchQuery: query });
}

function maybeLoadMoreIncrementalView() {
  if (['all', 'recent', 'folder', 'smart-folder', 'tag', 'search'].indexOf(state.currentView) < 0 || !state.incrementalHasMore || state.incrementalLoading) return;
  var body = document.getElementById('contentBody');
  if (body && body.scrollHeight - body.scrollTop - body.clientHeight < 600) loadNextIncrementalPage();
}

async function loadNextIncrementalPage() {
  if (!state.incrementalHasMore || state.incrementalLoading) return false;
  var before = state.currentItems.length;
  if (state.currentView === 'all') await loadAllItems(false);
  else if (state.currentView === 'recent') await loadRecentItems(state.recentDays, false);
  else if (state.currentView === 'folder') await loadFolderItems(state.currentFolderId, false);
  else if (state.currentView === 'smart-folder') await loadSmartFolderItems(state.currentSmartFolderId, false);
  else if (state.currentView === 'tag') await loadTagItems(state.currentTagName, false);
  else if (state.currentView === 'search') await doSearch(false);
  return state.currentItems.length > before;
}

Object.assign(apiModule, {
  fetchTree: fetchTree,
  fetchLibraries: fetchLibraries,
  switchLibrary: switchLibrary,
  fetchTags: fetchTags,
  resolveItems: resolveItems,
  fetchItemDetail: fetchItemDetail,
  reloadLibrary: reloadLibrary,
  fetchLibraryStatus: fetchLibraryStatus,
  refreshCurrentView: refreshCurrentView,
  getPreferredViewMode: getPreferredViewMode,
  loadAllItems: loadAllItems,
  loadRecentItems: loadRecentItems,
  loadTagItems: loadTagItems,
  loadFolderItems: loadFolderItems,
  loadSmartFolderItems: loadSmartFolderItems,
  doSearch: doSearch,
  loadNextIncrementalPage: loadNextIncrementalPage,
  maybeLoadMoreIncrementalView: maybeLoadMoreIncrementalView,
  getOfflineSnapshotCatalog: function() { return []; },
  warmCurrentOfflineSnapshot: async function() { return { ok: 0, total: 0 }; },
  clearOfflineSnapshot: async function() { return { ok: true }; }
});
