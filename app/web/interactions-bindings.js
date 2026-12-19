'use strict';

// ===== Copy image =====
function setupCopyHandler() {
  document.body.addEventListener('click', function(e) {
    var btn = e.target.closest('.btn-copy');
    if (!btn) return;
    var id = btn.dataset.id;
    if (!id) return;
    copyItemImage(id, btn);
  });
}

// ===== Sync toolbar selects =====
function syncToolbarSelects() {
  var map = {
    'sortSelect': state.listSort,
    'sortDirSelect': state.listDir,
    'typeSelect': state.listType,
    'ctSortSelect': state.listSort,
    'ctSortDirSelect': state.listDir,
    'ctTypeSelect': state.listType
  };
  Object.keys(map).forEach(function(id) {
    var el = document.getElementById(id);
    if (el) el.value = map[id];
  });
  syncCustomSelectLabels();
  document.querySelectorAll('.quick-filter').forEach(function(btn) {
    btn.classList.toggle('active', btn.dataset.type === state.listType);
  });
}

function syncCustomSelectLabels() {
  ['ctSortSelect', 'ctSortDirSelect', 'ctTypeSelect'].forEach(function(id) {
    var sel = document.getElementById(id);
    var btn = document.querySelector('.ct-select-btn[data-select-for="' + id + '"]');
    if (!sel || !btn) return;
    var opt = sel.options && sel.selectedIndex >= 0 ? sel.options[sel.selectedIndex] : null;
    var labelEl = btn.querySelector('.ct-select-label');
    if (labelEl && opt) labelEl.textContent = opt.textContent;
  });
}

function setupToolbarDropdowns() {
  var ids = ['ctSortSelect', 'ctSortDirSelect', 'ctTypeSelect'];
  var mainArea = document.getElementById('mainArea');
  if (!mainArea) return;
  var popover = document.getElementById('ctSelectPopover');
  if (!popover) {
    popover = document.createElement('div');
    popover.id = 'ctSelectPopover';
    popover.className = 'ct-select-popover';
    popover.setAttribute('role', 'listbox');
    popover.hidden = true;
    mainArea.appendChild(popover);
  }
  var activeSelectId = '';

  function closeDropdown() {
    if (popover) popover.hidden = true;
    activeSelectId = '';
    document.querySelectorAll('.ct-select-btn.is-open').forEach(function(b) {
      b.classList.remove('is-open');
      b.setAttribute('aria-expanded', 'false');
    });
  }

  function openDropdown(sel, btn) {
    var filterPop = document.getElementById('eagleFilterPopover');
    if (filterPop && !filterPop.hidden) filterPop.hidden = true;
    if (!popover.hidden && activeSelectId === sel.id) {
      closeDropdown();
      return;
    }
    closeDropdown();
    activeSelectId = sel.id;
    btn.classList.add('is-open');
    btn.setAttribute('aria-expanded', 'true');
    popover.innerHTML = '';
    Array.prototype.forEach.call(sel.options, function(opt) {
      var row = document.createElement('button');
      row.type = 'button';
      row.className = 'ct-select-option' + (opt.value === sel.value ? ' is-selected' : '');
      row.setAttribute('role', 'option');
      row.setAttribute('aria-selected', opt.value === sel.value ? 'true' : 'false');
      row.innerHTML =
        '<span class="ct-select-option-label">' + escapeHtml(opt.textContent) + '</span>' +
        '<span class="ct-select-option-check">' + (opt.value === sel.value ? '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 8.5l3 3 6-6.5"/></svg>' : '') + '</span>';
      row.onclick = function() {
        sel.value = opt.value;
        syncCustomSelectLabels();
        closeDropdown();
        if (typeof sel.onchange === 'function') sel.onchange.call(sel);
      };
      popover.appendChild(row);
    });
    popover.hidden = false;
    var mainRect = mainArea.getBoundingClientRect();
    var btnRect = btn.getBoundingClientRect();
    var popW = Math.max(btnRect.width + 24, popover.offsetWidth || 132);
    popover.style.minWidth = popW + 'px';
    var left = btnRect.right - mainRect.left - popW;
    left = Math.max(12, Math.min(mainRect.width - popW - 12, left));
    popover.style.left = left + 'px';
    popover.style.top = (btnRect.bottom - mainRect.top + 6) + 'px';
  }

  ids.forEach(function(id) {
    var sel = document.getElementById(id);
    if (!sel || sel.dataset.customDropdownReady === '1') return;
    sel.dataset.customDropdownReady = '1';
    sel.classList.add('ct-select-native');
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ct-select-btn';
    btn.dataset.selectFor = id;
    btn.setAttribute('aria-haspopup', 'listbox');
    btn.setAttribute('aria-expanded', 'false');
    btn.innerHTML =
      '<span class="ct-select-label"></span>' +
      '<svg class="ct-select-chevron" viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6l4 4 4-4"/></svg>';
    btn.onclick = function(e) {
      e.stopPropagation();
      openDropdown(sel, btn);
    };
    sel.insertAdjacentElement('afterend', btn);
  });

  syncCustomSelectLabels();

  document.addEventListener('click', function(e) {
    if (!popover.hidden && !e.target.closest('#ctSelectPopover') && !e.target.closest('.ct-select-btn')) {
      closeDropdown();
    }
  });
  window.addEventListener('resize', closeDropdown);
}

function onSortChange(val) { state.listSort = val; interactionModule.syncToolbarSelects(); api.refreshCurrentView(); }
function onDirChange(val) { state.listDir = val; interactionModule.syncToolbarSelects(); api.refreshCurrentView(); }
function onTypeChange(val) { state.listType = val; interactionModule.syncToolbarSelects(); api.refreshCurrentView(); }

