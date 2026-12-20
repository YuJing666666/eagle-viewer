'use strict';

function createAudioPreviewCard(item, fileUrl, overlay) {
  var card = document.createElement('div');
  card.className = 'preview-audio-card';
  var meta = [];
  if (item.ext) meta.push(String(item.ext).toUpperCase());
  if (item.duration) meta.push(formatMediaDuration(item.duration));
  if (item.bpm) meta.push(Math.round(item.bpm) + ' BPM');
  if (item.size) meta.push(formatSize(item.size));
  card.innerHTML =
    '<div class="preview-audio-art">' + iconPlay() + '<i></i><i></i><i></i><i></i></div>' +
    '<div class="preview-audio-main">' +
      '<span>音频预览</span>' +
      '<strong>' + escapeHtml(item.name || '未命名音频') + '</strong>' +
      '<small>' + escapeHtml(meta.join(' · ') || 'Audio') + '</small>' +
    '</div>';
  var audio = document.createElement('audio');
  audio.controls = true;
  audio.preload = 'metadata';
  audio.src = fileUrl;
  audio.onloadedmetadata = function() { clearPreviewStatus(overlay); };
  audio.onerror = function() { setPreviewStatus(overlay, '音频预览失败，请下载后查看'); };
  card.appendChild(audio);
  return card;
}

function renderOoxmlTable(rows, columns, compact) {
  var visibleRows = (rows || []).slice(0, compact ? 6 : 60);
  var visibleColumns = (columns || []).slice(0, compact ? 6 : 20);
  if (!visibleRows.length || !visibleColumns.length) return '<div class="ooxml-empty">表格中没有可显示的单元格</div>';
  var head = '<th class="row-number"></th>' + visibleColumns.map(function(column) { return '<th>' + escapeHtml(column) + '</th>'; }).join('');
  var body = visibleRows.map(function(row, rowIndex) {
    return '<tr><th class="row-number">' + (rowIndex + 1) + '</th>' + visibleColumns.map(function(_, columnIndex) {
      return '<td title="' + escapeHtml(row[columnIndex] || '') + '">' + escapeHtml(row[columnIndex] || '') + '</td>';
    }).join('') + '</tr>';
  }).join('');
  return '<div class="ooxml-sheet-scroll"><table class="ooxml-sheet-grid"><thead><tr>' + head + '</tr></thead><tbody>' + body + '</tbody></table></div>';
}

function renderOoxmlDocx(preview, compact) {
  var blocks = (preview.blocks || []).slice(0, compact ? 5 : 120);
  if (!blocks.length) return '<div class="ooxml-empty">文档中没有可提取的正文</div>';
  return '<article class="ooxml-doc-page">' + blocks.map(function(block) {
    if (block.type === 'table') return '<div class="ooxml-doc-table">' + renderOoxmlTable(block.rows || [], (block.rows && block.rows[0] || []).map(function(_, index) { return String(index + 1); }), compact) + '</div>';
    if (block.type === 'heading') {
      var level = Math.max(1, Math.min(6, Number(block.level) || 1));
      return '<h' + level + '>' + escapeHtml(block.text || '') + '</h' + level + '>';
    }
    return '<p>' + escapeHtml(block.text || '') + '</p>';
  }).join('') + '</article>';
}

function renderOoxmlXlsx(preview, compact) {
  var tabs = (preview.sheetNames || []).slice(0, compact ? 2 : 8).map(function(name, index) {
    return '<span class="ooxml-sheet-tab' + (index === 0 ? ' active' : '') + '">' + escapeHtml(name) + '</span>';
  }).join('');
  return '<div class="ooxml-workbook"><div class="ooxml-sheet-tabs">' + tabs + '</div>' + renderOoxmlTable(preview.rows || [], preview.columns || [], compact) + '</div>';
}

