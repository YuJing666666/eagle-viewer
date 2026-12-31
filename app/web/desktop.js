(() => {
  'use strict';
  const card = '.card[data-item-id], tr.item-row[data-item-id]';
  const editable = 'input,textarea,select,[contenteditable=true]';
  const blocked = () => document.querySelector('.ds-page[data-mode=visual],dialog[open],.compare-overlay,.preview-overlay,#prefsModal:not([hidden]),.mobile-more-overlay.open');
  const gallery = document.getElementById('contentBody');
  const folderAt = target => target.closest('.folder-card:not(.locked)')?.dataset.destination || target.closest('.folder-row:not(.locked)')?.parentElement.dataset.folderId;
  const currentFolder = () => state.currentView === 'folder' ? state.currentFolderId : null;
  const pick = document.createElement('dialog');
  pick.className = 'ev-picker';
  pick.innerHTML = '<header><input type="search" autocomplete="off" aria-label="快速查找"><button aria-label="关闭">×</button></header><nav></nav><section></section><footer>Tab 切换　↑ ↓ 移动　Enter 确认　Esc 关闭</footer>';
  document.body.append(pick);
  const input = pick.querySelector('input');
  const results = pick.querySelector('section');
  const tabs = pick.querySelector('nav');
  pick.querySelector('button').onclick = () => pick.close();
  let studio, busy = false, lastFolder, drag, box, revision = 0;
  let mode, ids, tab, index, timer;
  const button = (label, run) => {
    const b = document.createElement('button');
    b.textContent = label;
    b.onclick = run;
    return b;
  };
  function select(set) {
    state.selectedIds = set;
    state.lastSelectedId = [...set].at(-1);
    updateCheckboxesInView();
    updateBatchBar();
  }
  function targets(id) {
    if (id && !state.selectedIds.has(id)) return [id];
    const selected = state.currentItems.filter(i => state.selectedIds.has(i.id)).map(i => i.id);
    if (selected.length || state.selectedIds.size) return selected;
    return state.currentItems.filter(i => i.id === state.lastFocusedItemId).map(i => i.id);
  }
  async function batch(list, run, label, ignored=0, refreshTags=true) {
    if (busy) return showToast('正在保存，请稍候');
    busy = true;
    let saved = 0, skipped = 0, failed = 0, error = '';
    const view = location.hash;
    try {
      for (const entry of list) {
        if (label==='已导入' && list.length>1) showToast('导入中 · '+(saved+skipped+failed+1)+' / '+list.length);
        try {
          if (await run(entry)) saved++;
          else skipped++;
        } catch (e) { failed++; error = e.message; }
      }
      showToast(label+' '+saved+' 项'+(ignored?' · 不支持 '+ignored+' 项':'')+(skipped?' · 已存在 '+skipped:'')+(failed?' · 失败 '+failed+' 项，'+error:''));
      if (!saved) return;
      if (refreshTags) {
        await Promise.all([fetchTags(), fetchTree()]);
        render.renderSidebar();
        render.renderTagList();
      } else {
        await fetchTree();
        render.renderSidebar();
      }
      if (location.hash === view) {
        await refreshCurrentView({ silent: true });
        select(new Set(targets().filter(id=>state.selectedIds.has(id))));
      }
    } catch { showToast('刷新失败，请重新加载页面'); }
    finally { busy = false; if (pick.open && mode==='tag') paint(); }
  }
  async function moveToFolderFast(list, dest, source) {
    if (busy) return showToast('正在保存，请稍候');
    busy = true;
    const view = location.hash;
    const movingOut = !!(source && state.currentView === 'folder' && state.currentFolderId === source && dest !== source);
    const byId = new Map(state.currentItems.map(i => [i.id, i]));
    let items = list.map(id => byId.get(id)).filter(Boolean).map(i => ({ id: i.id, mtime: Number(i.mtime || 0) }));
    if (movingOut) {
      select(new Set());
      render.removeItemsFromView?.(list);
    }
    try {
      if (items.length !== list.length || items.some(i => !i.mtime)) {
        const rows = await studio.send('organize', { op: 'details', items: list.map(id => ({ id, mtime: 0 })) });
        items = rows.items.map(({ id, mtime }) => ({ id, mtime }));
      }
      const res = await studio.send('organize', { op: 'folder', items, folder: dest, target: source || '' });
      const saved = Number(res?.count || 0);
      const skipped = Math.max(0, list.length - saved);
      lastFolder = dest;
      remember('folders', [dest]);
      const label = source ? '已移动' : '已加入文件夹';
      showToast(label + ' ' + saved + ' 项' + (skipped ? ' · 已存在 ' + skipped : ''));
      if (saved) {
        await fetchTree();
        render.renderSidebar();
        if (location.hash === view) {
          await refreshCurrentView({ silent: true });
          if (!movingOut) select(new Set(targets().filter(id => state.selectedIds.has(id))));
        }
      }
    } catch (e) {
      showToast((e && e.message) || '移动失败', 'error');
      if (movingOut && location.hash === view) await refreshCurrentView({ silent: true });
    } finally {
      busy = false;
    }
  }
  function edit(list, field, additions, source) {
    if (!studio || !list.length) return;
    if (field === 'folders' && additions.length === 1 && list.length <= 100) {
      return moveToFolderFast(list, additions[0], source);
    }
    batch(list, async id => {
      const item = await studio.send('get',{id});
      const old = item[field];
      const next = new Set(old);
      if (source && !additions.includes(source)) next.delete(source);
      additions.forEach(v => next.add(v));
      if (old.length === next.size && old.every(v => next.has(v))) return false;
      await studio.send('edit',{id,[field]:[...next]});
      if (field==='folders') lastFolder=additions[0];
      remember(field,additions);
      return true;
    },field === 'tags' ? '已打标' : source ? '已移动' : '已加入文件夹', 0, field === 'tags');
  }
  const historyKey = key=>'ev-picker:'+ (state.activeLibrary?.id || 'default')+':'+key;
  function recent(key) {
    try { return JSON.parse(localStorage.getItem(historyKey(key)) || '[]'); }
    catch { return []; }
  }
  function remember(key, values) {
    const next = [...new Set([...values,...recent(key)])].slice(0,12);
    try { localStorage.setItem(historyKey(key),JSON.stringify(next)); } catch {}
  }
  function flatten(nodes, parents = []) {
    return nodes.flatMap(n => n.locked ? [] : [
      {name:n.name,id:n.id,parents}, ...flatten(n.children || [],[...parents,n.name])
    ]);
  }
  function matches(name, query) {
    function fuzzy(value) {
      let pos = 0;
      for (const ch of value.toLowerCase()) if (ch === query[pos]) pos++;
      return pos === query.length;
    }
    return !query || fuzzy(name) || (/^[a-z]+$/.test(query) && window.EaglePinyin?.isSupported() &&
      fuzzy(EaglePinyin.convertToPinyin(name,'')));
  }
  const label = (text, cls) => {
    const span = document.createElement('span');
    span.className = cls;
    span.textContent = text;
    return span;
  };
  const footer = pick.querySelector('footer');
  const close = pick.querySelector('header button');
  close.innerHTML = iconClose();
  input.insertAdjacentHTML('beforebegin',iconSearch());
  const pin = button('',()=>{
    pinned = !pinned;
    pin.setAttribute('aria-pressed',String(pinned));
    input.focus();
  });
  pin.title = '连续添加标签';
  pin.innerHTML = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor"><path d="m2 14 5-5m-4-2 6 6 1-4 4-3-4-4-3 4z"/></svg>';
  const sort = button('',()=>{
    alpha = !alpha;
    sort.setAttribute('aria-pressed',String(alpha));
    input.focus();
    paint();
  });
  sort.title = '按名称排序';
  sort.innerHTML = iconSliders();
  close.before(sort,pin);
  let pinned = false, alpha = false, options = [];
  function activate(next) {
    if (!options.length) return;
    index = (next+options.length)%options.length;
    results.querySelector('.active')?.classList.remove('active');
    const row = options[index];
    row.classList.add('active');
    row.scrollIntoView({block:'nearest'});
  }
  function choose(row) {
    if (mode !== 'tag' || !pinned) pick.close();
    if (mode === 'tag') {
      if (busy) return;
      const values = row.add || [row.name];
      edit(ids,'tags',values);
      if (pinned) { input.value=''; input.focus(); }
      return;
    }
    if (mode === 'folder') return edit(ids,'folders',[row.id]);
    select(new Set());
    if (tab === 0) return loadFolderItems(row.id,true);
    if (tab === 1) return loadTagItems(row.name,true);
    if (tab === 2) return loadSmartFolderItems(row.id,true);
    window.open('/api/items/'+encodeURIComponent(row.id)+'/file','_blank','noopener');
  }
  function tagGroups(rows) {
    const selected = new Set(ids);
    const folders = new Set(state.currentItems.filter(i=>selected.has(i.id)).flatMap(i=>i.folders || []));
    const scores = new Map();
    for (const item of state.currentItems) {
      if (selected.has(item.id) || !item.folders?.some(id=>folders.has(id))) continue;
      for (const tag of item.tags || []) scores.set(tag,(scores.get(tag)||0)+1);
    }
    const pins = pinnedTags();
    const pool = new Map(rows.map(r=>[r.name,r]));
    const take = keys => keys.flatMap(k=>{
      const r=pool.get(k);
      return pool.delete(k)?[r]:[];
    });
    const added = take(rows.filter(r=>r.add).map(r=>r.name));
    const used = take(recent('tags'));
    const ranked = [...scores.keys()].sort((a,b)=>scores.get(b)-scores.get(a));
    const assigned = new Set(rows.filter(r=>r.assigned).map(r=>r.name));
    const suggested = take([...new Set([...pins,...ranked])].filter(t=>pool.has(t) && !assigned.has(t)).slice(0,6));
    return [['',added,'＋'],['最近使用',used,'◷'],['推荐',suggested,'✦'],['其他',[...pool.values()],'•']];
  }
  function paint() {
    const token = ++revision;
    clearTimeout(timer);
    options = [];
    const text = input.value.trim();
    const query = text.toLowerCase().replace(/\s/g,'');
    const folders = flatten(state.treeData);
    const selectedIds = new Set(ids);
    const chosen = state.currentItems.filter(i=>selectedIds.has(i.id));
    let rows;
    function display(list) {
      if (token !== revision) return;
      results.replaceChildren();
      results.scrollTop = 0;
      let groups = [['',list,'']];
      if (mode==='tag' && !query) groups = tagGroups(list);
      if (mode==='tag' && query) {
        const exact = list.filter(r=>!r.add && r.name.toLowerCase()===text.toLowerCase());
        const other = list.filter(r=>!r.add && !exact.includes(r));
        groups = [['',exact.concat(other),'•'],['',list.filter(r=>r.add),'＋']];
      }
      if (mode==='folder' && tab===0 && !query) {
        const byId = new Map(list.map(r=>[r.id,r]));
        const used = recent('folders').map(id=>byId.get(id)).filter(Boolean).slice(0,3);
        if (used.length) {
          groups = [['最近使用',used,''],['全部文件夹',list,'']];
        }
      }
      const counts=new Map();
      for (const row of list) if (row.parents) counts.set(row.name,(counts.get(row.name)||0)+1);
      for (const [title,group,mark] of groups) {
        if (!group.length) continue;
        if (title) results.append(label(title+' ('+group.length+')','ev-group'));
        if (alpha && mode==='tag' && !query) group.sort((a,b)=>a.name.localeCompare(b.name,'zh'));
        for (const r of group) {
          const b = button('',()=>choose(r));
          if (mark) b.append(label(mark,'ev-marker'));
          else b.innerHTML = r.parents ? iconFolder() : tab===1 ? iconTag() : iconFile();
          if (r.parents) {
            b.title = [...r.parents,r.name].join(' / ');
            b.style.setProperty('--indent',Math.min(10,r.parents.length)*20+'px');
            if (r.parents.length) b.prepend(label('','ev-branches'));
          }
          b.append(label(r.name,'ev-name'));
          if (r.count != null) b.append(label('('+r.count+')','ev-count'));
          if (r.parents?.length && counts.get(r.name)>1) b.append(label(r.parents.join(' / '),'ev-parent'));
          if (r.assigned) {
            b.classList.add('ev-assigned');
            b.title='已添加';
          }
          results.append(b);
          options.push(b);
        }
      }
      if (!options.length) results.append(label(query?'没有匹配结果':mode==='folder' && tab===1?'尚未使用过文件夹':mode==='folder' && tab===2?'尚未归入文件夹':'暂无内容','ev-empty'));
      activate(0);
    }
    if (mode === 'jump' && tab === 3) {
      results.replaceChildren(label('正在搜索…','ev-empty'));
      timer = setTimeout(async () => {
        try {
          const data = await fetchJson('/api/materials',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({query:text,limit:50})});
          display(data.items);
        } catch { if (token === revision) results.textContent = '搜索失败，请重试'; }
      },180);
      return;
    }
    if (mode === 'folder' && tab === 1) rows = recent('folders').map(id=>folders.find(r=>r.id===id)).filter(Boolean);
    else if (mode === 'folder' && tab === 2) rows = folders.filter(r=>chosen.some(i=>i.folders?.includes(r.id)));
    else rows = mode === 'tag' || tab === 1 ? state.tagData : tab === 2 ? flatten(state.smartFoldersData) : folders;
    const aliases = new Map((window.libraryWorkspace.read().tags||[]).map(t=>[t.name,t.alias]));
    rows = rows.filter(r=>matches(r.name,query) || r.parents?.some(p=>matches(p,query)) ||
      ((mode==='tag'||(mode==='jump' && tab===1)) && matches(aliases.get(r.name)||'',query)));
    if (mode === 'tag') rows = rows.map(r=>({...r,assigned:chosen.length && chosen.every(i=>i.tags?.includes(r.name))}));
    if (mode === 'tag' && text && !rows.some(r=>r.name===text)) {
      const values = text.split(/[,，]/).map(v=>v.trim()).filter(Boolean);
      if (values.length) rows.push({name:'添加「'+values.join('、')+'」',add:values});
    }
    display(rows);
  }
  function changeTab(next) {
    tab = tabs.children.length ? (next+tabs.children.length)%tabs.children.length : 0;
    [...tabs.children].forEach((b,i)=>b.classList.toggle('active',i===tab));
    input.focus();
    paint();
  }
  function open(kind, list = targets()) {
    if (kind !== 'jump' && !list.length) return showToast('请先选择素材');
    ids = list;
    mode = kind;
    pick.dataset.mode=kind;
    pick.style.removeProperty('margin');
    pick.style.removeProperty('left');
    pick.style.removeProperty('top');
    pin.setAttribute('aria-pressed',String(pinned));
    pin.hidden=sort.hidden=kind!=='tag';
    close.hidden=false;
    input.value = '';
    input.placeholder = kind === 'jump' ? '搜索…' : kind === 'tag' ? '搜索或新建，逗号分隔' : '搜索文件夹';
    input.setAttribute('aria-label',kind==='jump'?'快速查找':(kind==='tag'?'搜索或新建标签':'添加至文件夹')+' · '+ids.length+' 项');
    const names = kind === 'jump' ? ['文件夹','标签','智能文件夹','文档'] :
      kind === 'folder' ? ['全部','最近使用','已归属'] : [];
    tabs.replaceChildren(...names.map((n,i)=>{
      const b=button(n,()=>changeTab(i));
      if (kind==='folder') {
        b.innerHTML=[iconList(),iconClock(),iconCheck()][i];
        b.title=n;
        b.setAttribute('aria-label',n);
      }
      return b;
    }));
    footer.innerHTML=(kind==='tag'?'':'切换 <kbd>Tab</kbd>　')+'移动 <kbd>↑</kbd><kbd>↓</kbd>'+
      (kind==='tag'?'<kbd>←</kbd><kbd>→</kbd>':'')+'　选中 <kbd>↵</kbd><span>关闭 <kbd>ESC</kbd></span>';
    pick.showModal();
    changeTab(0);
    if (kind==='tag' && innerWidth>768) {
      const anchor = gallery.querySelector('[data-item-id="'+CSS.escape(ids[0])+'"]')?.getBoundingClientRect();
      if (anchor) {
        const left=anchor.right+6+pick.offsetWidth<innerWidth?anchor.right+6:anchor.left-pick.offsetWidth-6;
        pick.style.margin='0';
        pick.style.left=Math.max(8,Math.min(left,innerWidth-pick.offsetWidth-8))+'px';
        pick.style.top=Math.max(8,Math.min(anchor.top,innerHeight-pick.offsetHeight-8))+'px';
      }
    }
  }
  pick.addEventListener('pointerdown',e=>{
    if (e.target!==pick) return;
    const r=pick.getBoundingClientRect();
    if (e.clientX<r.left || e.clientX>r.right || e.clientY<r.top || e.clientY>r.bottom) pick.close();
  });
  input.oninput = paint;
  pick.onclose = () => { if (!pick.open) { revision++; clearTimeout(timer); } };
  pick.onkeydown = e => {
    e.stopPropagation();
    if (e.isComposing) return;
    if (e.key === 'Escape') {
      if (input.value) { input.value=''; input.focus(); paint(); }
      else pick.close();
    }
    else if (e.key === 'Tab' && tabs.children.length) changeTab(tab+(e.shiftKey?-1:1));
    else if (mode==='tag' && !input.value && ['ArrowLeft','ArrowRight'].includes(e.key)) activate(index+(e.key==='ArrowRight'?1:-1));
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const step=e.key==='ArrowDown'?1:-1;
      let target = index+step;
      if (mode==='tag' && options.length) {
        const active = options[index];
        if (options[target]?.offsetTop===active.offsetTop) target+=step;
        const neighbor=options[target+step];
        if (neighbor && options[target]?.offsetTop===neighbor.offsetTop && neighbor.offsetLeft===active.offsetLeft) target+=step;
      }
      activate(target);
    } else if (e.key === 'Enter' && e.target===input) options[index]?.click();
    else return;
    e.preventDefault();
  };
  window.addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && e.key === ',' && !e.isComposing &&
        !document.querySelector('dialog[open]:not(.ev-picker),.preview-overlay')) {
      e.preventDefault();
      e.stopPropagation();
      if (pick.open) pick.close();
      closeDesktopContextMenu();
      openPrefsModal('general');
      return;
    }
    if (e.isComposing || e.repeat || blocked() || e.altKey || e.target.closest(editable)) return;
    const key = e.key.toLowerCase(), mod = e.ctrlKey || e.metaKey;
    if (mod && !e.shiftKey && key==='c') {
      if (document.querySelector('.ds-page') || window.getSelection()?.toString() || !navigator.clipboard?.write) return;
      const chosen=targets();
      const item=chosen.length===1 && state.currentItems.find(i=>i.id===chosen[0]);
      if (!item || !canCopyImage(item.ext)) return;
      copyItemImage(item.id);
    } else if (!mod && !e.shiftKey && key === 'j') open('jump');
    else if (studio && !mod && !e.shiftKey && key === 't') { if (!state.libReadonly) open('tag'); }
    else if (studio && ((!mod && !e.shiftKey && key==='f') || (mod && e.shiftKey && key==='j'))) { if (!state.libReadonly) open('folder'); }
    else if (studio && !mod && e.shiftKey && key==='d' && lastFolder) { if (!state.libReadonly) edit(targets(),'folders',[lastFolder]); }
    else return;
    closeDesktopContextMenu();
    e.preventDefault();
    e.stopPropagation();
  },true);
  window.extendGalleryMenu = (menu,item) => {
    const sep = menu.querySelector('.item-context-separator');
    const selectedImages = getSelectedItems().filter(v => isImageExt(v.ext));
    if (selectedImages.length >= 2) {
      const cmp = button('', () => { closeDesktopContextMenu(); openCompare(selectedImages); });
      cmp.innerHTML = iconEye() + '<span>对比图片 (' + Math.min(4, selectedImages.length) + ')</span>';
      sep.before(cmp);
    }
    if (state.selectedIds.size > 0) {
      const clr = button('', () => {
        closeDesktopContextMenu();
        state.selectedIds.clear();
        state.lastSelectedId = '';
        updateBatchBar();
        updateCheckboxesInView();
      });
      clr.innerHTML = iconClose() + '<span>取消选择</span><kbd>Esc</kbd>';
      sep.before(clr);
    }
    if (studio) {
      const editSep = document.createElement('div');
      editSep.className = 'item-context-separator';
      sep.before(editSep);
      for (const [kind,name,key] of [['tag','快速打标','T'],['folder','添加至文件夹','F']]) {
        const b = button('',()=>{ closeDesktopContextMenu(); open(kind,targets(item.id)); });
        b.innerHTML = (kind==='tag'?iconTag():iconFolder())+'<span>'+name+'</span><kbd>'+key+'</kbd>';
        sep.before(b);
      }
      window.galleryTools.menu(menu,()=>targets(item.id),item.id);
    }
  };
  window.desktopStudio = api => {
    studio = api;
    document.body.classList.add('studio-enabled');
    document.querySelectorAll('.ev-write-hint').forEach(el=>el.hidden=false);
    const actions = document.querySelector('.batch-actions');
    const tagBtn = button('打标签',()=>open('tag'));
    tagBtn.className = 'batch-action-btn batch-write-only';
    tagBtn.innerHTML = '打标签 <kbd>T</kbd>';
    const folderBtn = button('分类',()=>open('folder'));
    folderBtn.className = 'batch-action-btn batch-write-only';
    folderBtn.innerHTML = '分类 <kbd>F</kbd>';
    actions.prepend(tagBtn, folderBtn);
  };
  gallery.addEventListener('click', e => {
    if (innerWidth <= 1024 || document.body.classList.contains('touch-select-mode') || e.target.closest('button,input,a,[data-item-folder],[data-item-tag],[data-item-ext],[data-source-domain]')) return;
    const node = e.target.closest(card);
    if (!node) return;
    const id = node.dataset.itemId;
    if (e.ctrlKey || e.metaKey || e.shiftKey) {
      e.stopPropagation();
      if (!state.selectedIds.size && state.currentItems.some(i=>i.id===state.lastSelectedId) && !e.shiftKey) state.selectedIds.add(state.lastSelectedId);
      toggleSelect(id,{range:e.shiftKey});
    } else {
      if (state.selectedIds.size) select(new Set());
      state.lastSelectedId = id;
    }
  },true);
  // Unified touch long-press selection for tablet and mobile viewports (matches mobile.html)
  (() => {
    let lpTimer = 0, lpOrigin = null, lpSuppressCard = null;
    function cancelLp() { clearTimeout(lpTimer); lpTimer = 0; lpOrigin = null; }
    window._setTouchSelectMode = active => {
      document.body.classList.toggle('touch-select-mode', !!active);
      if (!active) {
        state.selectedIds.clear();
        state.lastSelectedId = '';
        state.lastFocusedItemId = '';
      }
      updateBatchBar();
      updateCheckboxesInView();
    };
    gallery.addEventListener('pointerdown', e => {
      cancelLp();
      lpSuppressCard = null;
      if (innerWidth <= 768) return;
      const isTouch = e.pointerType === 'touch' || e.pointerType === 'pen' || innerWidth <= 1024;
      if (!isTouch || e.button || e.target.closest('button,input,a')) return;
      const node = e.target.closest(card);
      if (!node || state.selectedIds.size || document.body.classList.contains('touch-select-mode')) return;
      lpOrigin = [e.clientX, e.clientY];
      lpTimer = setTimeout(() => {
        if (!node.isConnected) return;
        lpSuppressCard = node;
        document.body.classList.add('touch-select-mode');
        state.selectedIds.add(node.dataset.itemId);
        state.lastSelectedId = node.dataset.itemId;
        updateBatchBar();
        updateCheckboxesInView();
      }, 420);
    });
    gallery.addEventListener('pointermove', e => {
      if (lpOrigin && Math.hypot(e.clientX - lpOrigin[0], e.clientY - lpOrigin[1]) > 9) cancelLp();
    });
    for (const ev of ['pointerup', 'pointercancel', 'scroll']) gallery.addEventListener(ev, cancelLp, true);
    gallery.addEventListener('click', e => {
      if (!lpSuppressCard) return;
      const target = e.target.closest(card);
      if (target === lpSuppressCard) {
        e.preventDefault();
        e.stopPropagation();
      }
      lpSuppressCard = null;
    }, true);
  })();
  window._evMarqueeOwned = true;
  gallery.addEventListener('pointerdown', e => {
    if (e.button || e.pointerType !== 'mouse' || e.target.closest(card+',button,input,a,.folder-card')) return;
    if (e.clientX >= gallery.getBoundingClientRect().left+gallery.clientWidth) return;
    box = {x:e.clientX,y:e.clientY,base:new Set(e.ctrlKey || e.metaKey || e.shiftKey ? state.selectedIds : [])};
    e.preventDefault();
  });
  window.addEventListener('pointermove', e => {
    if (!box) return;
    const left = Math.min(box.x,e.clientX), top = Math.min(box.y,e.clientY);
    const width = Math.abs(box.x-e.clientX), height = Math.abs(box.y-e.clientY);
    if (!box.el) {
      if (width+height<5) return;
      box.el = document.createElement('div');
      box.el.className = 'ev-marquee';
      document.body.append(box.el);
    }
    Object.assign(box.el.style,{left:left+'px',top:top+'px',width:width+'px',height:height+'px'});
    const next = new Set(box.base);
    for (const node of gallery.querySelectorAll(card)) {
      const r = node.getBoundingClientRect();
      if (r.right>left && r.left<left+width && r.bottom>top && r.top<top+height) next.add(node.dataset.itemId);
    }
    if (next.size !== state.selectedIds.size || [...next].some(id=>!state.selectedIds.has(id))) select(next);
  });
  function finishBox(e) {
    if (!box) return;
    if (!box.el && e.type==='pointerup') {
      select(box.base);
      if (!box.base.size) { state.lastFocusedItemId=''; syncFocusedItem(''); }
    }
    box.el?.remove();
    box = null;
  }
  for (const type of ['pointerup','pointercancel','blur']) window.addEventListener(type,finishBox);
  function importImages(files, folder) {
    const images = [...files].filter(f=>/^image\/(png|jpeg|gif|webp)$/i.test(f.type) ||
      (!f.type && /\.(jpe?g|png|webp|gif)$/i.test(f.name)));
    if (!images.length) return showToast('支持 JPG、PNG、WebP 和 GIF');
    if (!studio) return showToast('当前入口只读');
    batch(images,async file=>{
      const result = await studio.send('add',{name:file.name.replace(/\.[^.]+$/,'') || 'Image',
        image:await studio.encode(file),folders:folder?[folder]:[]});
      return !result.duplicate;
    },'已导入',files.length-images.length,false);
  }
  document.addEventListener('paste', e => {
    if (blocked() || e.target.closest(editable) || !e.clipboardData.files.length) return;
    e.preventDefault();
    importImages(e.clipboardData.files,currentFolder());
  });
  // Native image drag uses the decoded source before dragstart runs.
  const dragSource=card+', #inspectorPreview, .ds-grid [data-result-id]';
  function sourceItems(node) {
    if(node.id==='inspectorPreview') return [state.inspectorItem];
    if(node.dataset.resultId) return [node.closest('.ds-page').items.find(i=>i.id===node.dataset.resultId)];
    return targets(node.dataset.itemId).map(id=>state.currentItems.find(i=>i.id===id));
  }
  function dragFileName(item) {
    const ext=String(item.ext||'').replace(/[^a-z0-9]/gi,'').toLowerCase();
    const base=String(item.name||item.id).replace(/[\\/:*?"<>|#%]/g,'_').trim()||item.id;
    const suffix=ext ? '.'+ext : '';
    return suffix && !base.toLowerCase().endsWith(suffix) ? base+suffix : base;
  }
  function dragFileUrl(item) {
    return API+'/api/items/'+encodeURIComponent(item.id)+'/file/'+encodeURIComponent(dragFileName(item));
  }
  const dragTokens=new Map();
  function getValidDragToken(id) {
    const cached=dragTokens.get(id);
    if (cached && cached.expiresAt>Date.now()+10000) return cached.url;
    if (cached) dragTokens.delete(id);
    return '';
  }
  async function ensureDragToken(item, signal) {
    const existing=getValidDragToken(item.id);
    if (existing) return existing;
    const response=await fetch(API+'/api/items/'+encodeURIComponent(item.id)+'/drag-token',{method:'POST',signal});
    if (!response.ok || response.redirected) return '';
    const data=await response.json();
    if (!data?.url) return '';
    if (dragTokens.size>=32) dragTokens.delete(dragTokens.keys().next().value);
    const ttlMs=Math.max(15000,(Number(data.ttl)||60)*1000-15000);
    dragTokens.set(item.id,{url:data.url,expiresAt:Date.now()+ttlMs});
    return data.url;
  }
  let hoverTimer;
  let prepared;
  let dragging=false;
  function clearPrepared() {
    if (!prepared) return;
    prepared.controller.abort();
    if(prepared.url && prepared.image?.src===prepared.url) prepared.image.src=prepared.previous;
    clearTimeout(prepared.timer);
    prepared=null;
  }
  window.addEventListener('pagehide',clearPrepared);
  function prepare(node) {
    if(!node.isConnected || dragging) return;
    const items=sourceItems(node);
    if(items.length>8) return;
    if (!items.length || items.some(i=>!i || !canCopyImage(i.ext) || !(i.size>0)) ||
        items.reduce((sum,i)=>sum+Number(i.size),0)>32*1024*1024) return;
    const ids=items.map(i=>i.id);
    const key=JSON.stringify(items.map(i=>[i.id,i.mtime,i.size]));
    if (prepared?.key===key && prepared.node===node) {
      clearTimeout(prepared.timer);
      prepared.timer=setTimeout(()=>{if(!dragging) clearPrepared();},30000);
      if (items.length===1 && !getValidDragToken(items[0].id)) ensureDragToken(items[0],prepared.controller.signal).catch(()=>{});
      return;
    }
    clearPrepared();
    const entry=prepared={node,key,ids,controller:new AbortController(),timer:setTimeout(()=>{if(!dragging) clearPrepared();},30000)};
    const image=node.querySelector('img');
    if (items.length===1 && image && image.isConnected) {
      ensureDragToken(items[0],entry.controller.signal).catch(()=>{});
      const url=dragFileUrl(items[0]);
      const absUrl=new URL(url,location.href).href;
      if (image.src===absUrl) { entry.image=image; entry.previous=image.src; entry.url=absUrl; return; }
      const pre=new Image();
      const apply=()=>{
        if(prepared!==entry || !image.isConnected || dragging) return;
        entry.image=image;
        entry.previous=image.src;
        entry.url=absUrl;
        image.src=url;
      };
      pre.onload=()=>{
        if(typeof pre.decode==='function') pre.decode().then(apply,apply);
        else apply();
      };
      pre.onerror=()=>{if(prepared===entry) clearPrepared();};
      pre.src=url;
      return;
    }
    Promise.all(items.map(async i=>{
      const response=await fetch(dragFileUrl(i),{signal:entry.controller.signal});
      if (!response.ok || response.redirected) throw Error();
      const blob=await response.blob();
      if (!blob.type.startsWith('image/') || blob.size!==Number(i.size)) throw Error();
      return new File([blob],dragFileName(i),{type:blob.type});
    })).then(files=>{
      if(prepared!==entry) return;
      entry.files=files;
    }).catch(()=>{if (prepared===entry) clearPrepared();});
  }
  document.addEventListener('pointerover',e=>{
    if(e.pointerType!=='mouse' || e.buttons || dragging) return;
    const node=e.target.closest(dragSource);
    if(!node || node.contains(e.relatedTarget)) return;
    clearTimeout(hoverTimer);
    hoverTimer=setTimeout(()=>{if(node.matches(':hover')) prepare(node);},40);
  });
  document.addEventListener('pointerdown',e=>{
    clearTimeout(hoverTimer);
    if(e.pointerType!=='mouse'||e.button!==0) return;
    const node=e.target.closest(dragSource);
    if(node) prepare(node);
  },true);
  document.addEventListener('dragstart', e => {
    const node=e.target.closest(dragSource);
    if(!node || !e.dataTransfer) return;
    const items=sourceItems(node);
    const item=items[0];
    if(!item || items.some(i=>!i)) return;
    dragging=true;
    const itemId=node.dataset.itemId||item.id;
    const outgoing=items.map(i=>i.id);
    if(isImageExt(item.ext)) {
      // Keep native CFSTR_FILECONTENTS for web/design apps (never set DownloadURL),
      // and provide a short-lived signed image URL in text/html for native chat apps like WeChat.
      for(const type of ['text/plain','text/html','text/uri-list','DownloadURL']) e.dataTransfer.clearData(type);
      const signedPath=outgoing.length===1 ? getValidDragToken(item.id) : '';
      if (signedPath) {
        const absUrl=new URL(signedPath,location.href).href;
        const safeName=dragFileName(item);
        const tag=document.createElement('img');
        tag.src=absUrl;
        tag.alt=safeName;
        e.dataTransfer.setData('text/uri-list',absUrl);
        e.dataTransfer.setData('text/html',tag.outerHTML);
      }
    }
    if(node.matches(card)) {
      e.dataTransfer.setData('application/x-eagle-item',itemId);
      if (studio) {
        drag = {ids:targets(itemId),source:currentFolder()};
        e.dataTransfer.setData('application/x-eagle-selection',String(drag.ids.length));
      }
    }
    if ((outgoing.length>1 || e.target.tagName!=='IMG') &&
        prepared?.node===node && prepared.files && prepared.ids.length===outgoing.length &&
        prepared.ids.every((id,index)=>id===outgoing[index])) {
      try { for (const file of prepared.files) e.dataTransfer.items.add(file); } catch {}
    }
    if (!isImageExt(item.ext) && outgoing.length===1) {
      const ext = String(item.ext || 'png').toLowerCase();
      const mimeMap = {
        jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png',
        gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp',
        svg: 'image/svg+xml', mp4: 'video/mp4', webm: 'video/webm',
        pdf: 'application/pdf'
      };
      const mime = mimeMap[ext] || 'application/octet-stream';
      const safeName = dragFileName(item);
      const fileUrl = new URL(API + '/api/items/' + encodeURIComponent(item.id) + '/file?download=1', location.href).href;
      try { e.dataTransfer.setData('DownloadURL', mime + ':' + safeName + ':' + fileUrl); } catch {}
    }
    e.dataTransfer.effectAllowed = node.matches(card) ? 'copyMove' : 'copy';
  });
  function clearDrop() {
    document.querySelector('.ev-drop')?.classList.remove('ev-drop');
    gallery.classList.remove('ev-import');
  }
  document.addEventListener('dragover', e => {
    if (blocked() || (!drag && !e.dataTransfer.types.some(t=>['Files','text/uri-list'].includes(t)))) return;
    e.preventDefault();
    const dest = folderAt(e.target);
    clearDrop();
    if (!studio || (drag && !dest)) { e.dataTransfer.dropEffect='none'; return; }
    e.dataTransfer.dropEffect = drag?.source && !e.ctrlKey && !e.metaKey ? 'move' : 'copy';
    if (dest) e.target.closest('.folder-row,.folder-card').classList.add('ev-drop');
    else gallery.classList.add('ev-import');
  });
  document.addEventListener('dragleave',e=>{ if (!e.relatedTarget) clearDrop(); });
  document.addEventListener('dragend',()=>{dragging=false;drag=null;clearDrop();});
  document.addEventListener('drop', e => {
    if (blocked() || e.target.closest(editable)) return;
    if (e.target.closest('.folder-row.locked,.folder-card.locked')) {
      e.preventDefault();
      clearDrop();
      return showToast('此文件夹已锁定');
    }
    const url = e.dataTransfer.getData('text/uri-list').split(/\r?\n/).find(v=>v.startsWith('https://'));
    if (!drag && e.dataTransfer.types.includes('application/x-eagle-item')) {
      e.preventDefault(); clearDrop(); return;
    }
    if (!drag && !e.dataTransfer.files.length && !url) return;
    e.preventDefault();
    clearDrop();
    const dest = folderAt(e.target);
    const selection = drag;
    drag = null;
    if (selection) {
      if (dest) edit(selection.ids,'folders',[dest],e.ctrlKey || e.metaKey ? null : selection.source);
    } else if (e.dataTransfer.files.length) importImages(e.dataTransfer.files,dest || currentFolder());
    else if (studio && url) {
      const folder = dest || currentFolder();
      batch([url],async link=>{
        const name = new URL(link).pathname.split('/').pop().replace(/\.[^.]+$/,'') || 'Image';
        const result = await studio.send('add',{name,url:link,folders:folder?[folder]:[]});
        return !result.duplicate;
      },'已导入');
    }
  });
  const moreGrid = document.querySelector('.mobile-more-grid');
  if (moreGrid) {
    const prefsBtn = button('', () => {
      window._closeMobileMoreSheet?.();
      openPrefsModal('general');
    });
    prefsBtn.innerHTML = '<span>' + iconSliders() + '</span><strong>偏好设置</strong><small>外观、布局与工具</small>';
    moreGrid.append(prefsBtn);
  }
})();
