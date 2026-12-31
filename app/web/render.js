'use strict';

var state = EagleViewer.state;
var api = EagleViewer.modules.api;
var renderModule = EagleViewer.modules.render = EagleViewer.modules.render || {};

// ===== Sidebar rendering =====
function renderFolder(f, depth) {
  var div = document.createElement('div');
  div.className = 'folder-node' + (state.folderExpanded[f.id] ? ' expanded' : '');
  div.dataset.folderId = f.id;
  div.setAttribute('role', 'treeitem');
  div.setAttribute('aria-expanded', state.folderExpanded[f.id] ? 'true' : 'false');
  var row = document.createElement('button');
  row.type = 'button';
  row.className = 'sidebar-item folder-row' + (f.locked ? ' locked' : '');
  row.style.paddingLeft = (6 + (depth || 0) * 14) + 'px';
  var hasChildren = f.children && f.children.length > 0;

  var chevron = document.createElement('span');
  chevron.className = 'folder-chevron' + (hasChildren ? '' : ' is-leaf');
  chevron.innerHTML = hasChildren ? iconChevronRightSm() : '';
  if (hasChildren) {
    chevron.onclick = function(e) {
      e.stopPropagation();
      toggleExpand();
    };
  }

  var icon = document.createElement('span');
  icon.className = 'sidebar-item-icon';
  icon.innerHTML = f.locked ? iconLock() : iconFolder();

  var name = document.createElement('span');
  name.className = 'sidebar-item-name';
  name.textContent = f.name || '(未命名)';

  var count = document.createElement('span');
  count.className = 'sidebar-item-count';
  count.textContent = f.locked ? '受保护' : ((f.count != null ? f.count : 0) + '');

  row.appendChild(chevron);
  row.appendChild(icon);
  row.appendChild(name);
  row.appendChild(count);

  function openFolder() {
    if (f.locked) { showLockedFolderNotice(f); return; }
    var searchInput = document.getElementById('searchInput');
    if (searchInput) searchInput.value = '';
    clearAllActive();
    row.classList.add('active');
    state.currentTagName = null;
    api.loadFolderItems(f.id);
  }
  function toggleExpand() {
    if (!hasChildren) return;
    state.folderExpanded[f.id] = !state.folderExpanded[f.id];
    if (childrenEl) childrenEl.classList.toggle('collapsed', !state.folderExpanded[f.id]);
    div.classList.toggle('expanded', state.folderExpanded[f.id]);
    div.setAttribute('aria-expanded', state.folderExpanded[f.id] ? 'true' : 'false');
  }

  row.tabIndex = 0;
  row.onclick = function(e) {
    e.stopPropagation();
    if (hasChildren && !state.folderExpanded[f.id]) toggleExpand();
    openFolder();
  };
  row.ondblclick = function(e) {
    e.stopPropagation();
    openFolder();
  };
  row.onkeydown = function(e) {
    if (e.key === 'Enter') { e.preventDefault(); openFolder(); }
    else if (e.key === ' ') { e.preventDefault(); if (hasChildren) toggleExpand(); }
  };
  if (f.locked) {
    row.setAttribute('aria-label', (f.name || '文件夹') + ' · Eagle 密码保护');
    row.title = '此文件夹受 Eagle 密码保护，远程 Viewer 不读取其中内容';
  }

  div.appendChild(row);
  if (!f.locked) {
    const more=document.createElement('button');
    more.type='button';
    more.className='ev-folder-more';
    more.textContent='⋯';
    more.setAttribute('aria-label','编辑文件夹 '+f.name);
    div.appendChild(more);
  }

  var childrenEl;
  if (hasChildren) {
    childrenEl = document.createElement('div');
    childrenEl.className = 'folder-children' + (state.folderExpanded[f.id] ? '' : ' collapsed');
    f.children.forEach(function(c) { childrenEl.appendChild(renderFolder(c, depth + 1)); });
    div.appendChild(childrenEl);
  }

  return div;
}
function iconSmartFolder() {
  return '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">' +
    '<path d="M22 12.5V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h8.5"/>' +
    '<circle cx="18" cy="18" r="2.2"/><path d="M18 14.5v1M18 20.5v1M14.5 18h1M20.5 18h1M15.6 15.6l.7.7M19.7 19.7l.7.7M20.4 15.6l-.7.7M16.3 19.7l-.7.7"/>' +
  '</svg>';
}