function renderOoxmlPptx(preview, compact) {
  var slides = (preview.slides || []).slice(0, compact ? 1 : 12);
  if (!slides.length) return '<div class="ooxml-empty">演示文稿中没有可提取的文字</div>';
  return '<div class="ooxml-slide-deck">' + slides.map(function(slide) {
    var lines = (slide.lines || []).slice(0, compact ? 5 : 40);
    return '<article class="ooxml-slide"><span class="ooxml-slide-number">' + String(slide.number || '') + '</span>' +
      '<div><h2>' + escapeHtml(slide.title || ('Slide ' + slide.number)) + '</h2>' +
      lines.slice(1).map(function(line) { return '<p>' + escapeHtml(line) + '</p>'; }).join('') + '</div></article>';
  }).join('') + '</div>';
}

function renderXmindTopic(topic, depth, budget) {
  if (!topic || budget.remaining <= 0) return '';
  budget.remaining -= 1;
  var children = (topic.children || []).filter(Boolean);
  var childHtml = '';
  if (depth < budget.maxDepth && children.length && budget.remaining > 0) {
    childHtml = '<ul>' + children.map(function(child) {
      var branch = renderXmindTopic(child, depth + 1, budget);
      return branch ? '<li>' + branch + '</li>' : '';
    }).join('') + '</ul>';
  }
  return '<div class="xmind-topic depth-' + Math.min(depth, 6) + '"><span>' + escapeHtml(topic.title || '未命名主题') + '</span></div>' + childHtml;
}

function renderXmindPreview(preview, compact) {
  var sheets = (preview.sheets || []).slice(0, compact ? 1 : 8);
  if (!sheets.length) return '<div class="ooxml-empty">导图中没有可读取的主题</div>';
  var budget = { remaining: compact ? 18 : 360, maxDepth: compact ? 2 : 12 };
  return '<div class="xmind-deck">' + sheets.map(function(sheet, sheetIndex) {
    if (budget.remaining <= 0) return '';
    return '<article class="xmind-sheet">' +
      '<header><span>CANVAS ' + String(sheetIndex + 1).padStart(2, '0') + '</span><strong>' + escapeHtml(sheet.title || ('画布 ' + (sheetIndex + 1))) + '</strong></header>' +
      '<div class="xmind-map"><div class="xmind-tree">' + renderXmindTopic(sheet.root, 0, budget) + '</div></div>' +
    '</article>';
  }).join('') + '</div>';
}

function renderDocumentPreviewContent(preview, compact) {
  if (!preview) return '<div class="ooxml-empty">无法读取文档结构</div>';
  if (preview.kind === 'doc') return renderOoxmlDocx(preview, compact);
  if (preview.kind === 'docx') return renderOoxmlDocx(preview, compact);
  if (preview.kind === 'xlsx') return renderOoxmlXlsx(preview, compact);
  if (preview.kind === 'pptx') return renderOoxmlPptx(preview, compact);
  if (preview.kind === 'xmind') return renderXmindPreview(preview, compact);
  return '<div class="ooxml-empty">暂不支持这种文档结构</div>';
}

function getDocumentPreviewSummary(preview) {
  if (!preview) return '只读结构预览';
  var summary = preview.summary || {};
  if (preview.kind === 'doc') return (summary.blocks || 0) + ' 个可读段落 · 旧版 Word';
  if (preview.kind === 'docx') return (summary.blocks || 0) + ' 个内容块';
  if (preview.kind === 'xlsx') return (preview.activeSheet || '首个工作表') + ' · ' + (summary.rows || 0) + ' × ' + (summary.columns || 0);
  if (preview.kind === 'pptx') return (summary.slides || 0) + ' 张幻灯片';
  if (preview.kind === 'xmind') return (summary.sheets || 0) + ' 张画布 · ' + (summary.nodes || 0) + ' 个主题';
  return '只读结构预览';
}