// ===== Bind events =====
function bindEvents() {
  // Library views
  document.getElementById('allItems').onclick = function() {
    document.getElementById('searchInput').value = '';
    state.currentTagName = null;
    api.loadAllItems(true);
  };
  var tagManagerBtn = document.getElementById('tagManagerBtn');
  if (tagManagerBtn) {
    tagManagerBtn.onclick = function() {
      document.getElementById('searchInput').value = '';
      if (render.openTagManager) render.openTagManager();
    };
  }
  var libBtn = document.getElementById('sidebarLibBtn');
  var libPop = document.getElementById('librarySwitcherPopover');
  if (libBtn && libPop) {
    libBtn.onclick = function(e) {
      e.stopPropagation();
      var willOpen = libPop.hidden;
      libPop.hidden = !willOpen;
      libBtn.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
      if (willOpen && api.fetchLibraries) {
        api.fetchLibraries().then(function() {
          if (render.renderLibrarySwitcher) render.renderLibrarySwitcher();
        });
      }
    };
    libPop.onclick = async function(e) {
      var itemBtn = e.target.closest('.lib-pop-item[data-lib-id]');
      if (itemBtn) {
        var targetId = itemBtn.dataset.libId;
        libPop.hidden = true;
        libBtn.setAttribute('aria-expanded', 'false');
        if (state.activeLibrary && state.activeLibrary.id === targetId) return;
        try {
          if (window.showToast) window.showToast('正在切换资源库…');
          await api.switchLibrary(targetId);
          if (window.showToast) window.showToast('已切换到 ' + ((state.activeLibrary && state.activeLibrary.name) || '新资源库'), 'success');
        } catch (err) {
          if (window.showToast) window.showToast('切换资源库失败');
        }
        return;
      }
      var actionBtn = e.target.closest('.lib-pop-action[data-lib-action="reload"]');
      if (actionBtn) {
        libPop.hidden = true;
        libBtn.setAttribute('aria-expanded', 'false');
        try {
          if (window.showToast) window.showToast('正在刷新资源库索引…');
          await api.reloadLibrary();
          if (window.showToast) window.showToast('资源库已刷新', 'success');
        } catch (err) {
          if (window.showToast) window.showToast('刷新失败');
        }
      }
    };
    document.addEventListener('click', function(e) {
      if (!libPop.hidden && !e.target.closest('#sidebarLibHeader')) {
        libPop.hidden = true;
        libBtn.setAttribute('aria-expanded', 'false');
      }
    });
  }
  document.getElementById('recent7').onclick = function() {
    document.getElementById('searchInput').value = '';
    state.currentTagName = null;
    api.loadRecentItems(7);
  };
  document.getElementById('recent30').onclick = function() {
    document.getElementById('searchInput').value = '';
    state.currentTagName = null;
    api.loadRecentItems(30);
  };
  document.getElementById('tagSearchInput').oninput = function() { render.renderTagList(); };

  var mobileSidebarBtn = document.getElementById('mobileSidebarBtn');
  var mobileLibraryBtn = document.getElementById('mobileLibraryBtn');
  var mobileSearchBtn = document.getElementById('mobileSearchBtn');
  var mobileMoreBtn = document.getElementById('mobileMoreBtn');
  [mobileSidebarBtn, mobileLibraryBtn, mobileSearchBtn, mobileMoreBtn].forEach(function(btn) {
    if (!btn || btn._tabFeedbackBound) return;
    btn._tabFeedbackBound = true;
    btn.addEventListener('pointerdown', function() { pulseMobileTab(btn); });
    btn.addEventListener('keydown', function(e) {
      if (e.key === 'Enter' || e.key === ' ') pulseMobileTab(btn);
    });
  });
  if (mobileSidebarBtn) mobileSidebarBtn.onclick = function() {
    closePrefsModal();
    var wrap = document.getElementById('sidebarWrap');
    if (wrap && wrap.classList.contains('mobile-open')) {
      if (window._closeMobileSidebar) window._closeMobileSidebar();
    } else if (window._openMobileSidebar) {
      if (window._closeMobileSearchSheet) window._closeMobileSearchSheet();
      if (window._closeMobileMoreSheet) window._closeMobileMoreSheet();
      window._openMobileSidebar();
    }
  };
  if (mobileLibraryBtn) mobileLibraryBtn.onclick = function() {
    if (window._closeMobileSidebar) window._closeMobileSidebar();
    if (window._closeMobileSearchSheet) window._closeMobileSearchSheet();
    if (window._closeMobileMoreSheet) window._closeMobileMoreSheet();
    closePrefsModal();
    if (render && render.closeInspector) render.closeInspector();
    document.querySelectorAll('.ds-page').forEach(function(page) { page.remove(); });
    var searchEl = document.getElementById('searchInput');
    if (searchEl) searchEl.value = '';
    state.searchQuery = '';
    state.currentFolderId = null;
    state.currentSmartFolderId = null;
    state.currentTagName = null;
    state.listType = 'all';
    state.listSort = 'mtime';
    state.listDir = 'desc';
    state.uiFilters = { tags: [], shapes: [], exts: [], domains: [] };
    state.advancedFilters = {};
    syncToolbarSelects();
    syncFilterForm();
    if (typeof updateEagleFilterBarUI === 'function') updateEagleFilterBarUI();
    api.loadAllItems(true);
    var body = document.getElementById('contentBody');
    if (body) body.scrollTop = 0;
    setMobileTabActive('mobileLibraryBtn');
  };
  if (mobileSearchBtn) mobileSearchBtn.onclick = function() {
    closePrefsModal();
    if (window._openMobileSearchSheet) window._openMobileSearchSheet();
    else {
      var search = document.getElementById('searchInput');
      if (!search) return;
      search.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      setTimeout(function() { search.focus(); }, 80);
      setMobileTabActive('mobileSearchBtn');
    }
  };
  if (mobileMoreBtn) mobileMoreBtn.onclick = function() {
    if (window._closeMobileSidebar) window._closeMobileSidebar();
    if (window._closeMobileSearchSheet) window._closeMobileSearchSheet();
    if (window._closeMobileMoreSheet) window._closeMobileMoreSheet();
    var modal = document.getElementById('prefsModal');
    if (modal && !modal.hidden) {
      closePrefsModal();
    } else {
      openPrefsModal('general');
    }
  };

  // Search
  document.getElementById('searchInput').onkeydown = function(e) {
    var suggest = document.getElementById('searchSuggest');
    var items = suggest && suggest._items ? suggest._items : [];
    var activeIndex = suggest ? Number(suggest.dataset.activeIndex || -1) : -1;
    if (e.key === 'ArrowDown' && suggest && suggest.classList.contains('open')) {
      e.preventDefault();
      setSearchSuggestActive(activeIndex < 0 ? 0 : activeIndex + 1);
      return;
    }
    if (e.key === 'ArrowUp' && suggest && suggest.classList.contains('open')) {
      e.preventDefault();
      setSearchSuggestActive(activeIndex < 0 ? items.length - 1 : activeIndex - 1);
      return;
    }
    if (e.key === 'Escape') {
      closeSearchSuggest();
      return;
    }
    if (e.key === 'Enter') {
      if (suggest && suggest.classList.contains('open') && items[activeIndex] && items[activeIndex].type !== 'hint') {
        e.preventDefault();
        runSearchSuggest(items[activeIndex]);
      } else {
        closeSearchSuggest();
        api.doSearch();
      }
    }
  };
  document.getElementById('searchInput').oninput = function() {
    clearTimeout(state.searchTimeout);
    var q = this.value.trim();
    var clearBtn = document.getElementById('searchClearBtn');
    if (clearBtn) clearBtn.hidden = !this.value.length;
    renderSearchSuggest();
    if (q.length >= 2) {
      state.searchTimeout = setTimeout(api.doSearch, 300);
    } else if (q.length === 0) {
      closeSearchSuggest();
      if (document.getElementById('allItems').classList.contains('active')) { api.loadAllItems(true); return; }
      var activeItem = document.querySelector('.sidebar-item.active');
      if (activeItem) {
        var folderNode = activeItem.closest('.folder-node');
        if (folderNode && folderNode.dataset.folderId) {
          api.loadFolderItems(folderNode.dataset.folderId);
          return;
        }
      }
      if (state.currentTagName) { api.loadTagItems(state.currentTagName); return; }
      if (document.getElementById('recent7').classList.contains('active')) { api.loadRecentItems(7); return; }
      if (document.getElementById('recent30').classList.contains('active')) { api.loadRecentItems(30); return; }
      api.loadAllItems(true);
    }
  };
  var searchClearBtn = document.getElementById('searchClearBtn');
  if (searchClearBtn) {
    searchClearBtn.onclick = function() {
      var input = document.getElementById('searchInput');
      if (!input) return;
      input.value = '';
      this.hidden = true;
      input.dispatchEvent(new Event('input'));
      input.focus();
    };
  }
  document.getElementById('searchInput').onfocus = function() {
    if (document.querySelector('.search-box .reference-chip')) {
      closeSearchSuggest();
      return;
    }
    renderSearchSuggest();
  };
  document.body.addEventListener('mousedown', function(e) {
    if (e.target.closest('.search-box')) return;
    closeSearchSuggest();
  });
  document.body.addEventListener('click', function(e) {
    var row = e.target.closest('.search-suggest-item');
    if (!row) return;
    var suggest = document.getElementById('searchSuggest');
    var items = suggest && suggest._items ? suggest._items : [];
    var idx = Number(row.dataset.suggestIndex || -1);
    if (items[idx]) runSearchSuggest(items[idx]);
  });

  // View toggle & Eagle desktop controls
  document.getElementById('viewGrid').onclick = function() {
    if (state.viewMode === 'grid') return;
    interactionModule.setViewMode('grid');
    if (state.currentItems.length || state.currentSubfolders.length) render.renderContent();
  };
  var viewJustifiedBtn = document.getElementById('viewJustified');
  if (viewJustifiedBtn) {
    viewJustifiedBtn.onclick = function() {
      if (state.viewMode === 'justified') return;
      interactionModule.setViewMode('justified');
      if (state.currentItems.length || state.currentSubfolders.length) render.renderContent();
    };
  }
  document.getElementById('viewList').onclick = function() {
    if (state.viewMode === 'list') return;
    interactionModule.setViewMode('list');
    if (state.currentItems.length || state.currentSubfolders.length) render.renderContent();
  };
  var densitySlider = document.getElementById('densitySlider');
  if (densitySlider) {
    densitySlider.oninput = function() {
      setCanvasDensity(this.value);
    };
  }
  var cardInfoToggle = document.getElementById('cardInfoToggle');
  if (cardInfoToggle) {
    cardInfoToggle.onclick = function() {
      toggleCardInfo();
    };
  }
  var inspectorToggleBtn = document.getElementById('inspectorToggleBtn');
  if (inspectorToggleBtn) {
    inspectorToggleBtn.onclick = function() {
      if (render.toggleInspectorPanel) render.toggleInspectorPanel();
    };
  }
  var sidebarReloadBtn = document.getElementById('sidebarReloadBtn');
  if (sidebarReloadBtn) {
    sidebarReloadBtn.onclick = async function() {
      if (sidebarReloadBtn.disabled) return;
      sidebarReloadBtn.disabled = true;
      sidebarReloadBtn.classList.add('is-spinning');
      try {
        await api.reloadLibrary();
        if (window.showToast) window.showToast('资料库索引已刷新', 'success');
      } catch (err) {
        if (window.showToast) window.showToast('刷新索引失败', 'error');
      } finally {
        sidebarReloadBtn.disabled = false;
        sidebarReloadBtn.classList.remove('is-spinning');
      }
    };
  }

  // Theme switcher (three themes, top-right)
  document.querySelectorAll('.theme-swatch').forEach(function(btn) {
    btn.onclick = function() { setTheme(btn.dataset.themeName); };
  });

  // Language switcher
  var langBtn = document.getElementById('langBtn');
  if (langBtn) {
    langBtn.onclick = function() {
      var newLang = getLang() === 'zh' ? 'en' : 'zh';
      setLang(newLang);
      try { localStorage.setItem('eagle-viewer-lang-explicit', '1'); } catch (e) {}
      applyStaticI18n();
syncCustomSelectLabels();
      if (EagleViewer.modules.render && EagleViewer.modules.render.updateMobileWorkbar) {
        EagleViewer.modules.render.updateMobileWorkbar();
      }
      // Update toolbar buttons with data-i18n-title
      document.querySelectorAll('[data-i18n-title]').forEach(function(el) {
        el.setAttribute('title', t(el.getAttribute('data-i18n-title')));
      });
      // Re-apply theme aria-labels
      document.querySelectorAll('.theme-swatch').forEach(function(btn) {
        btn.setAttribute('aria-label', t('theme_' + btn.dataset.themeName));
      });
    };
  }

  // Export
  var copyCurrentViewBtn = document.getElementById('copyCurrentViewBtn');
  if (copyCurrentViewBtn) copyCurrentViewBtn.onclick = function() { copyCurrentViewLink(copyCurrentViewBtn); };
  document.querySelectorAll('[data-close-panel]').forEach(function(btn) {
    btn.onclick = function() { closePanel(btn.dataset.closePanel); };
  });
  document.body.addEventListener('click', function(e) {
    var btn = e.target.closest('.btn-share-link');
    if (!btn) return;
    var item = findCurrentItem(btn.dataset.id);
    shareItemLink(item, btn);
  });
  document.body.addEventListener('click', function(e) {
    var btn = e.target.closest('.btn-share-file');
    if (!btn) return;
    var item = findCurrentItem(btn.dataset.id);
    shareItemFile(item, btn);
  });
  document.body.addEventListener('click', function(e) {
    var btn = e.target.closest('.btn-copy-info');
    if (!btn) return;
    var item = findCurrentItem(btn.dataset.id);
    copyItemInfo(item, btn);
  });
  document.body.addEventListener('click', function(e) {
    var btn = e.target.closest('.btn-copy-reference');
    if (!btn) return;
    var item = findCurrentItem(btn.dataset.id);
    copyItemReference(item, btn.dataset.refFormat || 'markdown', btn);
  });
  document.body.addEventListener('click', function(e) {
    var btn = e.target.closest('.btn-download-original');
    if (!btn) return;
    var item = findCurrentItem(btn.dataset.id);
    runItemAction(item, 'download', btn);
  });
  document.body.addEventListener('click', function(e) {
    var btn = e.target.closest('[data-mobile-workbar-action]');
    if (!btn) return;
    var action = btn.dataset.mobileWorkbarAction;
    if (action === 'back') {
      navigateBackInApp();
    } else if (action === 'select') {
      var active = document.body.classList.contains('touch-select-mode') || state.selectedIds.size > 0;
      if (window._setTouchSelectMode) window._setTouchSelectMode(!active);
    } else if (action === 'search' && window._openMobileSearchSheet) {
      window._openMobileSearchSheet();
    } else if (action === 'more') {
      openPrefsModal('general');
    } else if (action === 'share') {
      shareCurrentViewLink(btn);
    }
  });
  document.body.addEventListener('click', function(e) {
    var btn = e.target.closest('[data-list-mobile-action]');
    if (!btn) return;
    e.preventDefault();
    e.stopPropagation();
    var item = findCurrentItem(btn.dataset.id);
    if (!item) return;
    var action = btn.dataset.listMobileAction;
    if (action === 'preview') {
      var fileUrl = API + '/api/items/' + item.id + '/file';
      if (isItemPreviewable(item)) render.previewItem(item, fileUrl);
      else window.open(fileUrl, '_blank');
    } else if (action === 'inspect') {
      render.openInspector(item);
    } else if (action === 'select') {
      if (render.toggleSelect) render.toggleSelect(item.id);
    }
  });
  document.body.addEventListener('click', function(e) {
    var btn = e.target.closest('[data-inspector-related]');
    if (!btn) return;
    var action = btn.dataset.inspectorRelated;
    var search = document.getElementById('searchInput');
    if (search) search.value = '';
    clearAllActive();
    render.closeInspector();
    if (action === 'ext') {
      var query = btn.dataset.query || '';
      state.listType = 'all';
      state.advancedFilters = { ext: normalizeFilterExt(query) };
      if (search) search.value = query;
      syncToolbarSelects();
      syncFilterForm();
      api.loadAllItems(true);
      return;
    }
    var type = btn.dataset.type || 'all';
    state.listType = type;
    state.advancedFilters = {};
    if (action === 'shape') {
      state.advancedFilters = { shape: btn.dataset.shape || '' };
    } else if (action === 'min-dimensions') {
      state.advancedFilters = {
        min_width: Number(btn.dataset.minWidth || 0) || '',
        min_height: Number(btn.dataset.minHeight || 0) || ''
      };
    }
    syncToolbarSelects();
    syncFilterForm();
    api.loadAllItems(true);
  });
  document.body.addEventListener('click', function(e) {
    var btn = e.target.closest('[data-source-domain]');
    if (!btn) return;
    e.preventDefault();
    e.stopPropagation();
    openSourceDomainView(btn.dataset.sourceDomain || '');
  });
  document.body.addEventListener('click', function(e) {
    var cardAction = e.target.closest('[data-card-action]');
    if (cardAction) {
      e.preventDefault();
      e.stopPropagation();
      var action = cardAction.dataset.cardAction;
      var itemId = cardAction.dataset.id;
      var item = state.currentItems.find(function(it) { return it.id === itemId; }) ||
        (state.inspectorItem && state.inspectorItem.id === itemId ? state.inspectorItem : null);
      if (!item) return;
      if (action === 'inspect') {
        if (!state.selectedIds.size) render.openInspector(item);
        return;
      }
      if (action === 'preview') {
        if (state.selectedIds.size) return;
        var fileUrl = API + '/api/items/' + itemId + '/file';
        if (isItemPreviewable(item)) render.previewItem(item, fileUrl);
        else window.open(fileUrl, '_blank');
      }
      return;
    }
  });
  document.body.addEventListener('click', function(e) {
    var folderBtn = e.target.closest('[data-inspector-folder]');
    if (!folderBtn) return;
    e.preventDefault();
    e.stopPropagation();
    var folderId = folderBtn.dataset.inspectorFolder;
    if (!folderId) return;
    openFolderAndFocus(folderId, folderBtn.dataset.itemFocusId || '');
  });
  document.body.addEventListener('click', function(e) {
    var folderBtn = e.target.closest('[data-item-folder]');
    if (!folderBtn) return;
    e.preventDefault();
    e.stopPropagation();
    var folderId = folderBtn.dataset.itemFolder;
    if (!folderId) return;
    openFolderAndFocus(folderId, folderBtn.dataset.itemFocusId || '');
  });
  document.body.addEventListener('click', function(e) {
    var folderBtn = e.target.closest('[data-preview-folder]');
    if (!folderBtn) return;
    e.preventDefault();
    e.stopPropagation();
    var folderId = folderBtn.dataset.previewFolder;
    if (!folderId) return;
    var overlay = folderBtn.closest('.preview-overlay');
    if (overlay && overlay.dataset) overlay.dataset.suppressReturnFocus = '1';
    if (overlay && render.closePreviewOverlay) {
      render.closePreviewOverlay(overlay);
    } else if (overlay) {
      overlay.remove();
    }
    openFolderAndFocus(folderId, folderBtn.dataset.itemFocusId || '');
  });
  document.body.addEventListener('click', function(e) {
    var sourceBtn = e.target.closest('[data-preview-source-domain]');
    if (!sourceBtn) return;
    e.preventDefault();
    e.stopPropagation();
    var domain = sourceBtn.dataset.previewSourceDomain || '';
    if (!domain) return;
    var overlay = sourceBtn.closest('.preview-overlay');
    if (overlay && overlay.dataset) overlay.dataset.suppressReturnFocus = '1';
    if (overlay && render.closePreviewOverlay) {
      render.closePreviewOverlay(overlay);
    } else if (overlay) {
      overlay.remove();
    }
    openSourceDomainView(domain);
  });
  document.body.addEventListener('click', function(e) {
    var extBtn = e.target.closest('[data-item-ext]');
    if (!extBtn) return;
    e.preventDefault();
    e.stopPropagation();
    var ext = normalizeFilterExt(extBtn.dataset.itemExt || '');
    if (!ext) return;
    state.listType = 'all';
    state.advancedFilters = Object.assign({}, state.advancedFilters || {}, { ext: ext });
    syncToolbarSelects();
    syncFilterForm();
    api.refreshCurrentView();
  });
  document.body.addEventListener('click', function(e) {
    var tagBtn = e.target.closest('[data-item-tag]');
    if (!tagBtn) return;
    e.preventDefault();
    e.stopPropagation();
    var tagName = tagBtn.dataset.itemTag;
    if (!tagName) return;
    var search = document.getElementById('searchInput');
    if (search) search.value = '';
    clearAllActive();
    render.closeInspector();
    api.loadTagItems(tagName).then(function() {
      if (render.syncActiveNavigationState) render.syncActiveNavigationState();
    });
  });
  document.body.addEventListener('click', function(e) {
    var tagBtn = e.target.closest('[data-inspector-tag]');
    if (!tagBtn) return;
    e.preventDefault();
    e.stopPropagation();
    var tagName = tagBtn.dataset.inspectorTag;
    if (!tagName) return;
    var search = document.getElementById('searchInput');
    if (search) search.value = '';
    clearAllActive();
    render.closeInspector();
    api.loadTagItems(tagName).then(function() {
      if (render.syncActiveNavigationState) render.syncActiveNavigationState();
    });
  });
  document.body.addEventListener('click', function(e) {
    var tagBtn = e.target.closest('[data-preview-tag]');
    if (!tagBtn) return;
    e.preventDefault();
    e.stopPropagation();
    var tagName = tagBtn.dataset.previewTag;
    if (!tagName) return;
    var overlay = tagBtn.closest('.preview-overlay');
    if (overlay && overlay.dataset) overlay.dataset.suppressReturnFocus = '1';
    if (overlay && render.closePreviewOverlay) {
      render.closePreviewOverlay(overlay);
    } else if (overlay) {
      overlay.remove();
    }
    var search = document.getElementById('searchInput');
    if (search) search.value = '';
    clearAllActive();
    render.closeInspector();
    api.loadTagItems(tagName).then(function() {
      if (render.syncActiveNavigationState) render.syncActiveNavigationState();
    });
  });
  document.body.addEventListener('click', function(e) {
    var crumb = e.target.closest('.content-crumb');
    if (!crumb) return;
    var search = document.getElementById('searchInput');
    if (search && !crumb.dataset.crumbSearch) search.value = '';
    clearAllActive();
    render.closeInspector();
    if (crumb.dataset.crumbFolder) {
      api.loadFolderItems(crumb.dataset.crumbFolder).then(function() {
        if (render.syncActiveNavigationState) render.syncActiveNavigationState();
      });
    } else if (crumb.dataset.crumbTag) {
      api.loadTagItems(crumb.dataset.crumbTag).then(function() {
        if (render.syncActiveNavigationState) render.syncActiveNavigationState();
      });
    } else if (crumb.dataset.crumbRecent) {
      api.loadRecentItems(Number(crumb.dataset.crumbRecent) || 7);
    } else if (crumb.dataset.crumbSearch) {
      if (search) {
        search.value = crumb.dataset.crumbSearch;
        search.focus();
      }
      api.doSearch();
    } else if (crumb.dataset.crumbAction === 'search-root') {
      if (search) {
        search.focus();
        search.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      }
    } else {
      api.loadAllItems(true);
    }
  });
  document.body.addEventListener('click', function(e) {
    var clearOne = e.target.closest('[data-clear-filter]');
    if (clearOne) {
      clearAdvancedFilter(clearOne.dataset.clearFilter);
      return;
    }
    if (e.target.closest('[data-clear-all-filters]')) {
      state.advancedFilters = {};
      syncFilterForm();
      api.refreshCurrentView();
    }
  });

  // Batch actions
  var selectAllBtn = document.getElementById('selectAllBtn');
  if (selectAllBtn) selectAllBtn.onclick = function() {
    state.currentItems.forEach(function(item) { state.selectedIds.add(item.id); });
    if (state.currentItems.length) state.lastSelectedId = state.currentItems[state.currentItems.length - 1].id;
    updateBatchBar();
    updateCheckboxesInView();
  };
  var invertSelectBtn = document.getElementById('invertSelectBtn');
  if (invertSelectBtn) invertSelectBtn.onclick = function() { invertSelection(); };
  var clearSelectBtn = document.getElementById('clearSelectBtn');
  if (clearSelectBtn) clearSelectBtn.onclick = function() {
    state.selectedIds.clear();
    state.lastFocusedItemId = '';
    state.lastSelectedId = '';
    if (window._setTouchSelectMode) window._setTouchSelectMode(false);
    updateBatchBar();
    updateCheckboxesInView();
  };
  var batchCopyLinksBtn = document.getElementById('batchCopyLinksBtn');
  if (batchCopyLinksBtn) batchCopyLinksBtn.onclick = function() {
    copySelectedLinks(this);
  };

  // Inspector close
  document.getElementById('inspectorPrev').onclick = function() { navigateInspector(-1); };
  document.getElementById('inspectorNext').onclick = function() { navigateInspector(1); };
  document.getElementById('inspectorClose').onclick = render.closeInspector;
  var inspectorMobileBackdrop = document.getElementById('inspectorMobileBackdrop');
  if (inspectorMobileBackdrop) inspectorMobileBackdrop.onclick = render.closeInspector;

  // Toolbar sort/filter selects
  ['sortSelect', 'sortDirSelect', 'typeSelect'].forEach(function(id) {
    var el = document.getElementById(id);
    if (!el) return;
    if (id === 'sortSelect') el.onchange = function() { onSortChange(this.value); };
    else if (id === 'sortDirSelect') el.onchange = function() { onDirChange(this.value); };
    else if (id === 'typeSelect') el.onchange = function() { onTypeChange(this.value); };
  });
  document.getElementById('ctSortSelect').onchange = function() { onSortChange(this.value); };
  document.getElementById('ctSortDirSelect').onchange = function() { onDirChange(this.value); };
  document.getElementById('ctTypeSelect').onchange = function() { onTypeChange(this.value); };
  setupToolbarDropdowns();
  document.querySelectorAll('.quick-filter').forEach(function(btn) {
    btn.onclick = function() { onTypeChange(btn.dataset.type || 'all'); };
  });
  // Hash change
  window.addEventListener('hashchange', async function() {
    if (applyStateFromUrl() && state.currentView) {
      if (state.inspectorItem && (!state.pendingItemId || state.inspectorItem.id !== state.pendingItemId)) render.closeInspector();
      syncFilterForm();
      syncToolbarSelects();
      await api.refreshCurrentView();
      await restorePendingInspector();
      await runPendingLaunchAction();
    }
  });

  // Back / Forward buttons in content sub-header
  var navBackBtn = document.getElementById('navBackBtn');
  var navForwardBtn = document.getElementById('navForwardBtn');
  if (navBackBtn) navBackBtn.onclick = function() { history.back(); };
  if (navForwardBtn) navForwardBtn.onclick = function() { history.forward(); };

  // Eagle Main Menu (Hamburger dropdown)
  setupEagleMainMenu();
  // Eagle Filter Bar & Dual-Pane Popover
  setupEagleFilterBar();
  // Eagle Simplified Preferences Modal
  setupPrefsModal();

  syncFilterForm();
}

