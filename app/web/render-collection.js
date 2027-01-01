'use strict';

function isMobileTapPreview() {
  if (window.innerWidth <= 1024) return true;
  if (window.matchMedia && window.matchMedia('(pointer: coarse)').matches && ('ontouchstart' in window || navigator.maxTouchPoints > 0)) return true;
  return false;
}
function renderCardQuickActions(item) {
  return '<div class="card-quick-actions" aria-label="卡片快捷操作">' +
    '<button type="button" class="card-quick-action" data-card-action="preview" data-id="' + escapeHtml(item.id) + '" title="' + (isItemPreviewable(item) ? '预览' : '打开') + '" aria-label="' + (isItemPreviewable(item) ? '预览' : '打开') + '">' + iconEye() + '</button>' +
    '<button type="button" class="card-quick-action" data-card-action="inspect" data-id="' + escapeHtml(item.id) + '" title="详情" aria-label="详情">' + iconInfo() + '</button>' +
  '</div>';
}

function renderItemCard(item, container) {
  var card = document.createElement('div');
  card.className = 'card' + (state.selectedIds.has(item.id) ? ' selected' : '');
  card.dataset.itemId = item.id;
  card.dataset.mtime = String(item.mtime || 0);
  card.dataset.foldersKey = (item.folders || []).join(',');
  card.dataset.tagsKey = (item.tags || []).join(',');
  card.draggable = !(item.hasThumbnail || isImageExt(item.ext));
  card.dataset.mediaKind = getViewMediaKind(item);
  var rawAspect = item.width && item.height ? Number(item.width) / Number(item.height) : (getViewMediaKind(item) === 'document' ? 0.78 : 1);
  var clampedAspect = Math.max(0.42, Math.min(2.5, rawAspect || 1));
  card.dataset.aspectRatio = String(clampedAspect);

  card.setAttribute('aria-selected', String(state.selectedIds.has(item.id)));

  var thumb = document.createElement('div');
  thumb.className = 'card-thumb';

  if (item.width && item.height) {
    thumb.style.aspectRatio = String(clampedAspect);
  } else {
    thumb.style.aspectRatio = '4/3';
    card.dataset.aspectRatio = String(4 / 3);
  }

  var thumbUrl = API + '/api/items/' + item.id + '/thumbnail' + (item.hasThumbnail ? '' : '?v=2');
  var fileUrl = API + '/api/items/' + item.id + '/file';

  if (item.hasThumbnail || isImageExt(item.ext)) {
    thumb.classList.add('is-loading');
    var spin = document.createElement('span');
    spin.className = 'card-thumb-spinner';
    spin.setAttribute('aria-hidden', 'true');
    thumb.appendChild(spin);
    var img = document.createElement('img');
    img.draggable = true;
    img.loading = 'lazy';
    img.decoding = 'async';
    img.fetchPriority = 'low';
    img.alt = '';
    img.dataset.origSrc = thumbUrl;
    img.onload = function() {
      img.classList.add('is-loaded');
      thumb.classList.remove('is-loading');
    };
    setImageFallback(img, isImageExt(item.ext) ? fileUrl : '', function() {
      thumb.classList.remove('is-loading');
      thumb.innerHTML = renderFilePlaceholder(item, true);
      thumb.style.aspectRatio = '4/3';
    });
    img.src = thumbUrl;
    if (img.complete && img.naturalWidth > 0) {
      img.classList.add('is-loaded');
      thumb.classList.remove('is-loading');
    }
    thumb.appendChild(img);
  } else {
    thumb.innerHTML = renderFilePlaceholder(item, true);
    thumb.style.aspectRatio = '4/3';
    loadTextSnippet(item, thumb);
  }

  if (isVideoExt(item.ext)) {
    var badge = document.createElement('div');
    badge.className = 'card-video-badge';
    badge.innerHTML = iconPlay();
    thumb.appendChild(badge);
  }

  // No hover filename overlay: the name is already shown in card details.
  card.appendChild(thumb);

  if (item.hasThumbnail || isImageExt(item.ext)) {
    var details = document.createElement('div');
    details.className = 'card-details';
    var meta = [];
    var sourceDomain = getItemSourceDomain(item);
    var sourceHref = item.url ? safeExternalUrl(item.url) : '';
    var folderLink = getItemFolderLinks(item, 1)[0];
    if (item.duration) meta.push(formatMediaDuration(item.duration));
    if (item.width && item.height) meta.push(item.width + ' × ' + item.height);
    else if (item.size) meta.push(formatSize(item.size));
    var sourceHtml = '';
    if (sourceDomain) {
      sourceHtml = sourceHref
        ? '<a class="card-details-source" href="' + escapeHtml(sourceHref) + '" target="_blank" rel="noopener noreferrer" data-source-domain="1" title="打开来源：' + escapeHtml(sourceHref) + '">' + iconExternalLink() + '<span>' + escapeHtml(sourceDomain) + '</span></a>'
        : '<span class="card-details-source">' + iconExternalLink() + '<span>' + escapeHtml(sourceDomain) + '</span></span>';
    }
    details.innerHTML = '<div class="card-details-name">' + escapeHtml(item.name || '未命名') + '</div>' +
      '<div class="card-details-meta">' + escapeHtml(meta.join(' · ') || '素材') + '</div>' +
      '<div class="card-details-pills">' +
        (folderLink && folderLink.id ? '<button type="button" class="card-details-folder" data-item-folder="' + escapeHtml(folderLink.id) + '" data-item-focus-id="' + escapeHtml(item.id) + '" title="打开文件夹：' + escapeHtml(folderLink.path || folderLink.label) + '">' + iconFolder() + escapeHtml(folderLink.label) + '</button>' : '') +
        (item.ext ? '<button type="button" class="card-details-ext" data-item-ext="' + escapeHtml(item.ext) + '" title="筛选格式：' + escapeHtml(item.ext) + '">' + escapeHtml(String(item.ext).toUpperCase()) + '</button>' : '') +
        ((item.tags && item.tags.length) ? '<button type="button" class="card-details-tag" data-item-tag="' + escapeHtml(item.tags[0]) + '" title="打开标签：' + escapeHtml(item.tags[0]) + '"># ' + escapeHtml(item.tags[0]) + '</button>' : '') +
        sourceHtml +
      '</div>';
    card.appendChild(details);
  }

  card.onclick = function(e) {
    if (e.target.closest('[data-item-folder], [data-item-ext], [data-item-tag], [data-source-domain], .card-quick-action')) return;
    if (e.metaKey || e.ctrlKey) {
      toggleSelect(item.id);
      return;
    }
    if (e.shiftKey) {
      toggleSelect(item.id, { range: true });
      return;
    }
    if (isBatchSelectionMode()) {
      toggleSelect(item.id);
      return;
    }
    var prefs = EagleViewer.prefs && EagleViewer.prefs.get ? EagleViewer.prefs.get() : {};
    if (isMobileTapPreview() || prefs.clickBehavior === 'preview') {
      if (isItemPreviewable(item)) renderModule.previewItem(item, fileUrl);
      else window.open(fileUrl, '_blank');
      return;
    }
    syncFocusedItem(item.id);
    rememberFocusedItem(item);
    // Single click only refreshes the inspector when the user has opened it.
    if (renderModule.openInspector && isInspectorPanelOpen()) renderModule.openInspector(item);
  };
  card.ondblclick = function(e) {
    if (e.target.closest('[data-item-folder], [data-item-ext], [data-item-tag], [data-source-domain], .card-quick-action')) return;
    if (isBatchSelectionMode()) return;
    if (isItemPreviewable(item)) renderModule.previewItem(item, fileUrl);
    else window.open(fileUrl, '_blank');
  };

  // Hover preview setup (respects Preferences -> Preview -> hoverPreview)
  if ((item.hasThumbnail && isImageExt(item.ext)) || (item.ext || '').toLowerCase() === 'pdf') {
    card.addEventListener('mouseenter', function(ev) {
      var prefs = EagleViewer.prefs && EagleViewer.prefs.get ? EagleViewer.prefs.get() : {};
      if (!prefs.hoverPreview) return;
      state.hoverTimer = setTimeout(function() {
        showHoverPreview(
          (item.ext || '').toLowerCase() === 'pdf' ? (API + '/api/items/' + item.id + '/file') : thumbUrl,
          ev,
          (item.ext || '').toLowerCase() === 'pdf' ? 'pdf' : 'image'
        );
      }, 300);
    });
    card.addEventListener('mousemove', function(ev) {
      if (state.hoverPreviewEl) positionHoverPreview(ev);
    });
    card.addEventListener('mouseleave', function() {
      clearTimeout(state.hoverTimer);
      renderModule.hideHoverPreview();
    });
  }

  container.appendChild(card);
}

