'use strict';

// ===== Main render =====
function renderContent(options) {
  var opts = options || {};
  var body = document.getElementById('contentBody');
  var toolbar = document.getElementById('contentToolbar');
  var titleEl = document.getElementById('contentTitle');

  if (state.viewMode !== getPreferredViewMode()) setViewMode(getPreferredViewMode(), true);

  toolbar.style.display = (state.currentView !== 'none') ? 'flex' : 'none';

  var ctSort = document.getElementById('ctSortSelect');
  var ctDir = document.getElementById('ctSortDirSelect');
  var ctType = document.getElementById('ctTypeSelect');
  ctSort.value = state.listSort;
  ctDir.value = state.listDir;
  ctType.value = state.listType;
  if (EagleViewer.modules.interactions && EagleViewer.modules.interactions.syncToolbarSelects) {
    EagleViewer.modules.interactions.syncToolbarSelects();
  }
  updateContentTitle();

  var controlsEl = toolbar ? toolbar.querySelector('.content-toolbar-controls') : null;
  if (state.currentView === 'tags-manager') {
    if (controlsEl) controlsEl.style.display = 'none';
    if (renderModule.renderTagManager) renderModule.renderTagManager();
    return;
  }
  if (controlsEl) controlsEl.style.display = '';

  var filteredItems = typeof getFilteredItemsForView === 'function' ? getFilteredItemsForView(state.currentItems) : state.currentItems;
  var prefs = EagleViewer.prefs && EagleViewer.prefs.get ? EagleViewer.prefs.get() : {};
  var showSubfolders = prefs.showSubfoldersAbove !== false && state.currentSubfolders.length > 0;
  if (EagleViewer.modules.interactions && EagleViewer.modules.interactions.updateEagleFilterBarUI) {
    EagleViewer.modules.interactions.updateEagleFilterBarUI();
  }

  // Seamless in-place grid reconciliation: keeps decoded <img> cards alive so moves/imports never flash.
  if (opts.silent && state.viewMode === 'grid' && filteredItems.length) {
    var existingMasonry = body.querySelector('.masonry');
    var hasSubfolders = !!body.querySelector('.subfolder-section');
    if (existingMasonry && hasSubfolders === showSubfolders) {
      var prevScroll = opts.preserveScroll != null ? opts.preserveScroll : body.scrollTop;
      var existingMap = new Map();
      Array.prototype.slice.call(existingMasonry.querySelectorAll(':scope > .card[data-item-id]')).forEach(function(el) {
        existingMap.set(el.dataset.itemId, el);
      });
      var targetIds = new Set(filteredItems.map(function(i) { return i.id; }));
      existingMap.forEach(function(el, id) {
        if (!targetIds.has(id)) el.remove();
      });
      var scratch = document.createElement('div');
      filteredItems.forEach(function(item, idx) {
        var existing = existingMap.get(item.id);
        var fKey = (item.folders || []).join(',');
        var tKey = (item.tags || []).join(',');
        var mKey = String(item.mtime || 0);
        var nameEl = existing ? existing.querySelector('.card-details-name') : null;
        var unchanged = existing && existing.dataset.mtime === mKey && existing.dataset.foldersKey === fKey &&
          existing.dataset.tagsKey === tKey && (!nameEl || nameEl.textContent === (item.name || '未命名'));
        var node;
        if (unchanged) {
          node = existing;
        } else {
          scratch.innerHTML = '';
          renderItemCard(item, scratch);
          node = scratch.firstElementChild;
          if (existing) {
            var oldImg = existing.querySelector('.card-thumb img');
            var newImg = node.querySelector('.card-thumb img');
            if (oldImg && newImg && oldImg.complete && oldImg.naturalWidth > 0) {
              oldImg.alt = newImg.alt;
              newImg.replaceWith(oldImg);
            }
            existing.replaceWith(node);
          }
        }
        if (existingMasonry.children[idx] !== node) {
          existingMasonry.insertBefore(node, existingMasonry.children[idx] || null);
        }
      });
      existingMasonry.classList.toggle('compact-grid', useCompactGridLayout());
      applyMasonryColumnCount(existingMasonry, filteredItems.length);
      var wrap = existingMasonry.parentElement;
      if (wrap) {
        var oldStatus = wrap.querySelector('.load-more-status');
        if (oldStatus) oldStatus.remove();
        renderLoadMoreStatus(wrap);
      }
      updateCheckboxesInView();
      body.scrollTop = prevScroll;
      return;
    }
  }

  body.innerHTML = '';

  if (!state.currentSubfolders.length && !state.currentItems.length) {
      var remoteStrip = document.getElementById('remoteStatusStrip');
      var remoteOffline = navigator.onLine === false || (remoteStrip && !remoteStrip.hidden && remoteStrip.dataset.state === 'offline');
      var snapshotMeta = null;
      try {
        snapshotMeta = JSON.parse(localStorage.getItem('eagle-viewer-offline-snapshot-meta') || 'null');
      } catch (e) {}
      if (remoteOffline) {
        body.innerHTML =
          '<div class="empty-state offline-state">' + iconFolderOutline() +
            '<strong>' + (snapshotMeta && snapshotMeta.savedAt ? '当前视图没有可用快照' : '远程 Vault 暂不可达') + '</strong>' +
            '<span>' + (snapshotMeta && snapshotMeta.savedAt ? ('已有快照保存于 ' + new Date(snapshotMeta.savedAt).toLocaleString('zh-CN') + '，但这个视图尚未缓存。') : '这不是资料库为空；请检查 VPN、NAS 或反向代理后重连。') + '</span>' +
            '<div class="empty-actions"><button type="button" id="offlineEmptyRetryBtn">重连</button><button type="button" id="offlineEmptySnapshotBtn">保存快照</button></div>' +
          '</div>';
        var retryBtn = document.getElementById('offlineEmptyRetryBtn');
        var snapshotBtn = document.getElementById('offlineEmptySnapshotBtn');
        if (retryBtn) retryBtn.onclick = function() {
          if (EagleViewer.modules.interactions && EagleViewer.modules.interactions.checkRemoteStatus) {
            EagleViewer.modules.interactions.checkRemoteStatus({ reload: false, quietStrip: false, message: '正在检查远程 Vault…' });
          }
        };
        if (snapshotBtn) snapshotBtn.onclick = function() {
          if (api && api.warmCurrentOfflineSnapshot) api.warmCurrentOfflineSnapshot();
        };
      } else {
        body.innerHTML = '<div class="empty-state">' + iconFolderOutline() + '<span>' + (state.currentEmptyMsg || '暂无素材') + '</span></div>';
      }
    return;
  }

  if (state.viewMode === 'list') {
    var wrap = document.createElement('div');
    var banner = getOfflineSnapshotBannerHtml();
    if (banner) body.insertAdjacentHTML('beforeend', banner);
    body.appendChild(wrap);
    renderItemsList(state.currentSubfolders, filteredItems, wrap, state.currentEmptyMsg);
    appendSubfoldersHint(wrap);
    setupListMarquee(wrap);
    bindOfflineSnapshotBanner();
  } else if (state.viewMode === 'justified') {
    var justifiedWrap = document.createElement('div');
    justifiedWrap.style.position = 'relative';
    var justifiedBanner = getOfflineSnapshotBannerHtml();
    if (justifiedBanner) body.insertAdjacentHTML('beforeend', justifiedBanner);
    body.appendChild(justifiedWrap);
    if (showSubfolders) {
      renderSubfoldersSection(state.currentSubfolders, justifiedWrap);
    }
    if (filteredItems.length || !showSubfolders) {
      if (showSubfolders && filteredItems.length) {
        var jContentHead = document.createElement('div');
        jContentHead.className = 'eagle-section-head';
        jContentHead.innerHTML = '<span>内容 (' + (state.currentTotal || filteredItems.length) + ')</span>';
        justifiedWrap.appendChild(jContentHead);
      }
      var gallery = document.createElement('div');
      gallery.className = 'justified-gallery';
      justifiedWrap.appendChild(gallery);
      filteredItems.forEach(function(item) { renderItemCard(item, gallery); });
      applyJustifiedLayout(gallery);
      requestAnimationFrame(function() { applyJustifiedLayout(gallery); });
    }
    appendSubfoldersHint(justifiedWrap);
    renderLoadMoreStatus(justifiedWrap);
    bindOfflineSnapshotBanner();
  } else {
    var wrap = document.createElement('div');
    wrap.style.position = 'relative';
    var bannerHtml = getOfflineSnapshotBannerHtml();
    if (bannerHtml) body.insertAdjacentHTML('beforeend', bannerHtml);
    body.appendChild(wrap);
    if (showSubfolders) {
      renderSubfoldersSection(state.currentSubfolders, wrap);
    }
    if (filteredItems.length) {
      if (showSubfolders) {
        var contentHead = document.createElement('div');
        contentHead.className = 'eagle-section-head';
        contentHead.innerHTML = '<span>内容 (' + (state.currentTotal || filteredItems.length) + ')</span>';
        wrap.appendChild(contentHead);
      }
      var masonry = document.createElement('div');
      masonry.className = 'masonry';
      if (useCompactGridLayout()) masonry.classList.add('compact-grid');
      wrap.appendChild(masonry);
      filteredItems.forEach(function(item) { renderItemCard(item, masonry); });
      applyMasonryColumnCount(masonry, filteredItems.length);
      requestAnimationFrame(function() { applyMasonryColumnCount(masonry, filteredItems.length); });
      setupGridMarquee(wrap, masonry);
    } else if (!showSubfolders && state.currentItems.length) {
      wrap.innerHTML = '<div class="empty-state">' + iconSearch() + '<span>当前筛选条件下暂无匹配素材</span></div>';
    }
    appendSubfoldersHint(wrap);
    renderLoadMoreStatus(wrap);
    bindOfflineSnapshotBanner();
  }
  updateCheckboxesInView();
  if (opts.preserveScroll != null) body.scrollTop = opts.preserveScroll;
  focusPendingItemWhenLoaded();
}