function syncEagleMainMenuChecks() {
  var menu = document.getElementById('eagleMainMenu');
  if (!menu) return;
  var theme = currentThemeName();
  var sidebarVisible = !document.getElementById('sidebarWrap').classList.contains('hidden');
  var inspectorOpen = document.getElementById('inspector').classList.contains('open');
  var cardInfoVisible = !document.body.classList.contains('hide-card-details');
  var checks = {
    'view-grid': state.viewMode === 'grid',
    'view-justified': state.viewMode === 'justified',
    'view-list': state.viewMode === 'list',
    'card-info': cardInfoVisible,
    'sidebar': sidebarVisible,
    'inspector': inspectorOpen,
    'filterbar': !!state.filterBarOpen,
    'theme-dark': theme === 'dark',
    'theme-light': theme === 'light'
  };
  Object.keys(checks).forEach(function(key) {
    var span = menu.querySelector('[data-em-check="' + key + '"]');
    if (span) span.innerHTML = checks[key] ? iconCheck() : '';
  });
}

function setupEagleMainMenu() {
  var btn = document.getElementById('eagleMenuBtn');
  var menu = document.getElementById('eagleMainMenu');
  if (!btn || !menu) return;
  btn.onclick = function(e) {
    e.stopPropagation();
    var opening = menu.hidden;
    if (opening) syncEagleMainMenuChecks();
    menu.hidden = !opening;
    btn.setAttribute('aria-expanded', opening ? 'true' : 'false');
    btn.classList.toggle('active', opening);
  };
  menu.onclick = async function(e) {
    var item = e.target.closest('[data-eagle-menu]');
    if (!item) return;
    var action = item.dataset.eagleMenu;
    menu.hidden = true;
    btn.setAttribute('aria-expanded', 'false');
    btn.classList.remove('active');
    if (action === 'view-grid') { setViewMode('grid'); if (state.currentItems.length || state.currentSubfolders.length) render.renderContent(); }
    else if (action === 'view-justified') { setViewMode('justified'); if (state.currentItems.length || state.currentSubfolders.length) render.renderContent(); }
    else if (action === 'view-list') { setViewMode('list'); if (state.currentItems.length || state.currentSubfolders.length) render.renderContent(); }
    else if (action === 'toggle-card-info') toggleCardInfo();
    else if (action === 'toggle-sidebar') toggleSidebarVisibility();
    else if (action === 'toggle-inspector') { if (render.toggleInspectorPanel) render.toggleInspectorPanel(); }
    else if (action === 'toggle-filterbar') toggleEagleFilterBar();
    else if (action === 'reload-vault') {
      try {
        await api.reloadLibrary();
        if (window.showToast) window.showToast('资料库索引已刷新', 'success');
      } catch (err) {
        if (window.showToast) window.showToast('刷新索引失败', 'error');
      }
    }
    else if (action === 'theme-dark') setTheme('dark');
    else if (action === 'theme-light') setTheme('light');
    else if (action === 'toggle-lang') {
      var lb = document.getElementById('langBtn');
      if (lb) lb.click();
    }
    else if (action === 'open-prefs') openPrefsModal();
  };
  document.addEventListener('click', function(e) {
    if (!menu.hidden && !e.target.closest('#eagleMenuWrap')) {
      menu.hidden = true;
      btn.setAttribute('aria-expanded', 'false');
      btn.classList.remove('active');
    }
  });
}