function renderFolderCard(sub, container) {
  var card = document.createElement('div');
  card.dataset.destination = sub.id;
  card.className = 'folder-card' + (sub.locked ? ' locked' : '');
  card.dataset.aspectRatio = '1.45';
  var node = (typeof findFolderNodeById === 'function' ? findFolderNodeById(sub.id, state.treeData) : null);
  var countLabel = sub.locked
    ? '密码保护'
    : (node && typeof node.count === 'number' ? (node.count + ' 个文件') : '文件夹');
  card.innerHTML =
    '<div class="folder-card-thumb">' +
      '<span class="folder-card-icon">' + (sub.locked ? iconLock() : iconFolderLarge()) + '</span>' +
    '</div>' +
    '<div class="folder-card-copy">' +
      '<span class="folder-card-name" title="' + escapeHtml(sub.name) + '">' + escapeHtml(sub.name) + '</span>' +
      '<small class="folder-card-meta">' + escapeHtml(countLabel) + '</small>' +
    '</div>';
  card.onclick = function() {
    if (sub.locked) {
      showLockedFolderNotice(sub);
      return;
    }
    clearAllActive();
    var folderEl = document.querySelector('[data-folder-id="' + sub.id + '"] > .sidebar-item');
    if (folderEl) folderEl.classList.add('active');
    state.currentFolderId = sub.id;
    api.loadFolderItems(sub.id);
  };
  container.appendChild(card);
}

function getItemShapeKind(item) {
  var w = Number(item && item.width) || 0;
  var h = Number(item && item.height) || 0;
  if (!w || !h) return '';
  var ratio = w / h;
  if (ratio > 1.08) return 'landscape';
  if (ratio < 0.92) return 'portrait';
  return 'square';
}

function getFilteredItemsForView(items) {
  var list = items || [];
  var f = state.uiFilters || {};
  var tags = f.tags || [];
  var shapes = f.shapes || [];
  var exts = f.exts || [];
  var domains = f.domains || [];
  if (!tags.length && !shapes.length && !exts.length && !domains.length) return list;
  return list.filter(function(item) {
    if (tags.length) {
      var itemTags = item.tags || [];
      if (tags.indexOf('__untagged__') >= 0 && !itemTags.length) {
        // matches untagged
      } else if (!tags.some(function(t) { return itemTags.indexOf(t) >= 0; })) {
        return false;
      }
    }
    if (shapes.length) {
      var shape = getItemShapeKind(item);
      if (shapes.indexOf(shape) < 0) return false;
    }
    if (exts.length) {
      var ext = String(item.ext || '').toLowerCase();
      if (exts.indexOf(ext) < 0) return false;
    }
    if (domains.length) {
      var dom = getItemSourceDomain(item) || '__none__';
      if (domains.indexOf(dom) < 0) return false;
    }
    return true;
  });
}

