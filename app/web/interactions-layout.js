'use strict';

// ===== View mode =====
function setViewMode(mode, skipPersist) {
  if (['grid', 'justified', 'list'].indexOf(mode) < 0) mode = 'grid';
  state.viewMode = mode;
  if (!skipPersist) {
    try { localStorage.setItem(getViewModeStorageKey(), mode); } catch (e) {}
  }
  var gridBtn = document.getElementById('viewGrid');
  var justifiedBtn = document.getElementById('viewJustified');
  var listBtn = document.getElementById('viewList');
  if (gridBtn) gridBtn.classList.toggle('active', mode === 'grid');
  if (justifiedBtn) justifiedBtn.classList.toggle('active', mode === 'justified');
  if (listBtn) listBtn.classList.toggle('active', mode === 'list');
}

function getActiveItemCards() {
  return Array.prototype.slice.call(
    document.querySelectorAll('.card[data-item-id], .list-table tbody tr.item-row[data-item-id]')
  );
}

function getFocusedItemIndex(cards) {
  var focused = document.querySelector('.keyboard-focus[data-item-id]');
  if (focused) {
    var idx = cards.indexOf(focused);
    if (idx >= 0) return idx;
  }
  var activeId = (state.inspectorItem && state.inspectorItem.id) || state.lastFocusedItemId;
  if (activeId) {
    for (var i = 0; i < cards.length; i++) {
      if (cards[i].dataset.itemId === activeId) return i;
    }
  }
  return -1;
}

function focusCardByElement(el) {
  if (!el) return;
  var itemId = el.dataset.itemId;
  var item = (state.currentItems || []).find(function(it) { return it && it.id === itemId; });
  document.querySelectorAll('.keyboard-focus').forEach(function(n) { n.classList.remove('keyboard-focus'); });
  el.classList.add('keyboard-focus');
  el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  if (item) {
    if (render && render.rememberFocusedItem) render.rememberFocusedItem(item);
    else {
      state.lastFocusedItemId = item.id;
      state.lastFocusedItemName = item.name || item.id;
    }
    var panel = document.getElementById('inspector');
    if (panel && panel.classList.contains('open') && render && render.openInspector) {
      render.openInspector(item);
    }
  }
}

function moveFocus2D(direction) {
  var cards = getActiveItemCards();
  if (!cards.length) return;
  var curIdx = getFocusedItemIndex(cards);
  if (curIdx < 0) {
    focusCardByElement(cards[0]);
    return;
  }
  if (state.viewMode === 'list' || direction === 'left' || direction === 'right') {
    var delta = (direction === 'left' || direction === 'up') ? -1 : 1;
    var nextIdx = Math.max(0, Math.min(cards.length - 1, curIdx + delta));
    focusCardByElement(cards[nextIdx]);
    return;
  }
  // Spatial 2D Up/Down navigation for Waterfall & Justified grids
  var curRect = cards[curIdx].getBoundingClientRect();
  var curCx = curRect.left + curRect.width / 2;
  var curCy = curRect.top + curRect.height / 2;
  var bestEl = null;
  var bestScore = Infinity;
  for (var i = 0; i < cards.length; i++) {
    if (i === curIdx) continue;
    var r = cards[i].getBoundingClientRect();
    var cy = r.top + r.height / 2;
    var dy = direction === 'down' ? (cy - curCy) : (curCy - cy);
    if (dy <= 12) continue;
    var cx = r.left + r.width / 2;
    var dx = Math.abs(cx - curCx);
    var score = dy + dx * 2.2;
    if (score < bestScore) {
      bestScore = score;
      bestEl = cards[i];
    }
  }
  if (bestEl) focusCardByElement(bestEl);
}