var activeEfMenuKind = '';
var activeEfScope = 'all';

function setEagleFilterBarOpen(open) {
  state.filterBarOpen = !!open;
  var bar = document.getElementById('eagleFilterBar');
  var btn = document.getElementById('filterToggleBtn');
  if (bar) bar.hidden = !state.filterBarOpen;
  if (btn) {
    btn.classList.toggle('active', state.filterBarOpen);
    btn.setAttribute('aria-pressed', state.filterBarOpen ? 'true' : 'false');
  }
  if (!state.filterBarOpen) {
    var pop = document.getElementById('eagleFilterPopover');
    if (pop) pop.hidden = true;
  }
  try { localStorage.setItem('eagle-viewer-filterbar-open', String(state.filterBarOpen)); } catch (e) {}
}

function toggleEagleFilterBar() {
  setEagleFilterBarOpen(!state.filterBarOpen);
}

function buildFilterOptionsForKind(kind) {
  var items = state.currentItems || [];
  var counts = {};
  if (kind === 'tags') {
    var untaggedCount = 0;
    items.forEach(function(it) {
      if (!it.tags || !it.tags.length) untaggedCount += 1;
      (it.tags || []).forEach(function(t) { counts[t] = (counts[t] || 0) + 1; });
    });
    var list = Object.keys(counts).sort(function(a, b) { return counts[b] - counts[a] || a.localeCompare(b); }).map(function(name) {
      return { value: name, label: name, count: counts[name] };
    });
    if (untaggedCount > 0) list.unshift({ value: '__untagged__', label: '未标签', count: untaggedCount });
    return list;
  }
  if (kind === 'shapes') {
    var shapeMap = { landscape: '横图', portrait: '竖图', square: '方图' };
    items.forEach(function(it) {
      var s = typeof getItemShapeKind === 'function' ? getItemShapeKind(it) : '';
      if (s) counts[s] = (counts[s] || 0) + 1;
    });
    return ['landscape', 'portrait', 'square'].filter(function(k) { return counts[k]; }).map(function(k) {
      return { value: k, label: shapeMap[k], count: counts[k] };
    });
  }
  if (kind === 'exts') {
    items.forEach(function(it) {
      var ext = String(it.ext || '').toLowerCase();
      if (ext) counts[ext] = (counts[ext] || 0) + 1;
    });
    return Object.keys(counts).sort(function(a, b) { return counts[b] - counts[a]; }).map(function(ext) {
      return { value: ext, label: ext.toUpperCase(), count: counts[ext] };
    });
  }
  if (kind === 'domains') {
    items.forEach(function(it) {
      var d = (typeof getItemSourceDomain === 'function' ? getItemSourceDomain(it) : '') || '__none__';
      counts[d] = (counts[d] || 0) + 1;
    });
    return Object.keys(counts).sort(function(a, b) { return counts[b] - counts[a]; }).map(function(d) {
      return { value: d, label: d === '__none__' ? '无来源' : d, count: counts[d] };
    });
  }
  return [];
}