// ===== List view =====
function renderListRow(item, tbody) {
  var fileUrl = API + '/api/items/' + item.id + '/file';
  var thumbUrl = API + '/api/items/' + item.id + '/thumbnail' + (item.hasThumbnail ? '' : '?v=2');
  var tr = document.createElement('tr');
  tr.className = 'item-row' + (state.selectedIds.has(item.id) ? ' selected' : '');
  tr.dataset.itemId = item.id;
  tr.draggable = true;

  var checkCell = document.createElement('td');
  checkCell.className = 'col-check';
  var cb = document.createElement('input');
  cb.type = 'checkbox';
  cb.className = 'item-cb';
  cb.dataset.id = item.id;
  cb.setAttribute('aria-label', '选择 ' + (item.name || '素材'));
  cb.checked = state.selectedIds.has(item.id);
  cb.onclick = function(e) { e.stopPropagation(); toggleSelect(item.id); };
  checkCell.appendChild(cb);
  tr.appendChild(checkCell);

  var thumbCell = document.createElement('td');
  thumbCell.className = 'col-thumb';
  if (item.hasThumbnail || isImageExt(item.ext)) {
    var thumbImg = document.createElement('img');
    thumbImg.draggable = true;
    thumbImg.loading = 'lazy';
    thumbImg.decoding = 'async';
    thumbImg.fetchPriority = 'low';
    thumbImg.alt = item.name || '';
    setImageFallback(thumbImg, isImageExt(item.ext) ? fileUrl : '', function() {
      thumbCell.innerHTML = '<span class="placeholder">' + iconFile() + '</span>';
    });
    thumbImg.src = thumbUrl;
    thumbCell.appendChild(thumbImg);
  } else {
    thumbCell.innerHTML = '<span class="placeholder">' + iconFile() + '</span>';
  }
  tr.appendChild(thumbCell);

  var nameCell = document.createElement('td');
  nameCell.className = 'col-name';
  var sourceDomain = getItemSourceDomain(item);
  var primaryFolder = getItemFolderLinks(item, 1)[0];
  var mobileMeta = [];
  if (primaryFolder && primaryFolder.label) mobileMeta.push(primaryFolder.label);
  if (item.ext) mobileMeta.push(String(item.ext).toUpperCase());
  if (item.width && item.height) mobileMeta.push(item.width + ' × ' + item.height);
  else if (item.size) mobileMeta.push(formatSize(item.size));
  if (sourceDomain) mobileMeta.push(sourceDomain);
  nameCell.innerHTML = '<div class="list-name-wrap">' +
    '<span class="list-name-text" title="' + escapeHtml(item.name) + '">' + escapeHtml(item.name) + '</span>' +
    '</div>' +
    (mobileMeta.length ? '<div class="list-mobile-meta">' + mobileMeta.map(function(part) { return '<span>' + escapeHtml(part) + '</span>'; }).join('') + '</div>' : '') +
    '<div class="list-mobile-actions">' +
      '<button type="button" data-list-mobile-action="preview" data-id="' + escapeHtml(item.id) + '">' + (isItemPreviewable(item) ? '预览' : '打开') + '</button>' +
      '<button type="button" data-list-mobile-action="inspect" data-id="' + escapeHtml(item.id) + '">详情</button>' +
      '<button type="button" data-list-mobile-action="select" data-id="' + escapeHtml(item.id) + '" aria-pressed="' + (state.selectedIds.has(item.id) ? 'true' : 'false') + '" class="' + (state.selectedIds.has(item.id) ? 'is-selected' : '') + '">' + (state.selectedIds.has(item.id) ? '取消选择' : '选择') + '</button>' +
    '</div>' +
    (sourceDomain ? '<span class="list-source-domain">' + iconExternalLink() + '<span>' + escapeHtml(sourceDomain) + '</span></span>' : '');
  nameCell.style.cursor = 'pointer';
  nameCell.onclick = function(e) {
    if (e.target.closest('[data-source-domain], [data-list-mobile-action]')) return;
    if (e.metaKey || e.ctrlKey) {
      toggleSelect(item.id);
      return;
    }
    if (e.shiftKey) {
      toggleSelect(item.id, { range: true });
      return;
    }
    if (isBatchSelectionMode()) {
      toggleSelect(item.id);
      return;
    }
    var prefs = EagleViewer.prefs && EagleViewer.prefs.get ? EagleViewer.prefs.get() : {};
    if (isMobileTapPreview() || prefs.clickBehavior === 'preview') {
      if (isItemPreviewable(item)) renderModule.previewItem(item, fileUrl);
      else window.open(fileUrl, '_blank');
      return;
    }
    syncFocusedItem(item.id);
    rememberFocusedItem(item);
    // Single click only refreshes the inspector when the user has opened it.
    if (renderModule.openInspector && isInspectorPanelOpen()) renderModule.openInspector(item);
  };
  nameCell.ondblclick = function(e) {
    if (e.target.closest('[data-source-domain], [data-list-mobile-action]')) return;
    if (isBatchSelectionMode()) return;
    if (isItemPreviewable(item)) renderModule.previewItem(item, fileUrl);
    else window.open(fileUrl, '_blank');
  };
  tr.appendChild(nameCell);

  var pathCell = document.createElement('td');
  pathCell.className = 'col-path';
  var pathList = item.folderPaths || [];
  pathCell.title = pathList.length ? pathList.join(' ; ') : '';
  var folderLinks = getItemFolderLinks(item, 2);
  if (folderLinks.length) {
    pathCell.innerHTML = folderLinks.map(function(link) {
      if (!link.id) return '<span class="list-folder-chip muted">' + iconFolder() + '<span>' + escapeHtml(link.label) + '</span></span>';
      return '<button type="button" class="list-folder-chip" data-item-folder="' + escapeHtml(link.id) + '" data-item-focus-id="' + escapeHtml(item.id) + '" title="打开文件夹：' + escapeHtml(link.path || link.label) + '">' + iconFolder() + '<span>' + escapeHtml(link.label) + '</span></button>';
    }).join('') + ((Math.max((item.folders || []).length, pathList.length) > folderLinks.length) ? '<span class="list-folder-more">+' + (Math.max((item.folders || []).length, pathList.length) - folderLinks.length) + '</span>' : '');
  } else {
    pathCell.textContent = '—';
  }
  tr.appendChild(pathCell);

  var extCell = document.createElement('td');
  extCell.className = 'col-ext';
  extCell.innerHTML = item.ext ? '<button type="button" class="list-ext-chip" data-item-ext="' + escapeHtml(item.ext) + '" title="筛选格式：' + escapeHtml(String(item.ext).toUpperCase()) + '">' + escapeHtml(String(item.ext).toUpperCase()) + '</button>' : '—';
  tr.appendChild(extCell);

  var dimsCell = document.createElement('td');
  dimsCell.className = 'col-meta';
  dimsCell.textContent = (item.width && item.height) ? (item.width + ' × ' + item.height) : '—';
  tr.appendChild(dimsCell);

  var sizeCell = document.createElement('td');
  sizeCell.className = 'col-meta';
  sizeCell.textContent = formatSize(item.size);
  tr.appendChild(sizeCell);

  var btimeCell = document.createElement('td');
  btimeCell.className = 'col-meta';
  btimeCell.textContent = formatDate(item.btime);
  tr.appendChild(btimeCell);

  var mtimeCell = document.createElement('td');
  mtimeCell.className = 'col-meta';
  mtimeCell.textContent = formatDate(item.mtime);
  tr.appendChild(mtimeCell);

  var tagsCell = document.createElement('td');
  tagsCell.className = 'col-tags';
  tagsCell.innerHTML = (item.tags && item.tags.length) ? item.tags.slice(0, 5).map(function(tag) {
    return '<button type="button" class="list-tag-chip" data-item-tag="' + escapeHtml(tag) + '" title="打开标签：' + escapeHtml(tag) + '">#' + escapeHtml(tag) + '</button>';
  }).join('') : '';
  tr.appendChild(tagsCell);

  var actionsCell = document.createElement('td');
  actionsCell.className = 'col-actions';
  var downloadDisabled = isRemoteAccessUnavailableForRender();
  var actHtml = '';
  if (isPreviewable(item.ext)) actHtml += '<a href="' + fileUrl + '" target="_blank" rel="noopener">预览</a>';
  else if (isItemPreviewable(item)) actHtml += '<button type="button" data-list-mobile-action="preview" data-id="' + escapeHtml(item.id) + '">缓存预览</button>';
  actHtml += '<button type="button" class="btn-download-original list-download-action' + (downloadDisabled ? ' requires-remote' : '') + '" data-id="' + escapeHtml(item.id) + '"' + (downloadDisabled ? ' disabled title="下载原文件需要连接远程 Vault"' : '') + '>' + (downloadDisabled ? '需联网' : '下载') + '</button>';
  if (canCopyImage(item.ext)) actHtml += '<button type="button" class="btn-copy" data-id="' + escapeHtml(item.id) + '">复制</button>';
  actionsCell.innerHTML = actHtml;
  tr.appendChild(actionsCell);

  thumbCell.style.cursor = 'pointer';
  thumbCell.onclick = function(e) {
    if (e.metaKey || e.ctrlKey) { toggleSelect(item.id); return; }
    if (e.shiftKey) { toggleSelect(item.id, { range: true }); return; }
    if (isBatchSelectionMode()) {
      toggleSelect(item.id);
      return;
    }
    var prefs = EagleViewer.prefs && EagleViewer.prefs.get ? EagleViewer.prefs.get() : {};
    if (isMobileTapPreview() || prefs.clickBehavior === 'preview') {
      if (isItemPreviewable(item)) renderModule.previewItem(item, fileUrl);
      else window.open(fileUrl, '_blank');
      return;
    }
    syncFocusedItem(item.id);
    rememberFocusedItem(item);
    // Single click only refreshes the inspector when the user has opened it.
    if (renderModule.openInspector && isInspectorPanelOpen()) renderModule.openInspector(item);
  };
  thumbCell.ondblclick = function() {
    if (isBatchSelectionMode()) return;
    if (isItemPreviewable(item)) renderModule.previewItem(item, fileUrl);
    else window.open(fileUrl, '_blank');
  };

  tbody.appendChild(tr);
}