function renderSmartFolderNode(sf, depth) {
  var wrap = document.createElement('div');
  wrap.className = 'smart-folder-node';
  wrap.dataset.smartFolderId = sf.id;
  var row = document.createElement('button');
  row.type = 'button';
  row.className = 'sidebar-item smart-folder-row';
  row.style.paddingLeft = (8 + (depth || 0) * 14) + 'px';
  row.innerHTML =
    '<span class="sidebar-item-icon">' + iconSmartFolder() + '</span>' +
    '<span class="sidebar-item-name">' + escapeHtml(sf.name || '(未命名)') + '</span>' +
    '<span class="sidebar-item-count">' + escapeHtml(String(sf.count != null ? sf.count : 0)) + '</span>';
  row.onclick = function(e) {
    e.stopPropagation();
    var searchInput = document.getElementById('searchInput');
    if (searchInput) searchInput.value = '';
    clearAllActive();
    row.classList.add('active');
    state.currentTagName = null;
    api.loadSmartFolderItems(sf.id);
  };
  wrap.appendChild(row);
  if (sf.children && sf.children.length) {
    sf.children.forEach(function(c) { wrap.appendChild(renderSmartFolderNode(c, (depth || 0) + 1)); });
  }
  return wrap;
}

function countTreeNodes(nodes) {
  var total = 0;
  (nodes || []).forEach(function(n) {
    total += 1 + countTreeNodes(n.children);
  });
  return total;
}

function renderSmartFolders() {
  var section = document.getElementById('smartFolderSection');
  var titleEl = document.getElementById('smartFolderSectionTitle');
  var tree = document.getElementById('smartFolderTree');
  if (!section || !tree) return;
  var list = state.smartFoldersData || [];
  tree.innerHTML = '';
  if (!list.length) {
    section.style.display = 'none';
    return;
  }
  section.style.display = 'block';
  if (titleEl) titleEl.textContent = '智能文件夹 (' + countTreeNodes(list) + ')';
  list.forEach(function(sf) { tree.appendChild(renderSmartFolderNode(sf, 0)); });
}

function renderLibrarySwitcher() {
  var nameEl = document.getElementById('sidebarLibName');
  var pop = document.getElementById('librarySwitcherPopover');
  var active = state.activeLibrary;
  var libs = state.librariesData || [];
  if (nameEl) {
    nameEl.textContent = (active && active.name) || (libs[0] && libs[0].name) || 'Eagle 资源库';
  }
  if (!pop) return;
  var html = '<div class="lib-pop-group">';
  libs.forEach(function(lib) {
    var isActive = !!lib.active;
    html +=
      '<button type="button" class="lib-pop-item' + (isActive ? ' is-active' : '') + '" data-lib-id="' + escapeHtml(lib.id) + '" role="menuitem">' +
        '<span class="lib-pop-icon" aria-hidden="true"><svg viewBox="0 0 24 24" width="16" height="16" fill="none"><rect x="2" y="2" width="20" height="20" rx="5" fill="#007aff"/><path d="M6 10.5c0-1.1.9-2 2-2h8c1.1 0 2 .9 2 2v4.5c0 1.1-.9 2-2 2H8c-1.1 0-2-.9-2-2v-4.5z" fill="#ffffff" fill-opacity="0.92"/><rect x="7.5" y="6.8" width="9" height="1.5" rx="0.75" fill="#ffffff" fill-opacity="0.55"/></svg></span>' +
        '<span class="lib-pop-info">' +
          '<span class="lib-pop-name">' + escapeHtml(lib.name || 'Eagle 资源库') + (lib.readonly ? ' <span class="lib-pop-ro" aria-label="只读">只读</span>' : '') + '</span>' +
          '<span class="lib-pop-path">' + escapeHtml(lib.path || '') + '</span>' +
        '</span>' +
        '<span class="lib-pop-check">' + (isActive ? '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 8.5l3 3 6-6.5"/></svg>' : '') + '</span>' +
      '</button>';
  });
  html += '</div>';
  html += '<div class="lib-pop-sep"></div>';
  html +=
    '<button type="button" class="lib-pop-action" data-lib-action="reload" role="menuitem">' +
      '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/></svg>' +
      '<span>重新加载当前资源库</span>' +
    '</button>';
  pop.innerHTML = html;
}