function renderEagleFilterPopoverList() {
  var listEl = document.getElementById('efPopList');
  var searchEl = document.getElementById('efPopSearchInput');
  var totalEl = document.getElementById('efPopTotalCount');
  var selCountEl = document.getElementById('efPopSelectedCount');
  if (!listEl || !activeEfMenuKind) return;
  var options = buildFilterOptionsForKind(activeEfMenuKind);
  var selected = (state.uiFilters && state.uiFilters[activeEfMenuKind]) || [];
  if (totalEl) totalEl.textContent = String(options.length);
  if (selCountEl) selCountEl.textContent = String(selected.length);
  var q = ((searchEl && searchEl.value) || '').trim().toLowerCase();
  var visible = options.filter(function(opt) {
    if (activeEfScope === 'selected' && selected.indexOf(opt.value) < 0) return false;
    if (q && opt.label.toLowerCase().indexOf(q) < 0) return false;
    return true;
  });
  if (!visible.length) {
    listEl.innerHTML = '<div class="ef-pop-empty">没有匹配的筛选项</div>';
    return;
  }
  listEl.innerHTML = visible.map(function(opt) {
    var checked = selected.indexOf(opt.value) >= 0;
    return '<button type="button" class="ef-pop-row' + (checked ? ' is-selected' : '') + '" data-ef-value="' + escapeHtml(opt.value) + '">' +
      '<span class="ef-pop-cb">' + (checked ? iconCheck() : '') + '</span>' +
      '<span class="ef-pop-label">' + escapeHtml(opt.label) + '</span>' +
      '<span class="ef-pop-num">' + opt.count + '</span>' +
    '</button>';
  }).join('');
}

