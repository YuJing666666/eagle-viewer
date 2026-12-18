(() => {
  'use strict';
  const mobile = !!document.getElementById('tabs') && !document.getElementById('contentBody');
  const el = (tag, text, cls) => {
    const node = document.createElement(tag);
    if (text != null) node.textContent = text;
    if (cls) node.className = cls;
    return node;
  };
  const btn = (label, action, cls) => {
    const b = el('button', label, cls);
    b.type = 'button';
    b.onclick = action;
    return b;
  };
  const input = (hint, value='') => {
    const field = el('input');
    field.placeholder = hint;
    field.setAttribute('aria-label',hint);
    field.value = value;
    return field;
  };
  const dialog = el('dialog',null,'org');
  const head = el('header'), body = el('section'), foot = el('footer'), message = el('output');
  dialog.append(head,body,message,foot);
  document.body.append(dialog);
  let send, saving = false, generation = 0;
  const api = data=>send('organize',data);
  const picked = new Set();
  const historyKey = ()=>'eagle-recent-v1:'+ (window.EagleViewer?.state?.activeLibrary?.id || 'default');
  function historyIds() {
    try { return JSON.parse(localStorage.getItem(historyKey()) || '[]').filter(v=>typeof v==='string'); }
    catch { return []; }
  }
  function remember(id) {
    try { localStorage.setItem(historyKey(),JSON.stringify([id,...historyIds().filter(v=>v!==id)].slice(0,100))); }
    catch {}
  }
  function open(title) {
    generation++;
    head.replaceChildren(el('strong',title),btn('关闭',()=>{if (!saving) dialog.close();}));
    body.replaceChildren();
    message.textContent = '';
    foot.replaceChildren();
    if (!dialog.open) dialog.showModal();
    return generation;
  }
  dialog.oncancel = e=>{if (saving) e.preventDefault();};
  dialog.onclose = ()=>{ generation++; };
  dialog.onkeydown = e=>e.stopPropagation();
  function ids() {
    if (mobile) return [...picked];
    const s = EagleViewer.state;
    return s.currentItems.filter(v=>s.selectedIds.size ? s.selectedIds.has(v.id) : v.id===s.lastFocusedItemId).map(v=>v.id);
  }
  async function save(data) {
    if (saving) return;
    saving = true;
    message.textContent = '正在保存…';
    try {
      const result = await api(data);
      dialog.close();
      if (mobile) {
        document.querySelector('.org-done')?.click();
        await window.refreshTouchGallery();
        const notice = el('div','已更新 '+result.count+' 项','org-notice');
        document.body.append(notice);
        setTimeout(()=>notice.remove(),1800);
        return;
      }
      state.selectedIds.clear();
      state.lastSelectedId = '';
      state.lastFocusedItemId = '';
      updateBatchBar();
      render.closeInspector?.();
      showToast('已更新 '+result.count+' 项');
      await Promise.all([fetchTags(),fetchTree()]);
      render.renderTagList();
      render.renderSidebar();
      await refreshCurrentView();
    } catch (e) {
      if (dialog.open) message.textContent = e.message;
      else if (mobile) location.reload();
      else showToast('已保存，请刷新查看');
    } finally { saving = false; }
  }
  const parts = s=>s.split(/[,，]/).map(t=>t.trim()).filter(Boolean);
  function configure(op, rows, folders) {
    const items = rows.map(({id,mtime})=>({id,mtime}));
    const data = {op,items};
    const submit = btn(op==='trash'?'移至回收站':'保存',()=>save(data),'org-primary');
    foot.append(el('span',rows.length+' 项'),submit);
    if (op==='rename') {
      const pattern = input('名称模板',rows.length===1?rows[0].name:'{原名}-{序号}');
      const start = input('起始序号','1');
      start.type = 'number';
      start.min = 0;
      const preview = el('div',null,'org-list');
      const update = ()=>{
        preview.replaceChildren();
        items.forEach((it,i)=>{
          it.name = pattern.value.replace(/\{原名\}|\{序号\}/g,m=>m==='{原名}'?rows[i].name:String(Number(start.value)+i).padStart(2,'0')).trim();
          preview.append(el('div',rows[i].name+' → '+it.name+'.'+rows[i].ext));
        });
        submit.disabled = !start.value || !start.validity.valid || items.some(i=>!i.name);
      };
      pattern.oninput = start.oninput = update;
      body.append(el('small','名称模板 · 可用 {原名} 和 {序号}，扩展名自动保留'),pattern,el('small','起始序号'),start,preview);
      update();
      pattern.select();
    } else if (op==='tags') {
      const add = input('新增标签，逗号分隔');
      const chips = el('div',null,'org-chips');
      const removal = new Set();
      const update = ()=>{
        data.add = parts(add.value);
        data.remove = [...removal];
        submit.disabled = !data.add.length && !data.remove.length;
        message.textContent = data.remove.length?'将移除「'+data.remove.join('、')+'」':'';
      };
      for (const tag of new Set(rows.flatMap(v=>v.tags||[]))) {
        const b = btn(tag,()=>{
          if (removal.has(tag)) removal.delete(tag); else removal.add(tag);
          b.classList.toggle('strike',removal.has(tag));
          update();
        });
        chips.append(b);
      }
      add.oninput = update;
      body.append(add,el('small','点选已有标签可批量移除，再点一次取消。'),chips);
      update();
      add.focus();
    } else if (op==='folder') {
      const select = el('select');
      function fill(nodes,path='') {
        for (const n of nodes || []) {
          if (n.locked) continue;
          select.add(new Option(path+n.name,n.id));
          fill(n.children,path+n.name+' / ');
        }
      }
      fill(folders);
      select.onchange = ()=>{data.folder=select.value;};
      select.onchange();
      submit.disabled = !data.folder;
      body.append(el('small','添加至文件夹，保留原有归属'),select);
    } else {
      body.append(el('p','可在回收站恢复。原文件和标签将保留。'));
      for (const row of rows) body.append(el('div',row.name+'.'+row.ext));
    }
  }
  const names = {rename:'重命名',tags:'整理标签',folder:'分类',trash:'移至回收站'};
  async function edit(op, list=ids()) {
    const token = open(names[op]);
    if (!list.length || list.length>100) { message.textContent='请选择 1 至 100 项素材'; return; }
    message.textContent = '读取素材…';
    try {
      const rows = await api({op:'details',items:list.map(id=>({id,mtime:0}))});
      const tree = op==='folder' ? await fetch('/api/tree').then(r=>r.json()) : {};
      if (token!==generation) return;
      message.textContent = '';
      configure(op,rows.items,tree.folders);
    } catch(e) { if (token===generation) message.textContent=e.message; }
  }
  function browse(op) {
    const token = open({bin:'回收站',color:'按颜色查找',history:'最近使用'}[op]);
    const query = input('搜索名称');
    const color = input('自选颜色','#cc4949');
    color.type = 'color';
    const grid = el('div',null,'org-grid');
    const controls = el('div',null,'org-chips');
    const marked = new Map();
    let offset = 0, request = 0, timer;
    if (op==='color') {
      for (const value of ['#cc4949','#df8c39','#e6cc49','#549661','#477cca','#865ab9','#e59aba','#eeeeee','#888888','#222222']) {
        const b = btn('',()=>{ color.value=value; reset(); },'org-color');
        b.style.backgroundColor = value;
        b.setAttribute('aria-label',value);
        controls.append(b);
      }
      controls.append(color);
      body.append(controls,el('small','按色板相似度排序 · 未提取颜色的素材不参与'));
    }
    body.append(query,grid);
    const restore = btn('恢复',()=>save({op:'restore',items:[...marked.values()]}),'org-primary');
    restore.disabled = true;
    async function load() {
      const current = ++request;
      message.textContent='查找中…';
      try {
        let data;
        if (op==='history') {
          const r = await fetch('/api/items/resolve',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(historyIds())});
          const items = (await r.json()).items.filter(i=>i.name.toLowerCase().includes(query.value.toLowerCase()));
          data = {items,total:items.length};
        } else data = await api({op,offset,color:color.value,query:query.value});
        if (token!==generation || request!==current) return;
        grid.replaceChildren();
        data.items.forEach((row,i)=>{
          const b = btn('',()=>{
            if (op==='bin') {
              if (marked.has(row.id)) marked.delete(row.id);
              else marked.set(row.id,{id:row.id,mtime:row.mtime});
              b.classList.toggle('marked',marked.has(row.id));
              restore.disabled=!marked.size;
              restore.textContent='恢复 '+marked.size+' 项';
              return;
            }
            dialog.close();
            if (mobile) window.previewGalleryResults(data.items,i);
            else previewItem(row,'/api/items/'+encodeURIComponent(row.id)+'/file');
          });
          if (op!=='bin') {
            const img = el('img');
            img.loading='lazy';
            img.src='/api/items/'+encodeURIComponent(row.id)+'/thumbnail';
            img.alt='';
            b.append(img);
          }
          b.append(el('span',row.name+'.'+row.ext));
          grid.append(b);
        });
        message.textContent = data.total ? '共 '+data.total+' 项' : '暂无匹配素材';
        foot.replaceChildren();
        if (op==='bin') foot.append(restore);
        if (op==='history') foot.append(btn('清空本机记录',()=>{localStorage.removeItem(historyKey());reset();}));
        if (offset) foot.append(btn('上一页',()=>{offset-=60;load();}));
        if (offset+data.items.length<data.total) foot.append(btn('下一页',()=>{offset+=60;load();}));
      } catch(e) { if (token===generation) message.textContent=e.message; }
    }
    function reset() {
      request++;
      offset=0;
      marked.clear();
      restore.disabled=true;
      restore.textContent='恢复';
      clearTimeout(timer);
      timer=setTimeout(load,180);
    }
    color.onchange=query.oninput=reset;
    load();
  }
  function menu(menu, targets) {
    for (const [op,key] of [['tags',''],['rename','F2'],['trash','Delete']]) {
      const b=btn('',()=>{closeDesktopContextMenu();edit(op,targets());});
      b.append(el('span',names[op]),el('kbd',key));
      menu.querySelector('.item-context-separator').before(b);
    }
  }
  function shortcut(op,label,symbol) {
    const b=btn('',()=>{
      window._closeMobileSidebar?.();
      document.querySelector('.ev-settings[open]')?.close();
      browse(op);
    },mobile?'org-shortcut':'sidebar-item');
    b.append(el('span',symbol,'sidebar-item-icon'),el('span',label,'sidebar-item-name'));
    if (mobile) document.querySelector('.ev-settings').append(b);
    else document.getElementById('tagManagerBtn').after(b);
  }
  function touchSelection() {
    const bar = el('div',null,'org-bar');
    let selecting=false;
    const done = btn('取消',()=>{selecting=false;picked.clear();sync();},'org-done');
    window.mountTouchSelection=()=>{
      const spacer=document.querySelector('#topbar .top-spacer');
      if (!spacer || document.querySelector('.org-select')) return;
      spacer.after(btn('选择',()=>{selecting=true;sync();},'org-select'));
    };
    window.mountTouchSelection();
    window.mountTouchSearch=()=>{
      const row=el('div',null,'org-chips org-search');
      row.append(btn('最近使用',()=>browse('history')),btn('颜色筛选',()=>browse('color')),btn('回收站',()=>browse('bin')));
      document.querySelector('.search-field')?.after(row);
    };
    window.mountTouchSearch();
    const count = el('strong');
    bar.hidden = true;
    bar.append(count);
    for (const op of ['tags','folder','rename','trash']) bar.append(btn(({tags:'标签',trash:'回收站'})[op]||names[op],()=>edit(op)));
    bar.append(done);
    document.body.append(bar);
    function sync() {
      count.textContent='已选 '+picked.size;
      bar.hidden=!selecting && !picked.size;
      bar.querySelectorAll('button:not(.org-done)').forEach(b=>b.disabled=!picked.size);
      document.querySelectorAll('.th[data-asset]').forEach(t=>{
        t.classList.toggle('org-picked',picked.has(t.dataset.asset));
        t.setAttribute('aria-pressed',String(picked.has(t.dataset.asset)));
      });
    }
    let timer, origin, held;
    function cancel() {clearTimeout(timer);origin=null;}
    document.addEventListener('pointerdown',e=>{
      cancel();
      held=null;
      const t=e.target.closest('.th[data-asset]');
      if (!t || e.button || picked.size || selecting) return;
      origin=[e.clientX,e.clientY];
      timer=setTimeout(()=>{
        if (!t.isConnected) return;
        held=t;
        picked.add(t.dataset.asset);
        sync();
      },420);
    });
    document.addEventListener('pointermove',e=>{
      if (origin && Math.hypot(e.clientX-origin[0],e.clientY-origin[1])>9) cancel();
    });
    for (const ev of ['pointercancel','pointerup','scroll']) document.addEventListener(ev,cancel,true);
    document.addEventListener('contextmenu',e=>{if (e.target.closest('.th[data-asset]')) e.preventDefault();});
    document.addEventListener('click',e=>{
      if (!picked.size && !selecting) return;
      if (e.target.closest('.tabs,.back,.crumb,.srch,.pt-chip,.org-search')) {done.click();return;}
      const t=e.target.closest('.th[data-asset]');
      if (!t) return;
      e.preventDefault();
      e.stopPropagation();
      if (held===t) return;
      const id=t.dataset.asset;
      if (picked.has(id)) picked.delete(id);
      else if (picked.size<100) picked.add(id);
      else count.textContent='最多 100 项';
      sync();
    },true);
    const hint=el('small','长按缩略图多选，可批量打标、分类、改名或移至回收站。');
    document.querySelector('.ev-settings').append(hint);
  }
  function enable(sender) {
    send=sender;
    shortcut('bin','回收站','♲');
    if (mobile) {
      shortcut('color','颜色筛选','◉');
      touchSelection();
      return;
    }
    document.getElementById('eagleFilterBar').prepend(btn('◉ 颜色',()=>browse('color'),'ef-pill'));
    const actions=document.querySelector('.batch-actions');
    const more=btn('更多…',()=>{
      open('整理 '+ids().length+' 项');
      for (const op of ['tags','rename','trash']) body.append(btn(names[op],()=>edit(op)));
    },'batch-control');
    actions.append(more);
    window.addEventListener('keydown',e=>{
      if (!['F2','Delete'].includes(e.key) || e.repeat || e.altKey || e.metaKey || e.ctrlKey ||
          e.target.closest('input,textarea,select,[contenteditable=true]') ||
          document.querySelector('dialog[open],.preview-overlay,#prefsModal:not([hidden]),.quick-action-overlay,.item-context-menu') ||
          !ids().length) return;
      e.preventDefault();
      e.stopPropagation();
      edit(e.key==='F2'?'rename':'trash');
    },true);
  }
  if (!mobile && /Android.*Mobile|iPhone|iPod|Mobile/i.test(navigator.userAgent)) {
    document.querySelector('.mobile-more-grid')?.prepend(btn('切换到手机版',()=>location.assign('/mobile.html')));
  }
  window.galleryTools = {enable,menu,remember,browse};
  shortcut('history','最近使用','◷');
  if (mobile) document.querySelector('.ev-settings').append(btn('桌面版',()=>location.assign('/?desktop=1'),'org-shortcut'));
})();