// Fit is relative to the viewport. 1:1 maps each source pixel to one CSS pixel.
function addImagePreviewTools(overlay, img, stage) {
  const toolbar = document.createElement('div');
  toolbar.className = 'preview-tools preview-image-tools';
  toolbar.setAttribute('aria-label','图片预览工具');
  toolbar.innerHTML = '<button data-preview-tool="zoom-out" title="缩小（−）">−</button>' +
    '<button data-preview-tool="fit" title="适应窗口（0）">适应</button>' +
    '<button data-preview-tool="actual" title="原始尺寸（1）">1:1</button>' +
    '<button data-preview-tool="zoom-in" title="放大（+）">＋</button>';
  overlay.append(toolbar);
  const fitButton=toolbar.querySelector('[data-preview-tool="fit"]');
  let fit = EagleViewer.prefs?.get()?.previewInitialZoom !== 'actual';
  let scale=1, x=0, y=0, drag=null;
  const clamp = (n,max)=>Math.min(max,Math.max(-max,n));
  function draw() {
    if (!img.naturalWidth || !stage.clientWidth) return;
    const w=img.naturalWidth, h=img.naturalHeight;
    if (fit) scale=Math.min(1,stage.clientWidth/w,stage.clientHeight/h);
    const limitX=Math.max(0,(w*scale-stage.clientWidth)/2);
    const limitY=Math.max(0,(h*scale-stage.clientHeight)/2);
    x=clamp(x,limitX);
    y=clamp(y,limitY);
    img.style.width=w*scale+'px';
    img.style.height=h*scale+'px';
    img.style.transform='translate3d('+x+'px,'+y+'px,0)';
    img.classList.toggle('is-zoomed',!!(limitX||limitY));
    fitButton.textContent=(fit?'适应 ':'')+Math.round(scale*100)+'%';
    toolbar.querySelector('[data-preview-tool="actual"]').setAttribute('aria-pressed',String(scale===1));
  }
  function zoom(value,event) {
    const rect=stage.getBoundingClientRect();
    const next=Math.max(Math.min(.05,rect.width/img.naturalWidth,rect.height/img.naturalHeight),Math.min(value,16));
    const dx=event?event.clientX-rect.left-rect.width/2:0;
    const dy=event?event.clientY-rect.top-rect.height/2:0;
    x=dx-(dx-x)*next/scale;
    y=dy-(dy-y)*next/scale;
    scale=next;
    fit=false;
    draw();
    if (scale > 1.25 && typeof img._upgradeToOriginal === 'function') img._upgradeToOriginal();
  }
  function action(key) {
    if (key==='zoom-in') zoom(scale*1.25);
    if (key==='zoom-out') zoom(scale/1.25);
    if (key==='actual' || key==='fit') {
      fit=key==='fit';
      scale=1;
      x=y=0;
      draw();
      if (key==='actual' && typeof img._upgradeToOriginal === 'function') img._upgradeToOriginal();
    }
  }
  toolbar.onclick=e=>action(e.target.dataset.previewTool);
  overlay.onwheel=e=>{
    e.preventDefault();
    if (img.naturalWidth) zoom(scale*Math.exp(-clamp(e.deltaY*(e.deltaMode?16:1),200)*.002),e);
  };
  const points=new Map();
  let distance=0;
  function pinch(e) {
    if (e.pointerType!=='touch') return;
    points.set(e.pointerId,e);
    if (points.size!==2) return;
    const [a,b]=points.values();
    const d=Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY);
    drag=null;
    if (distance && img.naturalWidth) zoom(scale*d/distance,{
      clientX:(a.clientX+b.clientX)/2,clientY:(a.clientY+b.clientY)/2
    });
    distance=d;
  }
  stage.onpointerdown=e=>{
    if (e.pointerType==='touch') {
      e.target.setPointerCapture(e.pointerId);
      pinch(e);
    }
  };
  stage.onpointermove=e=>{if(points.has(e.pointerId)) pinch(e);};
  stage.onpointerup=stage.onpointercancel=e=>{points.delete(e.pointerId);distance=0;};
  img.draggable=false;
  img.ondblclick=e=>{
    if (fit && scale!==1) zoom(1,e);
    else if (fit) zoom(2,e);
    else action('fit');
  };
  img.onpointerdown=e=>{
    if (e.button || !img.classList.contains('is-zoomed')) return;
    img.setPointerCapture(e.pointerId);
    drag={id:e.pointerId,x:e.clientX-x,y:e.clientY-y};
    img.classList.add('is-panning');
  };
  img.onpointermove=e=>{
    if (drag?.id!==e.pointerId) return;
    x=e.clientX-drag.x;
    y=e.clientY-drag.y;
    draw();
  };
  img.onlostpointercapture=()=>{drag=null;img.classList.remove('is-panning');};
  const keys={'+':'zoom-in','=':'zoom-in','-':'zoom-out','0':'fit','1':'actual'};
  function keydown(e) {
    if (e.ctrlKey || e.metaKey || e.altKey || !keys[e.key]) return;
    e.preventDefault();
    e.stopPropagation();
    action(keys[e.key]);
  }
  img.addEventListener('load',draw);
  const observer=new ResizeObserver(draw);
  observer.observe(stage);
  document.addEventListener('keydown',keydown,true);
  overlay._cleanup.push(()=>{
    observer.disconnect();
    document.removeEventListener('keydown',keydown,true);
  });
}