function updateEagleFilterBarUI() {
  var f = state.uiFilters || { tags: [], shapes: [], exts: [], domains: [] };
  var totalActive = 0;
  ['tags', 'shapes', 'exts', 'domains'].forEach(function(kind) {
    var count = (f[kind] || []).length;
    totalActive += count;
    var badge = document.querySelector('[data-ef-count="' + kind + '"]');
    var pill = document.querySelector('.ef-pill[data-ef-menu="' + kind + '"]');
    if (badge) {
      badge.hidden = !count;
      badge.textContent = String(count);
    }
    if (pill) pill.classList.toggle('has-selection', count > 0);
  });
  var activeList = document.getElementById('efActiveList');
  var clearAllBtn = document.getElementById('efClearAllBtn');
  if (activeList) {
    var labels = { tags: '标签', shapes: '形状', exts: '格式', domains: '来源' };
    var shapeNames = { landscape: '横图', portrait: '竖图', square: '方图' };
    var chips = [];
    ['tags', 'shapes', 'exts', 'domains'].forEach(function(kind) {
      (f[kind] || []).forEach(function(val) {
        var display = val === '__untagged__' ? '未标签' : val === '__none__' ? '无来源' : (kind === 'shapes' ? (shapeNames[val] || val) : kind === 'exts' ? val.toUpperCase() : val);
        chips.push('<button type="button" class="ef-active-chip" data-ef-remove-kind="' + kind + '" data-ef-remove-val="' + escapeHtml(val) + '"><span>' + labels[kind] + ':</span><strong>' + escapeHtml(display) + '</strong>' + iconClose() + '</button>');
      });
    });
    activeList.innerHTML = chips.join('');
  }
  if (clearAllBtn) clearAllBtn.hidden = totalActive === 0;
}