function renderFolderListRow(sub, tbody) {
  var tr = document.createElement('tr');
  tr.dataset.destination = sub.id;
  tr.className = 'folder-row' + (sub.locked ? ' locked' : '');
  tr.style.cursor = 'pointer';

  tr.appendChild(document.createElement('td')).className = 'col-check';
  var thumbTd = document.createElement('td');
  thumbTd.className = 'col-thumb';
  thumbTd.innerHTML = '<span class="placeholder">' + (sub.locked ? iconLock() : iconFolder()) + '</span>';
  tr.appendChild(thumbTd);

  var nameTd = document.createElement('td');
  nameTd.className = 'col-name';
  nameTd.innerHTML = '<span>' + escapeHtml(sub.name) + '</span>' + (sub.locked ? '<small class="folder-row-locked">Eagle 密码保护</small>' : '');
  tr.appendChild(nameTd);

  var pathTd = document.createElement('td');
  pathTd.className = 'col-path';
  pathTd.textContent = '—';
  tr.appendChild(pathTd);

  var extTd = document.createElement('td');
  extTd.className = 'col-ext';
  extTd.textContent = '—';
  tr.appendChild(extTd);

  for (var i = 0; i < 4; i++) {
    var metaTd = document.createElement('td');
    metaTd.className = 'col-meta';
    metaTd.textContent = '—';
    tr.appendChild(metaTd);
  }

  var tagsTd = document.createElement('td');
  tagsTd.className = 'col-tags';
  tagsTd.textContent = '—';
  tr.appendChild(tagsTd);

  var actTd = document.createElement('td');
  actTd.className = 'col-actions';
  actTd.textContent = sub.locked ? '已锁定' : '进入';
  tr.appendChild(actTd);

  tr.onclick = function() {
    if (sub.locked) {
      showLockedFolderNotice(sub);
      return;
    }
    clearAllActive();
    var folderEl = document.querySelector('[data-folder-id="' + sub.id + '"] > .sidebar-item');
    if (folderEl) folderEl.classList.add('active');
    state.currentFolderId = sub.id;
    api.loadFolderItems(sub.id);
  };

  tbody.appendChild(tr);
}