var _previewPrefetched = new Set();
function getFastPreviewUrl(item) {
  if (!item || !item.id) return '';
  var ext = String(item.ext || '').toLowerCase();
  if (ext === 'svg' || ext === 'gif') return API + '/api/items/' + encodeURIComponent(item.id) + '/file';
  var w = window.innerWidth <= 768 ? 1200 : ((window.devicePixelRatio || 1) > 1.5 ? 2400 : 1600);
  return API + '/api/items/' + encodeURIComponent(item.id) + '/preview?w=' + w;
}
function prefetchAdjacentPreviews(item) {
  if (typeof getPreviewableItems !== 'function' || typeof getPreviewIndex !== 'function') return;
  var items = getPreviewableItems();
  var idx = getPreviewIndex(item, items);
  if (idx < 0) return;
  [items[idx + 1], items[idx - 1]].forEach(function(sibling) {
    if (!sibling || !isImageExt(sibling.ext)) return;
    var url = getFastPreviewUrl(sibling);
    if (!url || _previewPrefetched.has(url)) return;
    if (_previewPrefetched.size > 80) _previewPrefetched.clear();
    _previewPrefetched.add(url);
    var warm = new Image();
    warm.decoding = 'async';
    warm.src = url;
  });
}

async function previewItem(item, fileUrl) {
  window.galleryTools?.remember(item.id);
  rememberFocusedItem(item);
  if (EagleViewer.modules.interactions && EagleViewer.modules.interactions.rememberViewedItem) {
    EagleViewer.modules.interactions.rememberViewedItem(item);
  }
  var ext = (item.ext || '').toLowerCase();
  var isVideo = PREVIEW_VIDEO_EXTS.indexOf(ext) >= 0;
  var isAudio = PREVIEW_AUDIO_EXTS.indexOf(ext) >= 0;
  var isImage = PREVIEW_IMAGE_EXTS.indexOf(ext) >= 0;
  var isPdf = ext === 'pdf';
  var isText = ext === 'txt';
  var el;
  var overlay;
  if (isVideo) {
    overlay = createPreviewOverlay();
    overlay.dataset.previewItemId = item.id || '';
    addPreviewInfoHud(overlay, item);
    addPreviewNavigation(overlay, item);
    addPreviewMobileActions(overlay, item);
    setPreviewStatus(overlay, '视频加载中…');
    el = document.createElement('video');
    el.controls = true;
    el.preload = 'metadata';
    el.autoplay = true;
    el.src = fileUrl;
    el.onloadeddata = function() { clearPreviewStatus(overlay); };
    el.onerror = function() { setPreviewStatus(overlay, '视频预览失败，请下载后查看'); };
  } else if (isAudio) {
    overlay = createPreviewOverlay();
    overlay.dataset.previewItemId = item.id || '';
    addPreviewInfoHud(overlay, item);
    addPreviewNavigation(overlay, item);
    addPreviewMobileActions(overlay, item);
    setPreviewStatus(overlay, '音频加载中…');
    el = createAudioPreviewCard(item, fileUrl, overlay);
  } else if (isImage) {
    overlay = createPreviewOverlay();
    overlay.dataset.previewItemId = item.id || '';
    addPreviewInfoHud(overlay, item);
    addPreviewNavigation(overlay, item);
    addPreviewMobileActions(overlay, item);
    el = document.createElement('img');
    var thumbnailUrl = API + '/api/items/' + encodeURIComponent(item.id || '') + '/thumbnail';
    var fastPreviewUrl = getFastPreviewUrl(item) || fileUrl;
    var usingThumbnailFallback = false;
    var originalRequested = false;
    var imageScroll = document.createElement('div');
    imageScroll.className = 'preview-image-scroll';
    var isDirectOriginal = fastPreviewUrl === fileUrl;

    el._upgradeToOriginal = function() {
      if (originalRequested || el.dataset.previewSource === 'original') return;
      originalRequested = true;
      var fullImg = new Image();
      fullImg.onload = function() {
        if (!document.body.contains(overlay) || overlay.dataset.previewItemId !== (item.id || '')) return;
        el.dataset.previewSource = 'original';
        el.src = fileUrl;
      };
      fullImg.src = fileUrl;
    };

    if (isDirectOriginal) {
      setPreviewStatus(overlay, '图片加载中…');
      el.dataset.previewSource = 'original';
      el.src = fileUrl;
      el.onload = function() {
        clearPreviewStatus(overlay);
        prefetchAdjacentPreviews(item);
      };
      el.onerror = function() {
        if (!usingThumbnailFallback && item.id) {
          usingThumbnailFallback = true;
          el.dataset.previewSource = 'thumbnail';
          setPreviewStatus(overlay, '原图不可用，正在打开缩略图…');
          el.src = thumbnailUrl;
          return;
        }
        setPreviewStatus(overlay, '图片预览不可用；请重连远程 Vault 后重试');
      };
    } else {
      // Show already-cached thumbnail immediately (0ms first frame), then upgrade seamlessly to screen-sized WebP.
      el.dataset.previewSource = 'thumbnail';
      el.src = thumbnailUrl;
      el.onerror = function() {
        if (el.dataset.previewSource === 'thumbnail' && !usingThumbnailFallback) {
          usingThumbnailFallback = true;
          setPreviewStatus(overlay, '图片加载中…');
        }
      };
      var hdImg = new Image();
      hdImg.decoding = 'async';
      hdImg.onload = function() {
        if (!document.body.contains(overlay) || overlay.dataset.previewItemId !== (item.id || '')) return;
        if (el.dataset.previewSource !== 'original') {
          el.dataset.previewSource = 'preview';
          el.src = fastPreviewUrl;
        }
        clearPreviewStatus(overlay);
        prefetchAdjacentPreviews(item);
      };
      hdImg.onerror = function() {
        if (!document.body.contains(overlay) || overlay.dataset.previewItemId !== (item.id || '')) return;
        el._upgradeToOriginal();
      };
      hdImg.src = fastPreviewUrl;
    }
    addImagePreviewTools(overlay, el, imageScroll);
  } else if (isPdf) {
    overlay = createPreviewOverlay();
    overlay.dataset.previewItemId = item.id || '';
    addPreviewInfoHud(overlay, item);
    addPreviewNavigation(overlay, item);
    addPreviewMobileActions(overlay, item);
    setPreviewStatus(overlay, 'PDF 加载中…');
    el = document.createElement('iframe');
    el.src = fileUrl;
    el.loading = 'lazy';
    el.title = item.name || 'PDF Preview';
    el.onload = function() { clearPreviewStatus(overlay); };
  } else if (isText) {
    overlay = createPreviewOverlay();
    overlay.dataset.previewItemId = item.id || '';
    addPreviewInfoHud(overlay, item);
    addPreviewNavigation(overlay, item);
    addPreviewMobileActions(overlay, item);
    var pre = document.createElement('pre');
    pre.textContent = '加载中…';
    overlay.appendChild(pre);
    try {
      var response = await fetch(fileUrl);
      if (handleAuthResponse(response)) {
        closePreviewOverlay(overlay);
        return;
      }
      if (!response.ok) throw new Error('无法读取文本内容');
      pre.textContent = await response.text();
    } catch (err) {
      pre.textContent = '文本预览失败：' + (err && err.message ? err.message : '请下载后查看');
    }
    return;
  } else {
    window.open(fileUrl, '_blank');
    return;
  }
  if (isImage) {
    imageScroll.appendChild(el);
    overlay.appendChild(imageScroll);
  } else {
    overlay.appendChild(el);
  }
}