function setupEagleFilterBar() {
  var iconTagEl = document.getElementById('efIconTag'); if (iconTagEl) iconTagEl.innerHTML = iconTag();
  var iconShapeEl = document.getElementById('efIconShape'); if (iconShapeEl) iconShapeEl.innerHTML = iconShape();
  var iconExtEl = document.getElementById('efIconExt'); if (iconExtEl) iconExtEl.innerHTML = iconFile();
  var iconDomainEl = document.getElementById('efIconDomain'); if (iconDomainEl) iconDomainEl.innerHTML = iconGlobe();
  var popSearchIcon = document.getElementById('efPopSearchIcon'); if (popSearchIcon) popSearchIcon.innerHTML = iconSearch();

  var toggleBtn = document.getElementById('filterToggleBtn');
  if (toggleBtn) toggleBtn.onclick = toggleEagleFilterBar;

  var pop = document.getElementById('eagleFilterPopover');
  var bar = document.getElementById('eagleFilterBar');
  var searchEl = document.getElementById('efPopSearchInput');
  var listEl = document.getElementById('efPopList');
  var clearPopBtn = document.getElementById('efPopClearBtn');
  var clearAllBtn = document.getElementById('efClearAllBtn');

  if (bar) {
    bar.onclick = function(e) {
      var pill = e.target.closest('.ef-pill[data-ef-menu]');
      if (pill && pop) {
        var ctPop = document.getElementById('ctSelectPopover');
        if (ctPop && !ctPop.hidden) ctPop.hidden = true;
        var kind = pill.dataset.efMenu;
        if (!pop.hidden && activeEfMenuKind === kind) {
          pop.hidden = true;
          return;
        }
        activeEfMenuKind = kind;
        activeEfScope = 'all';
        if (searchEl) searchEl.value = '';
        pop.querySelectorAll('.ef-pop-scope').forEach(function(s) { s.classList.toggle('active', s.dataset.efScope === 'all'); });
        renderEagleFilterPopoverList();
        var mainRect = document.getElementById('mainArea').getBoundingClientRect();
        var pillRect = pill.getBoundingClientRect();
        pop.style.left = Math.max(12, Math.min(mainRect.width - 392, pillRect.left - mainRect.left)) + 'px';
        pop.style.top = (pillRect.bottom - mainRect.top + 6) + 'px';
        pop.hidden = false;
        if (searchEl) setTimeout(function() { searchEl.focus(); }, 30);
        return;
      }
      var rmChip = e.target.closest('[data-ef-remove-kind]');
      if (rmChip) {
        var rk = rmChip.dataset.efRemoveKind;
        var rv = rmChip.dataset.efRemoveVal;
        var arr = (state.uiFilters[rk] || []).filter(function(v) { return v !== rv; });
        state.uiFilters[rk] = arr;
        updateEagleFilterBarUI();
        render.renderContent();
      }
    };
  }
  if (pop) {
    pop.querySelectorAll('.ef-pop-scope').forEach(function(btn) {
      btn.onclick = function() {
        activeEfScope = btn.dataset.efScope || 'all';
        pop.querySelectorAll('.ef-pop-scope').forEach(function(b) { b.classList.toggle('active', b === btn); });
        renderEagleFilterPopoverList();
      };
    });
  }
  if (searchEl) searchEl.oninput = renderEagleFilterPopoverList;
  if (listEl) {
    listEl.onclick = function(e) {
      var row = e.target.closest('.ef-pop-row[data-ef-value]');
      if (!row || !activeEfMenuKind) return;
      var val = row.dataset.efValue;
      var arr = (state.uiFilters[activeEfMenuKind] || []).slice();
      var idx = arr.indexOf(val);
      if (idx >= 0) arr.splice(idx, 1);
      else arr.push(val);
      state.uiFilters[activeEfMenuKind] = arr;
      renderEagleFilterPopoverList();
      updateEagleFilterBarUI();
      render.renderContent();
    };
  }
  if (clearPopBtn) {
    clearPopBtn.onclick = function() {
      if (!activeEfMenuKind) return;
      state.uiFilters[activeEfMenuKind] = [];
      renderEagleFilterPopoverList();
      updateEagleFilterBarUI();
      render.renderContent();
    };
  }
  if (clearAllBtn) {
    clearAllBtn.onclick = function() {
      state.uiFilters = { tags: [], shapes: [], exts: [], domains: [] };
      if (pop && !pop.hidden) renderEagleFilterPopoverList();
      updateEagleFilterBarUI();
      render.renderContent();
    };
  }
  document.addEventListener('click', function(e) {
    if (pop && !pop.hidden && !e.target.closest('#eagleFilterPopover') && !e.target.closest('.ef-pill')) {
      pop.hidden = true;
    }
  });
}

function syncPrefsModalUI() {
  var modal = document.getElementById('prefsModal');
  if (!modal) return;
  var prefs = EagleViewer.prefs.get();
  var theme = currentThemeName();
  var lang = getLang();
  modal.querySelectorAll('[data-pref-theme]').forEach(function(b) { b.classList.toggle('active', b.dataset.prefTheme === theme); });
  modal.querySelectorAll('[data-pref-lang]').forEach(function(b) { b.classList.toggle('active', b.dataset.prefLang === lang); });
  modal.querySelectorAll('[data-pref-view]').forEach(function(b) { b.classList.toggle('active', b.dataset.prefView === state.viewMode); });
  modal.querySelectorAll('[data-pref-backdrop]').forEach(function(b) { b.classList.toggle('active', b.dataset.prefBackdrop === (prefs.previewBackdrop || 'dark')); });
  modal.querySelectorAll('[data-pref-zoom]').forEach(function(b) { b.classList.toggle('active', b.dataset.prefZoom === (prefs.previewInitialZoom || 'fit')); });

  var el;
  el = document.getElementById('prefDefaultInspector'); if (el) el.checked = prefs.defaultInspectorOpen !== false;
  el = document.getElementById('prefDefaultFilterBar'); if (el) el.checked = !!prefs.defaultFilterBarOpen;
  el = document.getElementById('prefShowCardDetails'); if (el) el.checked = !document.body.classList.contains('hide-card-details');
  el = document.getElementById('prefShowCardMeta'); if (el) el.checked = prefs.showCardMeta !== false;
  el = document.getElementById('prefShowSubfolders'); if (el) el.checked = prefs.showSubfoldersAbove !== false;
  el = document.getElementById('prefDensityRange'); if (el) el.value = String(gridDensity);
  el = document.getElementById('prefDensityLabel'); if (el) el.textContent = gridDensity + 'px';
  el = document.getElementById('prefClickBehavior'); if (el) el.value = prefs.clickBehavior || 'inspect';
  el = document.getElementById('prefHoverPreview'); if (el) el.checked = !!prefs.hoverPreview;
}