function removeItemsFromView(ids) {
  var removeSet = new Set(ids || []);
  if (!removeSet.size) return;
  var before = state.currentItems.length;
  state.currentItems = state.currentItems.filter(function(i) { return !removeSet.has(i.id); });
  var removedCount = before - state.currentItems.length;
  if (!removedCount) return;
  state.currentTotal = Math.max(0, (state.currentTotal || 0) - removedCount);
  if (state.inspectorItem && removeSet.has(state.inspectorItem.id) && renderModule.closeInspector) {
    renderModule.closeInspector();
  }
  if (state.viewMode === 'grid') {
    var masonry = document.querySelector('#contentBody .masonry');
    if (masonry) {
      removeSet.forEach(function(id) {
        var el = masonry.querySelector('.card[data-item-id="' + CSS.escape(id) + '"]');
        if (el) el.remove();
      });
      if (state.currentItems.length) {
        applyMasonryColumnCount(masonry, state.currentItems.length);
        updateContentTitle();
        return;
      }
    }
  }
  var body = document.getElementById('contentBody');
  renderContent({ preserveScroll: body ? body.scrollTop : 0 });
}
renderModule.removeItemsFromView = removeItemsFromView;

function renderSubfoldersSection(subfolders, parentWrap) {
  var section = document.createElement('div');
  section.className = 'subfolder-section' + (state.subfoldersCollapsed ? ' is-collapsed' : '');
  var head = document.createElement('button');
  head.type = 'button';
  head.className = 'eagle-section-head eagle-section-toggle';
  head.setAttribute('aria-expanded', state.subfoldersCollapsed ? 'false' : 'true');
  head.innerHTML = '<span class="eagle-section-arrow">' + iconChevronDown() + '</span><span>子文件夹 (' + subfolders.length + ')</span>';
  head.onclick = function() {
    state.subfoldersCollapsed = !state.subfoldersCollapsed;
    section.classList.toggle('is-collapsed', state.subfoldersCollapsed);
    head.setAttribute('aria-expanded', state.subfoldersCollapsed ? 'false' : 'true');
    if (typeof refreshMasonryLayout === 'function') requestAnimationFrame(refreshMasonryLayout);
  };
  section.appendChild(head);

  var folderRail = document.createElement('div');
  folderRail.className = 'folder-rail';
  subfolders.forEach(function(sub) { renderFolderCard(sub, folderRail); });
  section.appendChild(folderRail);
  parentWrap.appendChild(section);
}

function appendSubfoldersHint(container) {
  if (state.currentView !== 'folder' || state.currentItems.length || !state.currentSubfolders.length) return;
  var hint = document.createElement('div');
  hint.className = 'folder-hint';
  hint.textContent = '此文件夹只包含子文件夹，点击卡片进入';
  container.appendChild(hint);
}

function showEmptyState() {
  state.currentView = 'none';
  state.currentItems = [];
  state.currentSubfolders = [];
  state.currentFolderId = null;
  state.currentTagName = null;
  state.currentTitle = '';
  state.currentTotal = 0;
  var body = document.getElementById('contentBody');
  body.innerHTML = '<div class="empty-state" id="emptyState">' + iconFolderOutline() + '<span>选择左侧文件夹查看素材</span></div>';
  document.getElementById('contentToolbar').style.display = 'none';
  renderModule.closeInspector();
  updateUrlFromState();
}
