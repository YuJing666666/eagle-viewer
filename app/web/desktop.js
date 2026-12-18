(() => {
  'use strict';
  const card = '.card[data-item-id], tr.item-row[data-item-id]';
  const editable = 'input,textarea,select,[contenteditable=true]';
  const blocked = () => document.querySelector('dialog[open],.preview-overlay,#prefsModal:not([hidden]),.mobile-more-overlay.open');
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
  async function batch(list, run, label) {
    if (busy) return showToast('正在保存，请稍候');
    busy = true;
    let saved = 0, skipped = 0, failed = 0, error = '';
    const view = location.hash;
    try {
      for (const entry of list) {
        try {
          if (await run(entry)) saved++;
          else skipped++;
        } catch (e) { failed++; error = e.message; }
      }
      showToast(label+' '+saved+' 项'+(skipped?' · 已存在 '+skipped:'')+(failed?' · 失败 '+failed+' 项，'+error:''));
      if (!saved) return;
      await Promise.all([fetchTags(), fetchTree()]);
      render.renderSidebar();
      render.renderTagList();
      if (location.hash === view) {
        await refreshCurrentView();
        select(new Set(targets().filter(id=>state.selectedIds.has(id))));
      }
    } catch { showToast('刷新失败，请重新加载页面'); }
    finally { busy = false; }
  }
  function edit(list, field, additions, source) {
    if (!studio || !list.length) return;
    if (field === 'folders') lastFolder = additions[0];
    batch(list, async id => {
      const item = await studio.send('get',{id});
      const old = item[field];
      const next = new Set(old);
      if (source && !additions.includes(source)) next.delete(source);
      additions.forEach(v => next.add(v));
      if (old.length === next.size && old.every(v => next.has(v))) return false;
      await studio.send('edit',{id,[field]:[...next]});
      return true;
    },field === 'tags' ? '已打标' : source ? '已移动' : '已加入文件夹');
  }
  function flatten(nodes, prefix = '') {
    return nodes.flatMap(n => n.locked ? [] : [
      {name:prefix+n.name,id:n.id}, ...flatten(n.children || [],prefix+n.name+' / ')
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
  function activate(next) {
    const count = results.children.length;
    if (!count) return;
    index = (next+count)%count;
    results.querySelector('.active')?.classList.remove('active');
    const row = results.children[index];
    row.classList.add('active');
    row.scrollIntoView({block:'nearest'});
  }
  function choose(row) {
    pick.close();
    if (mode === 'tag') return edit(ids,'tags',row.tags || [row.name]);
    if (mode === 'folder') return edit(ids,'folders',[row.id]);
    select(new Set());
    if (tab === 0) return loadFolderItems(row.id,true);
    if (tab === 1) return loadTagItems(row.name,true);
    if (tab === 2) return loadSmartFolderItems(row.id,true);
    window.open('/api/items/'+encodeURIComponent(row.id)+'/file','_blank','noopener');
  }
  function paint() {
    const token = ++revision;
    clearTimeout(timer);
    const text = input.value.trim();
    const query = text.toLowerCase().replace(/\s/g,'');
    const folders = flatten(state.treeData);
    const tags = state.tagData;
    let rows;
    function display(list) {
      if (token !== revision) return;
      results.replaceChildren(...list.map(r => button(r.name,()=>choose(r))));
      if (!list.length) results.textContent = '没有匹配结果';
      activate(0);
    }
    if (mode === 'jump' && tab === 3) {
      results.textContent = '正在搜索…';
      timer = setTimeout(async () => {
        try {
          const data = await fetchJson('/api/materials',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({query:text,limit:50})});
          display(data.items);
        } catch { if (token === revision) results.textContent = '搜索失败，请重试'; }
      },180);
      return;
    }
    if (mode === 'folder' && tab === 1) rows = folders.filter(r=>r.id === lastFolder);
    else if (mode === 'folder' && tab === 2) rows = folders.filter(r=>state.currentItems.some(i=>ids.includes(i.id) && i.folders?.includes(r.id)));
    else rows = mode === 'tag' || tab === 1 ? tags : tab === 2 ? flatten(state.smartFoldersData) : folders;
    rows = rows.filter(r=>matches(r.name,query));
    if (mode === 'tag' && text && !rows.some(r=>r.name===text)) {
      const values = text.split(/[,，]/).map(v=>v.trim()).filter(Boolean);
      if (values.length) rows.push({name:'添加「'+values.join('、')+'」',tags:values});
    }
    display(rows);
  }
  function changeTab(next) {
    tab = (next+tabs.children.length)%tabs.children.length;
    [...tabs.children].forEach((b,i)=>b.classList.toggle('active',i===tab));
    input.focus();
    paint();
  }
  function open(kind, list = targets()) {
    if (kind !== 'jump' && !list.length) return showToast('请先选择素材');
    ids = list;
    mode = kind;
    input.value = '';
    input.placeholder = kind === 'jump' ? '搜索文件夹或标签，支持拼音和模糊匹配' :
      (kind === 'tag' ? '搜索或输入新标签，多个用逗号分隔' : '添加至文件夹')+' · '+ids.length+' 项';
    const names = kind === 'jump' ? ['文件夹','标签','智能文件夹','文档'] :
      kind === 'folder' ? ['全部','最近使用','已归属'] : ['添加标签'];
    tabs.replaceChildren(...names.map((n,i)=>button(n,()=>changeTab(i))));
    pick.showModal();
    changeTab(0);
  }
  input.oninput = paint;
  pick.onclose = () => { revision++; clearTimeout(timer); };
  pick.onkeydown = e => {
    e.stopPropagation();
    if (e.isComposing) return;
    if (e.key === 'Escape') pick.close();
    else if (e.key === 'Tab') changeTab(tab+(e.shiftKey?-1:1));
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') activate(index+(e.key==='ArrowDown'?1:-1));
    else if (e.key === 'Enter') results.querySelector('.active')?.click();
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
    if (!mod && !e.shiftKey && key === 'j') open('jump');
    else if (studio && !mod && !e.shiftKey && key === 't') open('tag');
    else if (studio && ((!mod && !e.shiftKey && key==='f') || (mod && e.shiftKey && key==='j'))) open('folder');
    else if (studio && !mod && e.shiftKey && key==='d' && lastFolder) edit(targets(),'folders',[lastFolder]);
    else return;
    closeDesktopContextMenu();
    e.preventDefault();
    e.stopPropagation();
  },true);
  window.extendGalleryMenu = (menu,item) => {
    const search = document.createElement('input');
    search.placeholder = '搜索操作…';
    search.type = 'search';
    search.oninput = () => menu.querySelectorAll('button').forEach(b=>b.hidden=!matches(b.textContent,search.value.toLowerCase()));
    menu.prepend(search);
    if (studio) {
      window.galleryTools.menu(menu,()=>targets(item.id));
      for (const [kind,name,key] of [['tag','快速打标','T'],['folder','添加至文件夹','F']]) {
        const b = button('',()=>{ closeDesktopContextMenu(); open(kind,targets(item.id)); });
        b.innerHTML = iconFolder()+'<span>'+name+'</span><kbd>'+key+'</kbd>';
        menu.querySelector('.item-context-separator').before(b);
      }
    }
  };
  window.desktopStudio = api => {
    studio = api;
    document.querySelectorAll('.ev-write-hint').forEach(el=>el.hidden=false);
    const actions = document.querySelector('.batch-actions');
    actions.prepend(button('打标签 T',()=>open('tag')),button('分类 F',()=>open('folder')));
  };
  gallery.addEventListener('click', e => {
    if (innerWidth <= 768 || e.target.closest('button,input,a,[data-item-folder],[data-item-tag],[data-item-ext],[data-source-domain]')) return;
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
    const images = [...files].filter(f=>f.type.startsWith('image/'));
    if (!images.length) return showToast('请拖入图片文件');
    if (!studio) return showToast('当前入口只读');
    batch(images,async file=>{
      const result = await studio.send('add',{name:file.name.replace(/\.[^.]+$/,'') || 'Image',
        image:await studio.encode(file),folders:folder?[folder]:[]});
      return !result.duplicate;
    },'已导入');
  }
  document.addEventListener('paste', e => {
    if (blocked() || e.target.closest(editable) || !e.clipboardData.files.length) return;
    e.preventDefault();
    importImages(e.clipboardData.files,currentFolder());
  });
  gallery.addEventListener('dragstart', e => {
    const node = e.target.closest(card);
    if (!node || !studio) return;
    drag = {ids:targets(node.dataset.itemId),source:currentFolder()};
    e.dataTransfer.clearData();
    e.dataTransfer.setData('application/x-eagle-selection',String(drag.ids.length));
    e.dataTransfer.effectAllowed = 'copyMove';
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
  document.addEventListener('dragend',()=>{drag=null;clearDrop();});
  document.addEventListener('drop', e => {
    if (blocked() || e.target.closest(editable)) return;
    if (e.target.closest('.folder-row.locked,.folder-card.locked')) {
      e.preventDefault();
      clearDrop();
      return showToast('此文件夹已锁定');
    }
    const url = e.dataTransfer.getData('text/uri-list').split(/\r?\n/).find(v=>v.startsWith('https://'));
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
  document.querySelector('.mobile-more-grid')?.append(button('素材管理设置',()=>{
    window._closeMobileMoreSheet?.();
    openPrefsModal('general');
  }));
})();