function openPrefsModal(tabName) {
  var modal = document.getElementById('prefsModal');
  if (!modal) return;
  syncPrefsModalUI();
  if (tabName) {
    var navBtn = modal.querySelector('.prefs-nav-item[data-prefs-tab="' + tabName + '"]');
    if (navBtn) navBtn.click();
  }
  modal.hidden = false;
  if (window.innerWidth <= 768) setMobileTabActive('mobileMoreBtn');
  if (typeof checkRemoteStatus === 'function') checkRemoteStatus({ reload: false, quietStrip: true });
}

function closePrefsModal() {
  var modal = document.getElementById('prefsModal');
  if (modal) modal.hidden = true;
  if (window.innerWidth <= 768) syncMobileTabbar();
}

function applyCardMetaPreference() {
  var prefs = EagleViewer.prefs.get();
  document.body.classList.toggle('hide-card-meta', prefs.showCardMeta === false);
}

function setupPrefsModal() {
  var openBtn = document.getElementById('prefsOpenBtn');
  var closeBtn = document.getElementById('prefsCloseBtn');
  var modal = document.getElementById('prefsModal');
  if (closeBtn) closeBtn.innerHTML = iconClose();
  if (openBtn) openBtn.onclick = function() { openPrefsModal(); };
  if (closeBtn) closeBtn.onclick = closePrefsModal;
  if (!modal) return;
  var remoteRefreshBtn = document.getElementById('mobileRemoteRefresh');
  if (remoteRefreshBtn) {
    remoteRefreshBtn.onclick = function() {
      if (typeof checkRemoteStatus === 'function') {
        checkRemoteStatus({ reload: true, quietStrip: true, message: '正在刷新权限与连接…' });
      }
    };
  }
  modal.onclick = function(e) { if (e.target === modal) closePrefsModal(); };

  var sectionTitles = { general: '常用', manage: '素材管理', gallery: '画廊与布局', preview: '预览设置', shortcuts: '快捷键' };
  modal.querySelectorAll('.prefs-nav-item').forEach(function(btn) {
    btn.onclick = function() {
      var tab = btn.dataset.prefsTab;
      modal.querySelectorAll('.prefs-nav-item').forEach(function(b) { b.classList.toggle('active', b === btn); });
      modal.querySelectorAll('.prefs-pane').forEach(function(p) { p.classList.toggle('active', p.dataset.prefsPane === tab); });
      var titleEl = document.getElementById('prefsSectionTitle');
      if (titleEl) titleEl.textContent = sectionTitles[tab] || '偏好设置';
    };
  });

  modal.querySelectorAll('[data-pref-theme]').forEach(function(btn) {
    btn.onclick = function() { setTheme(btn.dataset.prefTheme); syncPrefsModalUI(); };
  });
  modal.querySelectorAll('[data-pref-lang]').forEach(function(btn) {
    btn.onclick = function() {
      setLang(btn.dataset.prefLang);
      try { localStorage.setItem('eagle-viewer-lang-explicit', '1'); } catch (e) {}
      applyStaticI18n();
syncCustomSelectLabels();
      if (EagleViewer.modules.render && EagleViewer.modules.render.updateMobileWorkbar) EagleViewer.modules.render.updateMobileWorkbar();
      syncPrefsModalUI();
    };
  });
  modal.querySelectorAll('[data-pref-view]').forEach(function(btn) {
    btn.onclick = function() {
      setViewMode(btn.dataset.prefView);
      if (state.currentItems.length || state.currentSubfolders.length) render.renderContent();
      syncPrefsModalUI();
    };
  });
  modal.querySelectorAll('[data-pref-backdrop]').forEach(function(btn) {
    btn.onclick = function() { EagleViewer.prefs.save({ previewBackdrop: btn.dataset.prefBackdrop }); syncPrefsModalUI(); };
  });
  modal.querySelectorAll('[data-pref-zoom]').forEach(function(btn) {
    btn.onclick = function() { EagleViewer.prefs.save({ previewInitialZoom: btn.dataset.prefZoom }); syncPrefsModalUI(); };
  });

  var bindChk = function(id, onChange) {
    var el = document.getElementById(id);
    if (el) el.onchange = function() { onChange(this.checked); };
  };
  bindChk('prefDefaultInspector', function(v) { EagleViewer.prefs.save({ defaultInspectorOpen: v }); });
  bindChk('prefDefaultFilterBar', function(v) { EagleViewer.prefs.save({ defaultFilterBarOpen: v }); setEagleFilterBarOpen(v); });
  bindChk('prefShowCardDetails', function(v) { applyCardInfoState(!v); try { localStorage.setItem(hideCardDetailsStorageKey, String(!v)); } catch (e) {} if (render && render.refreshMasonryLayout) render.refreshMasonryLayout(); });
  bindChk('prefShowCardMeta', function(v) { EagleViewer.prefs.save({ showCardMeta: v }); applyCardMetaPreference(); if (render && render.refreshMasonryLayout) render.refreshMasonryLayout(); });
  bindChk('prefShowSubfolders', function(v) { EagleViewer.prefs.save({ showSubfoldersAbove: v }); if (state.currentItems.length || state.currentSubfolders.length) render.renderContent(); });
  bindChk('prefHoverPreview', function(v) { EagleViewer.prefs.save({ hoverPreview: v }); });

  var densityRange = document.getElementById('prefDensityRange');
  if (densityRange) {
    densityRange.oninput = function() {
      setCanvasDensity(this.value);
      var lbl = document.getElementById('prefDensityLabel');
      if (lbl) lbl.textContent = gridDensity + 'px';
    };
  }
  var clickSel = document.getElementById('prefClickBehavior');
  if (clickSel) {
    clickSel.onchange = function() { EagleViewer.prefs.save({ clickBehavior: this.value }); };
  }
}

Object.assign(interactionModule, {
  setTheme: setTheme,
  loadLocalData: loadLocalData,
  loadCardInfoPreference: loadCardInfoPreference,
  toggleCardInfo: toggleCardInfo,
  setViewMode: setViewMode,
  openPrefsModal: openPrefsModal,
  closePrefsModal: closePrefsModal,
  updateEagleFilterBarUI: updateEagleFilterBarUI,
  setEagleFilterBarOpen: setEagleFilterBarOpen,
  applyCardMetaPreference: applyCardMetaPreference,
  setupKeyboard: setupKeyboard,
  setupSidebarResize: setupSidebarResize,
  setupSidebarToggle: setupSidebarToggle,
  setupMobileMenu: setupMobileMenu,
  setupMobileSearchSheet: setupMobileSearchSheet,
  setupMobileMoreSheet: setupMobileMoreSheet,
  updateMobileRemoteCard: updateMobileRemoteCard,
  checkRemoteStatus: checkRemoteStatus,
  setupRemoteStatusStrip: setupRemoteStatusStrip,
  setupLibraryChangeMonitor: setupLibraryChangeMonitor,
  setupInstallCoach: setupInstallCoach,
  setupMobilePullRefresh: setupMobilePullRefresh,
  setupMobileQuickActions: setupMobileQuickActions,
  setupCopyHandler: setupCopyHandler,
  syncFilterForm: syncFilterForm,
  syncToolbarSelects: syncToolbarSelects,
  syncMobileTabbar: syncMobileTabbar,
  openPanel: openPanel,
  runPendingLaunchAction: runPendingLaunchAction,
  restorePendingInspector: restorePendingInspector,
  bindEvents: bindEvents
});