function renderSidebar() {
  renderSmartFolders();
  var folderTree = document.getElementById('folderTree');
  folderTree.innerHTML = '';
  state.treeData.forEach(function(f) { folderTree.appendChild(renderFolder(f, 0)); });
  var folderTitle = document.querySelector('#folderSection .sidebar-section-title');
  if (folderTitle) {
    var totalFolders = countTreeNodes(state.treeData);
    folderTitle.textContent = totalFolders ? ('文件夹 (' + totalFolders + ')') : '文件夹';
  }
}

function expandFolderPathTo(folderId, nodes) {
  for (var i = 0; i < nodes.length; i++) {
    var node = nodes[i];
    if (String(node.id) === String(folderId)) return true;
    if (node.children && node.children.length && expandFolderPathTo(folderId, node.children)) {
      state.folderExpanded[node.id] = true;
      return true;
    }
  }
  return false;
}

function getFolderPathMatches(query, nodes, trail, out) {
  for (var i = 0; i < nodes.length; i++) {
    var node = nodes[i];
    var nextTrail = trail.concat([node.name || '(未命名)']);
    var fullPath = nextTrail.join(' / ');
    if (fullPath.toLowerCase().indexOf(query) >= 0 || String(node.name || '').toLowerCase().indexOf(query) >= 0) {
      out.push({ id: node.id, path: fullPath, locked: !!node.locked, name: node.name || '(未命名)' });
    }
    if (node.children && node.children.length) getFolderPathMatches(query, node.children, nextTrail, out);
  }
}

var SIDEBAR_TAG_LIMIT = 15;
var tagManagerScope = 'all'; // 'all' | 'popular'
var tagManagerQuery = '';

var PINYIN_LETTERS = 'ABCDEFGHJKLMNOPQRSTWXYZ';
var PINYIN_BOUNDARIES = '阿芭擦搭蛾发噶哈击喀垃妈拿哦啪期然撒塌挖昔压匝';
var zhCollator = (typeof Intl !== 'undefined' && Intl.Collator) ? new Intl.Collator('zh-Hans-CN') : null;

function getTagInitialLetter(name) {
  var s = String(name || '').trim();
  if (!s) return '#';
  var ch = s.charAt(0);
  if (/[a-zA-Z]/.test(ch)) return ch.toUpperCase();
  if (/[0-9]/.test(ch)) return '#';
  if (zhCollator && /[\u4e00-\u9fa5]/.test(ch)) {
    for (var i = PINYIN_BOUNDARIES.length - 1; i >= 0; i--) {
      if (zhCollator.compare(ch, PINYIN_BOUNDARIES.charAt(i)) >= 0) {
        return PINYIN_LETTERS.charAt(i);
      }
    }
  }
  return '#';
}

function openTagManager() {
  state.currentView = 'tags-manager';
  state.currentFolderId = null;
  state.currentSmartFolderId = null;
  state.currentTagName = null;
  state.currentTitle = '标签管理';
  state.currentTotal = (state.tagData || []).length;
  state.currentItems = [];
  state.currentSubfolders = [];
  if (window.innerWidth <= 768) {
    var sb = document.getElementById('sidebar');
    if (sb) sb.classList.remove('mobile-open');
  }
  syncActiveNavigationState();
  renderModule.renderContent();
  updateUrlFromState();
}