// ===== Keyboard shortcuts =====
function setupKeyboard() {
  document.addEventListener('keydown', function(e) {
    var overlay = document.querySelector('.preview-overlay');
    if ((e.metaKey || e.ctrlKey) && e.key === ',') {
      e.preventDefault();
      if (interactionModule.openPrefsModal) interactionModule.openPrefsModal();
      return;
    }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f') {
      var searchInput = document.getElementById('searchInput');
      if (searchInput) {
        e.preventDefault();
        searchInput.focus();
        searchInput.select();
      }
      return;
    }
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'SELECT' || e.target.isContentEditable) {
      if (e.key === 'Escape') {
        var fp = document.getElementById('eagleFilterPopover');
        if (fp && !fp.hidden) {
          fp.hidden = true;
          e.target.blur();
          return;
        }
      }
      return;
    }
    if (overlay) {
      if (e.key === 'Escape' || e.key === ' ') {
        e.preventDefault();
        if (render && render.closePreviewOverlay) render.closePreviewOverlay(overlay);
      }
      return;
    }
    var prefsModal = document.getElementById('prefsModal');
    if (prefsModal && !prefsModal.hidden) {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (interactionModule.closePrefsModal) interactionModule.closePrefsModal();
      }
      return;
    }
    if (e.key === '/') {
      var search = document.getElementById('searchInput');
      if (search) {
        e.preventDefault();
        search.focus();
        search.select();
      }
      return;
    }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'a') {
      if (state.currentItems && state.currentItems.length) {
        e.preventDefault();
        state.currentItems.forEach(function(item) { state.selectedIds.add(item.id); });
        state.lastSelectedId = state.currentItems[state.currentItems.length - 1].id;
        if (render && render.updateBatchBar) render.updateBatchBar();
        if (render && render.updateCheckboxesInView) render.updateCheckboxesInView();
      }
      return;
    }
    if (e.key === 'Escape') {
      var libPop = document.getElementById('librarySwitcherPopover');
      if (libPop && !libPop.hidden) {
        libPop.hidden = true;
        var libBtn = document.getElementById('sidebarLibBtn');
        if (libBtn) libBtn.setAttribute('aria-expanded', 'false');
        e.preventDefault();
        return;
      }
      var ctPop = document.getElementById('ctSelectPopover');
      if (ctPop && !ctPop.hidden) {
        ctPop.hidden = true;
        document.querySelectorAll('.ct-select-btn.is-open').forEach(function(b) {
          b.classList.remove('is-open');
          b.setAttribute('aria-expanded', 'false');
        });
        e.preventDefault();
        return;
      }
      var filterPop = document.getElementById('eagleFilterPopover');
      if (filterPop && !filterPop.hidden) {
        filterPop.hidden = true;
        e.preventDefault();
        return;
      }
      var eagleMenu = document.getElementById('eagleMainMenu');
      if (eagleMenu && !eagleMenu.hidden) {
        eagleMenu.hidden = true;
        e.preventDefault();
        return;
      }
      if (state.selectedIds.size || document.querySelector('.card.keyboard-focus')) {
        state.lastFocusedItemId = '';
        state.selectedIds.clear();
        state.lastSelectedId = '';
        updateBatchBar();
        updateCheckboxesInView();
        e.preventDefault();
        return;
      }
      var pop = document.getElementById('appearanceMenu');
      if (pop && pop.open) {
        pop.removeAttribute('open');
        return;
      }
      if (document.getElementById('inspector').classList.contains('open')) {
        render.closeInspector();
        return;
      }
    }
    if (e.key === '1' || e.key === '2' || e.key === '3') {
      if (!e.metaKey && !e.ctrlKey && !e.altKey) {
        var modeMap = { '1': 'grid', '2': 'justified', '3': 'list' };
        setViewMode(modeMap[e.key]);
        if (state.currentItems.length || state.currentSubfolders.length) render.renderContent();
        return;
      }
    }
    if (e.key === 't' || e.key === 'T') {
      if (!e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        toggleCardInfo();
        return;
      }
    }
    if (e.key === 'i' || e.key === 'I') {
      if (!e.metaKey && !e.ctrlKey && !e.altKey && render && render.toggleInspectorPanel) {
        e.preventDefault();
        render.toggleInspectorPanel();
        return;
      }
    }
    if (e.key === ' ' || e.key === 'Enter') {
      var cards = getActiveItemCards();
      var idx = getFocusedItemIndex(cards);
      var targetCard = idx >= 0 ? cards[idx] : null;
      var itemId = (targetCard && targetCard.dataset.itemId) || (state.inspectorItem && state.inspectorItem.id);
      var item = itemId ? (state.currentItems || []).find(function(it) { return it && it.id === itemId; }) : null;
      if (item) {
        e.preventDefault();
        var fileUrl = API + '/api/items/' + item.id + '/file';
        if (isItemPreviewable(item)) render.previewItem(item, fileUrl);
        else window.open(fileUrl, '_blank');
      }
      return;
    }
    if (e.key === 'ArrowLeft') { e.preventDefault(); moveFocus2D('left'); return; }
    if (e.key === 'ArrowRight') { e.preventDefault(); moveFocus2D('right'); return; }
    if (e.key === 'ArrowUp') { e.preventDefault(); moveFocus2D('up'); return; }
    if (e.key === 'ArrowDown') { e.preventDefault(); moveFocus2D('down'); return; }
  });
}