function closeLockedFolderNotice() {
  var overlay = document.querySelector('.locked-folder-overlay');
  if (!overlay) return;
  overlay.classList.remove('open');
  window.setTimeout(function() { if (overlay.isConnected) overlay.remove(); }, 180);
}

function showLockedFolderNotice(folder) {
  closeLockedFolderNotice();
  var overlay = document.createElement('div');
  overlay.className = 'locked-folder-overlay';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-label', 'Eagle 保护文件夹');
  overlay.innerHTML = '<section class="locked-folder-card">' +
    '<div class="locked-folder-mark"><span>' + iconLock() + '</span><small>REMOTE PRIVACY BOUNDARY</small></div>' +
    '<div class="locked-folder-copy"><span>EAGLE PROTECTED</span><h2>' + escapeHtml((folder && folder.name) || '受保护文件夹') + '</h2><p>这个文件夹由 Eagle 密码保护。远程 Viewer 不会索引、搜索、预览或传输其中任何素材。</p></div>' +
    '<div class="locked-folder-rules"><div><strong>0</strong><span>远程可见素材</span></div><div><strong>423</strong><span>API 锁定响应</span></div><div><strong>只读</strong><span>Vault 保持原样</span></div></div>' +
    '<div class="locked-folder-note"><i></i><span>如需访问，请先在本机 Eagle 中解除文件夹密码，再回到 Viewer 重新载入 Vault。</span></div>' +
    '<button type="button" data-close-locked-folder>知道了</button>' +
  '</section>';
  overlay.onclick = function(e) { if (e.target === overlay || e.target.closest('[data-close-locked-folder]')) closeLockedFolderNotice(); };
  overlay.onkeydown = function(e) { if (e.key === 'Escape') closeLockedFolderNotice(); };
  document.body.appendChild(overlay);
  requestAnimationFrame(function() {
    overlay.classList.add('open');
    var button = overlay.querySelector('[data-close-locked-folder]');
    if (button) button.focus({ preventScroll: true });
  });
}

function renderItemsList(subfolders, items, container, emptyMsg) {
  if (!subfolders.length && !items.length) {
    container.innerHTML = '<div class="empty-state">' + iconFolderOutline() + '<span>' + (emptyMsg || '暂无素材') + '</span></div>';
    return;
  }
  var itemIds = items.map(function(it) { return it.id; });
  var allChecked = itemIds.length > 0 && itemIds.every(function(id) { return state.selectedIds.has(id); });
  container.innerHTML = '<div class="list-wrap"><table class="list-table"><thead><tr>' +
    '<th class="col-check"><input type="checkbox" id="listSelectAll" ' + (allChecked ? 'checked' : '') + '></th>' +
    '<th class="col-thumb"></th><th>名称</th><th>路径</th><th>格式</th><th>尺寸</th><th>大小</th><th>创建时间</th><th>修改时间</th><th>标签</th><th>操作</th>' +
    '</tr></thead><tbody></tbody></table></div>';
  var tbody = container.querySelector('tbody');
  subfolders.forEach(function(sub) { renderFolderListRow(sub, tbody); });
  items.forEach(function(item) { renderListRow(item, tbody); });
  var listSelectAll = container.querySelector('#listSelectAll');
  if (listSelectAll) {
    listSelectAll.onclick = function(e) {
      e.stopPropagation();
      if (this.checked) itemIds.forEach(function(id) { state.selectedIds.add(id); });
      else itemIds.forEach(function(id) { state.selectedIds.delete(id); });
      updateBatchBar();
      updateCheckboxesInView();
    };
  }
  renderLoadMoreStatus(container);
}

function renderLoadMoreStatus(container) {
  if (['all', 'recent', 'folder', 'tag', 'search'].indexOf(state.currentView) < 0) return;
  var existing = container.querySelector('.load-more-status');
  if (existing) existing.remove();
  var status = document.createElement('div');
  status.className = 'load-more-status';
  status.textContent = state.incrementalLoading ? '正在加载更多…' : (state.incrementalHasMore ? '继续向下滚动以加载更多' : '已加载全部内容');
  container.appendChild(status);
}