function pinnedTags() {
  try { return new Set(JSON.parse(localStorage.getItem('ev-pinned-tags') || '[]')); }
  catch { return new Set(); }
}

function renderTagManagerGroups() {
  var pins = pinnedTags();
  var wrap = document.getElementById('tmGroupsWrap');
  if (!wrap) return;
  var allTags = (state.tagData || []).slice();
  var q = tagManagerQuery.trim().toLowerCase();
  var filtered = allTags.filter(function(t) {
    if (tagManagerScope === 'pinned' && !pins.has(t.name)) return false;
    if (tagManagerScope === 'popular' && (t.count || 0) < 10) return false;
    if (!window.tagDesk.matches(t.name,q)) return false;
    return true;
  });
  var groups = {};
  filtered.forEach(function(t) {
    var letter = getTagInitialLetter(t.name);
    if (!groups[letter]) groups[letter] = [];
    groups[letter].push(t);
  });
  var letters = Object.keys(groups).sort(function(a, b) {
    if (a === '#') return 1;
    if (b === '#') return -1;
    return a.localeCompare(b);
  });
  letters.forEach(function(letter) {
    groups[letter].sort(function(a, b) {
      return String(a.name || '').localeCompare(String(b.name || ''), 'zh-Hans-CN');
    });
  });

  if (!letters.length) {
    wrap.innerHTML = '<div class="tm-empty">没有找到匹配的标签</div>';
    return;
  }
  var html = '<div class="tm-groups">';
  letters.forEach(function(letter) {
    var list = groups[letter];
    html += '<section class="tm-group">';
    html += '<div class="tm-group-title"><strong>' + escapeHtml(letter) + '</strong><span>(' + list.length + ')</span></div>';
    html += '<div class="tm-grid">';
    list.forEach(function(t) {
      html +=
        '<div class="org-tag"><button type="button" class="org-pin" aria-label="置顶标签" aria-pressed="' + pins.has(t.name) + '">' + (pins.has(t.name) ? '★' : '☆') + '</button>' +
        '<button type="button" class="tm-item" data-tm-tag="' + escapeHtml(t.name) + '" title="' + escapeHtml(t.name) + '">' +
          '<span class="tm-dot" aria-hidden="true"></span>' +
          '<span class="tm-name">' + escapeHtml(t.name) + '</span>' +
          '<span class="tm-count">(' + escapeHtml(String(t.count || 0)) + ')</span>' +
        '</button></div>';
    });
    html += '</div></section>';
  });
  html += '</div>';
  wrap.innerHTML = html;

  window.tagDesk.decorate(wrap);
  wrap.querySelectorAll('.org-pin').forEach(function(pin) {
    pin.onclick = function() {
      var tag = pin.nextElementSibling.dataset.tmTag;
      if (pins.has(tag)) pins.delete(tag); else pins.add(tag);
      localStorage.setItem('ev-pinned-tags', JSON.stringify(Array.from(pins)));
      renderTagManagerGroups();
    };
  });
  wrap.querySelectorAll('.tm-item[data-tm-tag]').forEach(function(btn) {
    btn.onclick = function() {
      var tagName = btn.dataset.tmTag;
      if (!tagName) return;
      state.currentTagName = tagName;
      api.loadTagItems(tagName);
    };
  });
}