function navigateItems(direction) {
  var cards = document.querySelectorAll('.card, .list-table tbody tr:not(.folder-row)');
  if (!cards.length) return;
  var focused = document.querySelector('.keyboard-focus');
  var idx = -1;
  if (focused) {
    for (var i = 0; i < cards.length; i++) {
      if (cards[i] === focused || cards[i].contains(focused)) { idx = i; break; }
    }
  }
  var newIdx = idx + direction;
  if (newIdx < 0) newIdx = 0;
  if (newIdx >= cards.length) newIdx = cards.length - 1;
  if (newIdx !== idx || !focused) {
    document.querySelectorAll('.keyboard-focus').forEach(function(el) { el.classList.remove('keyboard-focus'); });
    cards[newIdx].classList.add('keyboard-focus');
    cards[newIdx].scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }
}

// ===== Sidebar resize =====
function setupSidebarResize() {
  var sidebar = document.getElementById('sidebar');
  var resizer = document.getElementById('sidebarResizer');
  if (!sidebar || !resizer) return;
  var minW = 180, maxW = 480;
  var stored = localStorage.getItem('eagle-viewer-sidebar-width');
  if (stored) {
    var w = parseInt(stored, 10);
    if (w >= minW && w <= maxW) sidebar.style.width = w + 'px';
  }
  var startX = 0, startW = 0;
  resizer.addEventListener('mousedown', function(e) {
    e.preventDefault();
    startX = e.clientX;
    startW = sidebar.offsetWidth;
    function onMove(e2) {
      var dx = e2.clientX - startX;
      var newW = Math.max(minW, Math.min(maxW, startW + dx));
      sidebar.style.width = newW + 'px';
      try { localStorage.setItem('eagle-viewer-sidebar-width', String(newW)); } catch (err) {}
      if (render && render.refreshMasonryLayout) render.refreshMasonryLayout();
    }
    function onUp() {
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
    }
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  });
}

// ===== Sidebar toggle =====
function toggleSidebarVisibility() {
  var wrap = document.getElementById('sidebarWrap');
  var btn = document.getElementById('sidebarToggle');
  var hBtn = document.getElementById('sidebarHeaderToggleBtn');
  if (!wrap) return;
  if (window.innerWidth <= 1024) {
    if (wrap.classList.contains('mobile-open')) {
      if (window._closeMobileSidebar) window._closeMobileSidebar();
    } else if (window._openMobileSidebar) {
      window._openMobileSidebar();
    }
    return;
  }
  if (wrap.classList.contains('hidden')) {
    wrap.classList.remove('hidden');
    if (btn) btn.innerHTML = iconChevronLeft();
    if (hBtn) hBtn.classList.add('active');
    try { localStorage.setItem('eagle-viewer-sidebar-visible', 'true'); } catch (e) {}
  } else {
    wrap.classList.add('hidden');
    if (btn) btn.innerHTML = iconChevronRightSm();
    if (hBtn) hBtn.classList.remove('active');
    try { localStorage.setItem('eagle-viewer-sidebar-visible', 'false'); } catch (e) {}
  }
  if (render && render.refreshMasonryLayout) {
    requestAnimationFrame(render.refreshMasonryLayout);
    setTimeout(render.refreshMasonryLayout, 220);
  }
}

function setupSidebarToggle() {
  var wrap = document.getElementById('sidebarWrap');
  var btn = document.getElementById('sidebarToggle');
  var hBtn = document.getElementById('sidebarHeaderToggleBtn');
  if (!wrap) return;
  var visible = localStorage.getItem('eagle-viewer-sidebar-visible');
  if (visible === 'false') {
    wrap.classList.add('hidden');
    if (btn) btn.innerHTML = iconChevronRightSm();
    if (hBtn) hBtn.classList.remove('active');
  } else if (hBtn) {
    hBtn.classList.add('active');
  }
  if (btn) btn.addEventListener('click', toggleSidebarVisibility);
  if (hBtn) hBtn.addEventListener('click', toggleSidebarVisibility);
}