function renderViewSummary() {
  var el = document.getElementById('viewSummary');
  if (!el) return;
  var items = state.currentItems || [];
  if (!items.length) {
    el.hidden = true;
    el.innerHTML = '';
    return;
  }
  var counts = { image: 0, video: 0, document: 0, audio: 0, other: 0 };
  var totalSize = 0;
  var tagged = 0;
  var sourced = 0;
  var domains = {};
  items.forEach(function(item) {
    counts[getViewMediaKind(item)] += 1;
    totalSize += Number(item.size || 0);
    if (item.tags && item.tags.length) tagged += 1;
    if (item.url) {
      sourced += 1;
      var domain = getItemSourceDomain(item);
      if (domain) domains[domain] = (domains[domain] || 0) + 1;
    }
  });
  var parts = [];
  if (state.incrementalHasMore && ['all', 'recent', 'folder', 'tag', 'search'].indexOf(state.currentView) >= 0) {
    parts.push(['已载入', items.length + ' / ' + (state.currentTotal || items.length)]);
  }
  parts.push(['大小', totalSize ? formatSize(totalSize) : '0 B']);
  [
    ['图片', counts.image],
    ['视频', counts.video],
    ['文档', counts.document],
    ['音频', counts.audio],
    ['其他', counts.other]
  ].forEach(function(row) {
    if (row[1]) parts.push(row);
  });
  if (tagged) parts.push(['有标签', tagged]);
  if (sourced) parts.push(['有来源', sourced]);
  var html = parts.map(function(part) {
    return '<span class="view-summary-pill"><strong>' + escapeHtml(part[0]) + '</strong>' + escapeHtml(String(part[1])) + '</span>';
  }).join('');
  el.innerHTML = html;
  el.hidden = false;
}

function getMobileWorkbarTitle() {
  var crumbs = getViewCrumbs();
  var current = crumbs[crumbs.length - 1];
  return (current && current.label) || state.currentTitle || t('library_title');
}

function getMobileWorkbarKind() {
  if (state.currentView === 'folder') return t('folder_view');
  if (state.currentView === 'tag') return t('tag_view');
  if (state.currentView === 'recent') return t('recent_view');
  if (state.currentView === 'search') return t('search_results');
  return t('library_title');
}

function getMobileWorkbarMeta() {
  var loaded = (state.currentItems || []).length;
  var subfolders = (state.currentSubfolders || []).length;
  var total = Number(state.currentTotal || 0);
  var parts = [];
  if (total > 0 && loaded && loaded < total) parts.push(tFmt('loaded_count', { loaded: loaded, total: total }));
  else if (loaded || total) parts.push(tFmt('item_count', { n: total || loaded }));
  else parts.push(t('no_items'));
  if (subfolders) parts.push(tFmt('folder_count', { n: subfolders }));
  if (state.sortKey) {
    var sortKey = 'sort_' + state.sortKey;
    var directionKey = state.sortDir === 'asc' ? 'sort_asc' : 'sort_desc';
    parts.push(t(sortKey) + ' · ' + t(directionKey));
  }
  var filterCount = Object.keys(state.advancedFilters || {}).filter(function(key) {
    return state.advancedFilters[key] !== undefined && state.advancedFilters[key] !== null && state.advancedFilters[key] !== '';
  }).length;
  if (filterCount) parts.push(tFmt('filter_count', { n: filterCount }));
  return parts.join(' · ');
}

function getMobileWorkbarRemoteState() {
  var strip = document.getElementById('remoteStatusStrip');
  var snapshot = null;
  try {
    snapshot = JSON.parse(localStorage.getItem('eagle-viewer-offline-snapshot-meta') || 'null');
  } catch (e) {}
  if (navigator.onLine === false || (strip && !strip.hidden && strip.dataset.state === 'offline')) {
    return {
      state: 'offline',
      label: snapshot && snapshot.savedAt ? '离线快照' : '远程离线'
    };
  }
  if (strip && !strip.hidden && strip.dataset.state === 'checking') {
    return { state: 'checking', label: '检查中' };
  }
  if (snapshot && snapshot.savedAt && window.innerWidth <= 768) {
    return { state: 'ready', label: '快照可用' };
  }
  return { state: 'online', label: 'Vault 在线' };
}

function getMobileSnapshotLabel() {
  var snapshot = null;
  try {
    snapshot = JSON.parse(localStorage.getItem('eagle-viewer-offline-snapshot-meta') || 'null');
  } catch (e) {}
  if (!snapshot || !snapshot.savedAt) return '未保存';
  var diff = Date.now() - Number(snapshot.savedAt || 0);
  if (!isFinite(diff) || diff < 0) return (snapshot.ok || 0) + ' 项 · 刚刚';
  var minutes = Math.floor(diff / 60000);
  var age = minutes < 1 ? '刚刚' : (minutes < 60 ? minutes + '分钟前' : (minutes < 1440 ? Math.floor(minutes / 60) + '小时前' : Math.floor(minutes / 1440) + '天前'));
  return (snapshot.ok || 0) + ' 项 · ' + age;
}