function renderTagManager() {
  var body = document.getElementById('contentBody');
  var toolbar = document.getElementById('contentToolbar');
  if (!body) return;
  if (toolbar) toolbar.style.display = 'flex';
  var allTags = (state.tagData || []).slice();
  var popularCount = allTags.filter(function(t) { return (t.count || 0) >= 10; }).length;

  body.innerHTML =
    '<div class="tag-manager">' +
      '<div class="tm-header">' +
        '<div class="tm-tabs">' +
          '<button type="button" class="tm-tab' + (tagManagerScope === 'pinned' ? ' active' : '') + '" data-tm-scope="pinned">已置顶</button>' +
          '<button type="button" class="tm-tab' + (tagManagerScope === 'all' ? ' active' : '') + '" data-tm-scope="all">全部 <span>' + allTags.length + '</span></button>' +
          '<button type="button" class="tm-tab' + (tagManagerScope === 'popular' ? ' active' : '') + '" data-tm-scope="popular">常用标签 <span>' + popularCount + '</span></button>' +
        '</div>' +
        '<div class="tm-search">' +
          '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.35-4.35"/></svg>' +
          '<input type="search" id="tmSearchInput" placeholder="搜索标签…" value="' + escapeHtml(tagManagerQuery) + '" autocomplete="off" />' +
        '</div>' +
      '</div>' +
      '<div id="tmGroupsWrap"></div>' +
    '</div>';

  renderTagManagerGroups();

  body.querySelectorAll('.tm-tab').forEach(function(btn) {
    btn.onclick = function() {
      tagManagerScope = btn.dataset.tmScope || 'all';
      body.querySelectorAll('.tm-tab').forEach(function(tBtn) {
        tBtn.classList.toggle('active', tBtn === btn);
      });
      renderTagManagerGroups();
    };
  });
  window.tagDesk.mount(body.querySelector('.tm-tabs'));
  var searchEl = document.getElementById('tmSearchInput');
  if (searchEl) {
    searchEl.oninput = function() {
      tagManagerQuery = searchEl.value;
      renderTagManagerGroups();
    };
  }
}

function renderTagList() {
  var list = document.getElementById('tagList');
  var section = document.getElementById('tagSection');
  var mgrCount = document.getElementById('tagManagerCount');
  if (mgrCount) mgrCount.textContent = state.tagData.length ? String(state.tagData.length) : '';
  var query = ((document.getElementById('tagSearchInput') || {}).value || '').trim().toLowerCase();
  list.innerHTML = '';
  if (!state.tagData.length) { section.style.display = 'none'; return; }
  section.style.display = 'block';
  var matched = state.tagData.filter(function(t) {
    return !query || String(t.name || '').toLowerCase().indexOf(query) >= 0;
  });
  var visible = query ? matched : matched.slice(0, SIDEBAR_TAG_LIMIT);
  visible.forEach(function(t) {
    var chip = document.createElement('span');
    chip.className = 'tag-chip';
    chip.textContent = t.name + ' (' + t.count + ')';
    chip.title = t.name;
    chip.onclick = function() {
      clearAllActive();
      chip.classList.add('active');
      state.currentTagName = t.name;
      api.loadTagItems(t.name);
    };
    list.appendChild(chip);
  });
  if (!query && matched.length > SIDEBAR_TAG_LIMIT) {
    var moreBtn = document.createElement('button');
    moreBtn.type = 'button';
    moreBtn.className = 'tag-more-btn';
    moreBtn.textContent = '更多';
    moreBtn.title = '查看全部 ' + matched.length + ' 个标签';
    moreBtn.onclick = openTagManager;
    list.appendChild(moreBtn);
  }
  if (!list.children.length) {
    list.innerHTML = '<span class="content-title">无匹配标签</span>';
  }
}

function clearAllActive() {
  document.querySelectorAll('.sidebar-item.active').forEach(function(el) { el.classList.remove('active'); });
  document.querySelectorAll('.tag-chip.active').forEach(function(el) { el.classList.remove('active'); });
}

function setRecentActive(days) {
  clearAllActive();
  var r7 = document.getElementById('recent7');
  var r30 = document.getElementById('recent30');
  if (days === 7 && r7) r7.classList.add('active');
  if (days === 30 && r30) r30.classList.add('active');
}

