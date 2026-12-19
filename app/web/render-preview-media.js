'use strict';

function addVideoPreviewTools(overlay, video) {
  var rotation = 0;
  var flipped = false;
  var rates = [0.5, 1, 1.25, 1.5, 2];
  var rateIndex = 1;
  var toolbar = document.createElement('div');
  toolbar.className = 'preview-tools preview-video-tools';
  toolbar.setAttribute('aria-label', '视频预览工具');
  toolbar.innerHTML =
    '<button type="button" data-preview-tool="flip" aria-label="水平翻转" aria-pressed="false">↔</button>' +
    '<button type="button" data-preview-tool="rotate" aria-label="顺时针旋转 90 度">↻</button>' +
    '<i aria-hidden="true"></i>' +
    '<button type="button" data-preview-tool="rate" aria-label="切换播放速度">1×</button>' +
    '<button type="button" data-preview-tool="loop" aria-label="循环播放" aria-pressed="false">循环</button>';
  var flipButton = toolbar.querySelector('[data-preview-tool="flip"]');
  var rotateButton = toolbar.querySelector('[data-preview-tool="rotate"]');
  var rateButton = toolbar.querySelector('[data-preview-tool="rate"]');
  var loopButton = toolbar.querySelector('[data-preview-tool="loop"]');

  function applyTransform() {
    var transforms = [];
    if (rotation) transforms.push('rotate(' + rotation + 'deg)');
    if (flipped) transforms.push('scaleX(-1)');
    setPreviewContentBaseTransform(video, transforms.join(' '));
    overlay.dataset.previewRotation = String(rotation);
    overlay.dataset.previewFlipped = flipped ? '1' : '0';
  }

  flipButton.onclick = function(e) {
    e.stopPropagation();
    flipped = !flipped;
    flipButton.classList.toggle('active', flipped);
    flipButton.setAttribute('aria-pressed', flipped ? 'true' : 'false');
    applyTransform();
  };
  rotateButton.onclick = function(e) {
    e.stopPropagation();
    rotation = (rotation + 90) % 360;
    rotateButton.title = rotation ? ('已旋转 ' + rotation + '°') : '顺时针旋转 90 度';
    applyTransform();
  };
  rateButton.onclick = function(e) {
    e.stopPropagation();
    rateIndex = (rateIndex + 1) % rates.length;
    video.playbackRate = rates[rateIndex];
    rateButton.textContent = rates[rateIndex] + '×';
    rateButton.title = '播放速度 ' + rates[rateIndex] + '×';
  };
  loopButton.onclick = function(e) {
    e.stopPropagation();
    video.loop = !video.loop;
    loopButton.classList.toggle('active', video.loop);
    loopButton.setAttribute('aria-pressed', video.loop ? 'true' : 'false');
  };
  overlay.appendChild(toolbar);
}

function getPreviewableItems() {
  return (window.discovery?.items || state.currentItems || []).filter(function(item) { return isItemPreviewable(item); });
}

function getPreviewIndex(item, items) {
  if (!item || !item.id) return -1;
  for (var i = 0; i < items.length; i++) {
    if (items[i].id === item.id) return i;
  }
  return -1;
}

function previewSibling(item, direction) {
  var items = getPreviewableItems();
  var idx = getPreviewIndex(item, items);
  if (idx < 0) return;
  var next = idx + direction;
  if (next < 0 || next >= items.length) return;
  var nextItem = items[next];
  transitionToPreviewItem(nextItem);
}

function transitionToPreviewItem(item) {
  if (!item) return;
  document.querySelectorAll('.preview-overlay').forEach(function(existing) {
    existing.dataset.suppressReturnFocus = '1';
    existing.dataset.previewTransition = '1';
  });
  renderModule.previewItem(item, API + '/api/items/' + item.id + '/file');
}

function getPreviewContentElement(overlay) {
  return overlay && overlay.querySelector(':scope > img, :scope > video, :scope > iframe, :scope > pre, :scope > .preview-audio-card, :scope > .preview-font-studio, :scope > .ooxml-preview-stage, :scope > .cached-asset-preview');
}

function setPreviewContentBaseTransform(content, transform) {
  if (!content) return;
  content.dataset.previewBaseTransform = transform || '';
  content.style.transform = transform || '';
}

function restorePreviewContentBaseTransform(content) {
  if (!content) return;
  content.style.transform = content.dataset.previewBaseTransform || '';
}

function setPreviewSwipeOffset(overlay, dx) {
  var content = getPreviewContentElement(overlay);
  if (!content) return;
  overlay.classList.add('preview-swiping');
  content.style.transform = 'translate3d(' + Math.max(-34, Math.min(34, dx * 0.18)) + 'px,0,0) scale(.992)';
}

function resetPreviewSwipeOffset(overlay) {
  var content = getPreviewContentElement(overlay);
  overlay.classList.remove('preview-swiping');
  restorePreviewContentBaseTransform(content);
}

function setPreviewDismissOffset(overlay, dy) {
  var content = getPreviewContentElement(overlay);
  if (!content) return;
  var offset = Math.max(0, Math.min(142, dy * 0.58));
  var scale = Math.max(0.92, 1 - offset / 900);
  var alpha = Math.max(0.42, 0.88 - offset / 260);
  overlay.classList.add('preview-dismissing');
  overlay.style.background = 'rgba(0,0,0,' + alpha.toFixed(2) + ')';
  content.style.transform = 'translate3d(0,' + offset + 'px,0) scale(' + scale.toFixed(3) + ')';
}

function resetPreviewDismissOffset(overlay) {
  var content = getPreviewContentElement(overlay);
  overlay.classList.remove('preview-dismissing');
  overlay.style.background = '';
  restorePreviewContentBaseTransform(content);
}