function updateMobileWorkbar() {
  var el = document.getElementById('mobileWorkbar');
  if (!el) return;
  var remote = getMobileWorkbarRemoteState();
  var filterSpecs = typeof getFilterChipSpecs === 'function' ? getFilterChipSpecs(state.advancedFilters || {}) : [];
  var filterHtml = filterSpecs.length
    ? '<div class="mobile-workbar-filters" aria-label="当前筛选">' +
        filterSpecs.map(function(spec) {
          return '<button type="button" data-clear-filter="' + escapeHtml(spec.key) + '">' +
            '<span>' + escapeHtml(spec.label) + '</span><strong>' + escapeHtml(String(spec.value)) + '</strong>' + iconClose() +
          '</button>';
        }).join('') +
        '<button type="button" class="mobile-workbar-clear" data-clear-all-filters>清空</button>' +
      '</div>'
    : '';
  el.hidden = false;
  el.dataset.state = remote.state;
  var backHtml = canNavigateBackInApp()
    ? '<button type="button" class="mobile-workbar-back" data-mobile-workbar-action="back" aria-label="返回上个视图">' + iconChevronLeft() + '</button>'
    : '';
  el.innerHTML =
    backHtml +
    '<div class="mobile-workbar-main">' +
      '<strong title="' + escapeHtml(getMobileWorkbarTitle()) + '">' + escapeHtml(getMobileWorkbarTitle()) + '</strong>' +
      '<small>' + escapeHtml(getMobileWorkbarMeta()) + '</small>' +
    '</div>' +
    '<div class="mobile-workbar-actions">' +
      '<button type="button" data-mobile-workbar-action="search" aria-label="打开搜索">' + iconSearch() + '</button>' +
      '<button type="button" data-mobile-workbar-action="more" aria-label="偏好设置">' + iconSliders() + '</button>' +
    '</div>' +
    filterHtml;
}