function syncActiveNavigationState() {
  clearAllActive();
  if (state.currentView === 'all') {
    var allRow = document.getElementById('allItems');
    if (allRow) allRow.classList.add('active');
    return;
  }
  if (state.currentView === 'recent') {
    setRecentActive(state.recentDays);
    return;
  }
  if (state.currentView === 'folder' && state.currentFolderId) {
    expandFolderPathTo(state.currentFolderId, state.treeData);
    renderSidebar();
    var folderRow = document.querySelector('[data-folder-id="' + state.currentFolderId + '"] > .sidebar-item');
    if (folderRow) folderRow.classList.add('active');
    return;
  }
  if (state.currentView === 'smart-folder' && state.currentSmartFolderId) {
    var sfRow = document.querySelector('[data-smart-folder-id="' + state.currentSmartFolderId + '"] > .sidebar-item');
    if (sfRow) sfRow.classList.add('active');
    return;
  }
  if (state.currentView === 'tags-manager') {
    var tmBtn = document.getElementById('tagManagerBtn');
    if (tmBtn) tmBtn.classList.add('active');
    return;
  }
  if (state.currentView === 'tag' && state.currentTagName) {
    Array.prototype.forEach.call(document.querySelectorAll('.tag-chip'), function(chip) {
      if (chip.title === state.currentTagName) chip.classList.add('active');
    });
  }
}

function findFolderTrailById(folderId, nodes, trail) {
  for (var i = 0; i < (nodes || []).length; i++) {
    var node = nodes[i];
    var nextTrail = trail.concat([{ id: node.id, name: node.name || '(未命名)' }]);
    if (String(node.id) === String(folderId)) return nextTrail;
    var childTrail = findFolderTrailById(folderId, node.children || [], nextTrail);
    if (childTrail) return childTrail;
  }
  return null;
}

function getViewCrumbs() {
  var crumbs = [{ label: t('library_title'), action: 'all' }];
  if (state.currentView === 'folder' && state.currentFolderId) {
    var trail = findFolderTrailById(state.currentFolderId, state.treeData, []) || [];
    trail.forEach(function(folder) { crumbs.push({ label: folder.name, folderId: folder.id }); });
  } else if (state.currentView === 'smart-folder' && state.currentSmartFolderId) {
    crumbs.push({ label: state.currentTitle || '智能文件夹', action: 'smart-folder' });
  } else if (state.currentView === 'tags-manager') {
    crumbs.push({ label: '标签管理', action: 'tags-manager' });
  } else if (state.currentView === 'tag' && state.currentTagName) {
    crumbs.push({ label: t('breadcrumb_tag'), action: 'tag-root' });
    crumbs.push({ label: state.currentTagName, tag: state.currentTagName });
  } else if (state.currentView === 'recent') {
    crumbs.push({ label: tFmt('recent_days', { n: state.recentDays || 7 }), recentDays: state.recentDays || 7 });
  } else if (state.currentView === 'search') {
    crumbs.push({ label: t('breadcrumb_search'), action: 'search-root' });
    if (state.searchQuery) crumbs.push({ label: state.searchQuery, search: state.searchQuery });
  } else if (state.currentTitle && state.currentView !== 'all') {
    crumbs.push({ label: state.currentTitle, action: state.currentView });
  }
  return crumbs;
}

function renderContentCrumbs() {
  var nav = document.getElementById('contentCrumbs');
  if (!nav) return;
  var crumbs = getViewCrumbs();
  nav.innerHTML = crumbs.map(function(crumb, idx) {
    var attrs = '';
    if (crumb.folderId) attrs += ' data-crumb-folder="' + escapeHtml(crumb.folderId) + '"';
    if (crumb.tag) attrs += ' data-crumb-tag="' + escapeHtml(crumb.tag) + '"';
    if (crumb.recentDays) attrs += ' data-crumb-recent="' + escapeHtml(String(crumb.recentDays)) + '"';
    if (crumb.search) attrs += ' data-crumb-search="' + escapeHtml(crumb.search) + '"';
    if (crumb.action) attrs += ' data-crumb-action="' + escapeHtml(crumb.action) + '"';
    var current = idx === crumbs.length - 1 ? ' aria-current="page"' : '';
    var sep = idx ? '<span class="content-crumb-sep">' + iconChevronRightSm() + '</span>' : '';
    return sep + '<button type="button" class="content-crumb"' + attrs + current + '><span>' + escapeHtml(crumb.label) + '</span></button>';
  }).join('');
}