function getSourceDomain(url) {
  var raw = String(url || '').trim();
  if (!raw) return '';
  try {
    return new URL(raw).hostname.replace(/^www\./, '').toLowerCase();
  } catch (e) {
    return raw.replace(/^https?:\/\//i, '').replace(/^www\./i, '').split('/')[0].toLowerCase();
  }
}

function getItemSourceDomain(item) {
  return String((item && item.sourceDomain) || '').trim().toLowerCase() || getSourceDomain(item && item.url);
}

function updateContentTitle() {
  var titleEl = document.getElementById('contentTitle');
  if (!titleEl) return;
  renderContentCrumbs();
  titleEl.textContent = state.currentTotal >= 0 ? state.currentTotal + ' 项' : '';
  renderViewSummary();
  updateMobileWorkbar();
  updateSidebarCounts();
  if (EagleViewer.modules.interactions && EagleViewer.modules.interactions.syncMobileTabbar) {
    EagleViewer.modules.interactions.syncMobileTabbar();
  }
}

function updateSidebarCounts() {
  var allCount = document.getElementById('allItemsCount');
  var mobileMoreBadge = document.getElementById('mobileMoreBadge');
  var footerMeta = document.getElementById('sidebarFooterMeta');
  if (allCount && state.currentView === 'all') allCount.textContent = state.currentTotal || '';
  if (footerMeta) {
    var totalCount = allCount && allCount.textContent ? allCount.textContent : (state.currentTotal || '');
    footerMeta.textContent = totalCount ? ('Eagle 资源库 · ' + totalCount + ' 项') : 'Eagle 资源库 · 只读';
  }
  if (mobileMoreBadge) {
    mobileMoreBadge.textContent = '';
    mobileMoreBadge.hidden = true;
    mobileMoreBadge.title = '';
  }
}

function getOfflineSnapshotBannerHtml() {
  var remoteStrip = document.getElementById('remoteStatusStrip');
  var stripVisible = remoteStrip && !remoteStrip.hidden;
  if (stripVisible) return '';
  var offline = navigator.onLine === false;
  var snapshotMeta = null;
  try {
    snapshotMeta = JSON.parse(localStorage.getItem('eagle-viewer-offline-snapshot-meta') || 'null');
  } catch (e) {}
  if (!offline) return '';
  var title = '正在浏览离线 / 缓存结果';
  var message = snapshotMeta && snapshotMeta.savedAt
    ? ('最近快照 ' + new Date(snapshotMeta.savedAt).toLocaleString('zh-CN') + ' · ' + (snapshotMeta.ok || 0) + ' 项；重连后刷新实时 Vault。')
    : '当前结果可能不是实时远程 Vault；重连后刷新最新索引。';
  return '<div class="offline-snapshot-banner" data-state="offline">' +
    '<span class="offline-snapshot-dot"></span>' +
    '<div><strong>' + escapeHtml(title) + '</strong><small>' + escapeHtml(message) + '</small></div>' +
    '<button type="button" id="offlineBannerRetryBtn">重连</button>' +
  '</div>';
}

function bindOfflineSnapshotBanner() {
  var retry = document.getElementById('offlineBannerRetryBtn');
  if (retry) retry.onclick = function() {
    if (EagleViewer.modules.interactions && EagleViewer.modules.interactions.checkRemoteStatus) {
      EagleViewer.modules.interactions.checkRemoteStatus({ reload: false, quietStrip: false, message: '正在检查远程 Vault…' });
    }
  };
}

function appendItemsToGrid(items) {
  var body = document.getElementById('contentBody');
  var masonry = body ? body.querySelector('.masonry') : null;
  if (!masonry) return false;
  var visibleItems = getFilteredItemsForView(items);
  visibleItems.forEach(function(item) { renderItemCard(item, masonry); });
  applyMasonryColumnCount(masonry, masonry.children.length);
  renderLoadMoreStatus(body.firstElementChild || body);
  updateCheckboxesInView();
  focusPendingItemWhenLoaded();
  return true;
}

function getGridThumbWidth() {
  var w = gridDensity;
  if (window.innerWidth <= 600) {
    w = Math.max(108, Math.min(168, Math.round(w * 0.74)));
  } else if (window.innerWidth <= 1024) {
    w = Math.max(136, Math.min(200, Math.round(w * 0.86)));
  }
  return w;
}

function applyWaterfallLayout(masonry) {
  if (!masonry) return;
  var cards = Array.prototype.slice.call(masonry.children).filter(function(child) {
    return child.classList.contains('card');
  });
  if (!cards.length || masonry.classList.contains('compact-grid')) {
    masonry.classList.remove('is-waterfall');
    masonry.style.position = '';
    masonry.style.height = '';
    cards.forEach(function(card) {
      card.style.position = '';
      card.style.width = '';
      card.style.left = '';
      card.style.top = '';
      var t = card.querySelector('.card-thumb');
      if (t) t.style.height = '';
    });
    return;
  }
  var available = masonry.clientWidth;
  if (!available) return;
  var gap = window.innerWidth <= 768 ? 10 : 12;
  var target = getGridThumbWidth();
  var cols = Math.max(2, Math.floor((available + gap) / (target + gap)));
  var colW = (available - gap * (cols - 1)) / cols;
  var colHeights = new Array(cols).fill(0);
  var hideDetails = document.body.classList.contains('hide-card-details');
  var sampleDetails = !hideDetails ? masonry.querySelector('.card-details') : null;
  var detailsH = sampleDetails ? sampleDetails.offsetHeight : 0;

  cards.forEach(function(card) {
    var ratio = Number(card.dataset.aspectRatio || 1) || 1;
    var thumbH = Math.round(colW / ratio);
    var thumbEl = card.querySelector('.card-thumb');
    if (thumbEl) thumbEl.style.height = thumbH + 'px';
    var detailsEl = !hideDetails ? card.querySelector('.card-details') : null;
    var thisDetailsH = detailsEl ? (detailsEl.offsetHeight || detailsH) : 0;
    var cardH = thumbH + thisDetailsH + 2;
    var minCol = 0;
    for (var c = 1; c < cols; c++) {
      if (colHeights[c] < colHeights[minCol]) minCol = c;
    }
    var left = Math.round(minCol * (colW + gap));
    var top = Math.round(colHeights[minCol]);
    card.style.position = 'absolute';
    card.style.width = Math.floor(colW) + 'px';
    card.style.left = left + 'px';
    card.style.top = top + 'px';
    colHeights[minCol] = top + cardH + gap;
  });

  var maxH = Math.max.apply(null, colHeights);
  masonry.classList.add('is-waterfall');
  masonry.style.position = 'relative';
  masonry.style.height = Math.max(0, maxH - gap) + 'px';
}

function applyMasonryColumnCount(masonry, itemCount) {
  if (!masonry) return;
  masonry.style.columnCount = '';
  masonry.style.maxWidth = '';
  masonry.style.margin = '';
  masonry.style.setProperty('--thumb-w', getGridThumbWidth() + 'px');
  applyWaterfallLayout(masonry);
}

function getJustifiedTargetHeight() {
  var raw = gridDensity;
  return window.innerWidth <= 768 ? Math.max(104, Math.min(178, raw * 0.78)) : Math.max(116, Math.min(260, raw));
}

function applyJustifiedLayout(gallery) {
  if (!gallery) return;
  var cards = Array.prototype.slice.call(gallery.children).filter(function(child) {
    return child.classList.contains('card') || child.classList.contains('folder-card');
  });
  if (!cards.length) return;
  var available = gallery.clientWidth;
  if (!available) return;
  var gap = window.innerWidth <= 768 ? 6 : 10;
  var target = getJustifiedTargetHeight();
  cards.forEach(function(card) {
    card.style.width = '';
    card.style.flexBasis = '';
    card.style.height = '';
    var thumb = card.querySelector('.card-thumb');
    if (thumb) thumb.style.height = '';
  });
  var cursor = 0;
  while (cursor < cards.length) {
    var row = [];
    var ratioSum = 0;
    while (cursor < cards.length) {
      var card = cards[cursor];
      var ratio = Number(card.dataset.aspectRatio || 1) || 1;
      row.push({ card: card, ratio: ratio });
      ratioSum += ratio;
      cursor += 1;
      if ((ratioSum * target) + (gap * (row.length - 1)) >= available) break;
    }
    var isLast = cursor >= cards.length;
    var fitted = (available - gap * (row.length - 1)) / Math.max(ratioSum, 0.1);
    var rowHeight = isLast && fitted > target * 1.18 ? target : Math.max(target * 0.72, Math.min(target * 1.32, fitted));
    row.forEach(function(entry) {
      var width = Math.max(72, Math.floor(entry.ratio * rowHeight));
      entry.card.style.flexBasis = width + 'px';
      entry.card.style.width = width + 'px';
      var thumb = entry.card.querySelector('.card-thumb');
      if (thumb) thumb.style.height = Math.round(rowHeight) + 'px';
      else if (entry.card.classList.contains('folder-card')) entry.card.style.height = Math.round(rowHeight) + 'px';
    });
  }
}

function refreshMasonryLayout() {
  if (state.viewMode === 'justified') {
    applyJustifiedLayout(document.querySelector('.justified-gallery'));
    return;
  }
  if (state.viewMode !== 'grid') return;
  var masonry = document.querySelector('.masonry');
  if (!masonry) return;
  applyMasonryColumnCount(masonry, masonry.children.length);
}

function useCompactGridLayout() {
  if (!state.currentItems.length) return false;
  return state.currentItems.every(function(item) {
    return !(item.hasThumbnail || isImageExt(item.ext));
  });
}
