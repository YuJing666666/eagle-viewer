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
    dialog.classList.remove('ev-move-dialog');
    head.replaceChildren(el('strong',title),btn('关闭',()=>{if (!saving) dialog.close();}));
    body.replaceChildren();
    message.textContent = '';
    foot.replaceChildren();
    if (!dialog.open) dialog.showModal();
    return generation;
  }
  dialog.oncancel = e=>{if (saving) e.preventDefault();};
  dialog.onclose = ()=>{ generation++; dialog.classList.remove('ev-move-dialog'); };
  dialog.onkeydown = e=>e.stopPropagation();
  function ids() {
    if (mobile) return [...picked];
    const s = EagleViewer.state;
    return s.currentItems.filter(v=>s.selectedIds.size ? s.selectedIds.has(v.id) : v.id===s.lastFocusedItemId).map(v=>v.id);
  }
  async function save(data) {
    if (saving) return;
    saving = true;
    const trash = data.op==='trash';
    let committed=false;
    if (!trash) message.textContent = '正在保存…';
    try {
      if (trash) {
        const trashIds = data.items.map(i => i.id);
        if (!mobile) {
          state.selectedIds.clear();
          state.lastSelectedId = '';
          state.lastFocusedItemId = '';
          updateBatchBar();
          render.removeItemsFromView?.(trashIds);
        }
        const rows=await api({op:'details',items:data.items});
        data.items=rows.items.map(({id,mtime})=>({id,mtime}));
      }
      const result = await api(data);
      committed=true;
      dialog.close();
      if (mobile) {
        document.querySelector('.org-done')?.click();
        await window.refreshTouchGallery();
        if (trash) return;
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
      if (!trash) showToast('已更新 '+result.count+' 项');
      await Promise.all([fetchTags(),fetchTree()]);
      render.renderTagList();
      render.renderSidebar();
      await refreshCurrentView({ silent: true });
    } catch (e) {
      if (trash) {
        if (!mobile) refreshCurrentView({ silent: true }).catch(()=>{});
        return trashError(committed?'已移入回收站，请刷新列表':e.message);
      }
      if (dialog.open) message.textContent = e.message;
      else if (mobile) location.reload();
      else showToast('已保存，请刷新查看');
    } finally { saving = false; }
  }
  const parts = s=>s.split(/[,，]/).map(t=>t.trim()).filter(Boolean);
  function configure(op, rows, folders) {
    const items = rows.map(({id,mtime})=>({id,mtime}));
    const data = {op,items};
    const submit = btn('保存',()=>save(data),'org-primary');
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
    }
  }
  const names = {rename:'重命名',tags:'整理标签',folder:'分类',trash:'移入回收站'};
  function trashError(text) {
    if (!mobile) return showToast(text,'error');
    const notice=el('div',text,'org-notice');
    document.body.append(notice);
    setTimeout(()=>notice.remove(),3500);
  }
  async function edit(op, list=ids()) {
    if (op==='trash') {
      if (saving) return;
      if (dialog.open) dialog.close();
      if (!list.length || list.length>100) return trashError('请选择 1 至 100 项素材');
      return save({op,items:list.map(id=>({id,mtime:0}))});
    }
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
  const browse = (op,reference)=>window.discovery.open(op,{reference,compact:op==='visual'&&!!reference,mobile,el,btn,input,historyIds,historyKey,send});
  const visualSvg = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"><path d="M3 7h4l2-3h6l2 3h4v13H3z"/><circle cx="12" cy="13" r="3.6"/></svg>';
  const renameSvg = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>';
  const trashSvg = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/></svg>';
  function menu(menu, targets, itemId) {
    const seps = menu.querySelectorAll('.item-context-separator');
    const sep = seps[seps.length - 1];
    const find = btn('', () => { closeDesktopContextMenu(); browse('visual', itemId); });
    find.innerHTML = visualSvg + '<span>以图搜图</span>';
    const ren = btn('', () => { closeDesktopContextMenu(); edit('rename', targets()); });
    ren.innerHTML = renameSvg + '<span>重命名</span><kbd>F2</kbd>';
    sep.before(find, ren);

    const dangerSep = document.createElement('div');
    dangerSep.className = 'item-context-separator';
    const trash = btn('', () => { closeDesktopContextMenu(); edit('trash', targets()); }, 'context-danger');
    trash.innerHTML = trashSvg + '<span>移入回收站</span><kbd>Del</kbd>';
    menu.append(dangerSep, trash);
  }
  function shortcut(op,label,symbol) {
    const b=btn('',()=>{
      window._closeMobileSidebar?.();
      document.querySelector('.ev-settings[open]')?.close();
      browse(op);
    },mobile?'org-shortcut':'sidebar-item');
    b.dataset.page=op;
    b.append(el('span',symbol,'sidebar-item-icon'),el('span',label,'sidebar-item-name'));
    if (mobile) document.querySelector('.ev-settings').append(b);
    else if (op==='bin') {
      b.querySelector('.sidebar-item-icon').innerHTML=trashSvg;
      document.querySelector('[data-page="history"]').after(b);
    } else document.getElementById('tagManagerBtn').after(b);
  }
  function touchSelection() {
    const bar = el('div',null,'org-bar');
    let selecting=false;
    const done = btn('取消',()=>{selecting=false;picked.clear();sync();},'org-done');
    window.mountTouchSelection=()=>{
      if (window.innerWidth <= 768) return;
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
    const count = el('strong', '', 'org-count');
    bar.hidden = true;
    const moreSheet = () => {
      const list = ids();
      if (!list.length) return;
      open('整理 ' + list.length + ' 项');
      if (list.length === 1) {
        body.append(
          btn('查看与编辑属性', async () => {
            const token = open('素材属性');
            try {
              const rows = await api({ op: 'details', items: list.map(id => ({ id, mtime: 0 })) });
              if (token === generation) properties(rows.items[0], body);
            } catch (e) { message.textContent = e.message; }
          }),
          btn('以图搜图（找相似）', () => {
            const id = list[0];
            dialog.close();
            done.click();
            browse('visual', id);
          })
        );
      }
      body.append(
        btn('评分 0–5', () => window.tagDesk.rate(list)),
        btn('重命名', () => edit('rename', list)),
        btn('复制到其他资源库', () => window.libraryTransfer.copy(list)),
        btn('移至回收站', () => edit('trash', list))
      );
      if (window.tagDesk.canUndo()) body.append(btn('撤销上次评分或合并', window.tagDesk.undo));
    };
    const tagBtn = btn('标签', () => edit('tags'), 'org-action');
    const folderBtn = btn('分类', () => edit('folder'), 'org-action');
    const moreBtn = btn('更多', moreSheet, 'org-action');
    bar.append(count, tagBtn, folderBtn, moreBtn, done);
    document.body.append(bar);
    function sync() {
      count.textContent = picked.size ? ('已选 ' + picked.size) : '选择素材';
      bar.hidden = !selecting && !picked.size;
      bar.querySelectorAll('button:not(.org-done)').forEach(b => b.disabled = !picked.size);
      document.querySelectorAll('.th[data-asset]').forEach(t => {
        t.classList.toggle('org-picked', picked.has(t.dataset.asset));
        t.setAttribute('aria-pressed', String(picked.has(t.dataset.asset)));
      });
    }
    let timer, origin, held;
    function cancel() {clearTimeout(timer);origin=null;}
    document.addEventListener('pointerdown',e=>{
      cancel();
      held=null;
      if (window.innerWidth <= 768) return;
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
  // Keep unsaved edits in this tab when moving between gallery items.
  const drafts=new Map();
  function properties(item, host) {
    const form=el('form',null,'ev-props');
    const name=input('素材名称',item.name);
    name.required=true;
    name.maxLength=120;
    const note=el('textarea');
    note.placeholder='添加备注…';
    note.value=item.annotation || '';
    note.maxLength=12000;
    note.rows=3;
    const rating=el('div',null,'ev-rating');
    const chips=el('div',null,'ev-tags');
    const tag=input('输入标签，回车添加');
    const status=el('output');
    const saveButton=el('button','保存','ev-save');
    const actions=el('div',null,'ev-actions');
    const tags=new Set(item.tags||[]);
    let star=item.star || 0;
    function drawStars() {
      rating.replaceChildren();
      for (let i=1;i<=5;i++) {
        const b=btn(i<=star?'★':'☆',()=>{star=star===i?0:i;drawStars();dirty();});
        b.setAttribute('aria-label',i+' 星');
        b.setAttribute('aria-pressed',String(i<=star));
        rating.append(b);
      }
      rating.append(btn('清除',()=>{star=0;drawStars();dirty();}));
    }
    function drawTags() {
      chips.replaceChildren();
      for (const value of tags) {
        const b=btn(value+' ×',()=>{tags.delete(value);drawTags();dirty();});
        b.title='移除 '+value;
        chips.append(b);
      }
    }
    function addTags() {
      parts(tag.value).forEach(t=>tags.add(t));
      tag.value='';
      drawTags();
    }
    function dirty() {
      drafts.set(item.id,{mtime:item.mtime,name:name.value,annotation:note.value,star,tags:[...tags],input:tag.value});
      saveButton.disabled=false;
      status.textContent='未保存';
    }
    tag.onkeydown=e=>{
      if (!e.isComposing && e.key==='Enter') {e.preventDefault();addTags();dirty();}
    };
    form.onkeydown=e=>{
      e.stopPropagation();
      if (e.isComposing) return;
      if ((e.ctrlKey||e.metaKey) && e.key==='Enter') {
        e.preventDefault();
        if (!saveButton.disabled) form.requestSubmit();
      }
      if (e.key==='Escape') {e.preventDefault();e.target.blur();}
    };
    function reset() {
      drafts.delete(item.id);
      name.value=item.name;
      note.value=item.annotation || '';
      star=item.star || 0;
      tags.clear();
      for (const t of item.tags||[]) tags.add(t);
      tag.value='';
      drawTags();
      drawStars();
      status.textContent='';
      saveButton.disabled=true;
    }
    form.oninput=dirty;
    actions.append(status,btn('重置',reset),saveButton);
    form.append(el('label','名称'),name,rating,el('label','标签'),chips,tag,el('label','备注'),note,actions);
    const draft=drafts.get(item.id);
    reset();
    if (draft && draft.mtime===item.mtime) {
      name.value=draft.name;
      note.value=draft.annotation;
      star=draft.star;
      tags.clear();
      draft.tags.forEach(t=>tags.add(t));
      tag.value=draft.input;
      drawStars();
      drawTags();
      dirty();
    }
    host.append(form);
    form.onsubmit=async e=>{
      e.preventDefault();
      if (saveButton.disabled || !name.value.trim()) return;
      addTags();
      const request={op:'properties',items:[{id:item.id,mtime:item.mtime,name:name.value.trim()}],
        star,annotation:note.value,add:[...tags].filter(t=>!(item.tags||[]).includes(t)),
        remove:(item.tags||[]).filter(t=>!tags.has(t))};
      if (star===(item.star||0)) delete request.star;
      if (note.value===(item.annotation||'')) delete request.annotation;
      if (request.items[0].name===item.name) delete request.items[0].name;
      form.inert=true;
      status.textContent='保存中…';
      try {
        await api(request);
        drafts.delete(item.id);
        if (mobile) {
          dialog.close();
          document.querySelector('.org-done')?.click();
          await window.refreshTouchGallery();
          return;
        }
        const detail=await fetchItemDetail(item.id);
        if (detail) {
          Object.assign(item,detail);
          const current=state.currentItems.find(v=>v.id===item.id);
          if (current) Object.assign(current,detail);
        }
        await fetchTags();
        render.renderTagList();
        if (state.inspectorItem?.id===item.id) {
          render.renderContent();
          openInspector(item);
        }
        showToast('属性已保存');
      } catch(error) {
        status.textContent=error.message;
        form.inert=false;
      }
    };
  }
  function mountInspector(item,inner) {
    if (!send || !Object.hasOwn(item,'annotation') || inner.querySelector('.ev-props')) return;
    const identity=inner.querySelector('.inspector-identity');
    if (!identity) return;
    identity.replaceChildren();
    properties(item,identity);
    for (const field of inner.querySelectorAll('.inspector-field')) {
      if (['标签','Eagle 备注'].includes(field.querySelector('.inspector-field-label')?.textContent)) field.remove();
    }
  }
  function inlineFolder(host, parent, current, submit) {
    document.querySelector('.ev-folder-form')?.remove();
    const form=el('form',null,'ev-folder-form');
    const field=input('文件夹名称',current?.name || '未命名文件夹');
    field.maxLength=100;
    const ok=btn('✓',()=>form.requestSubmit());
    ok.setAttribute('aria-label','保存文件夹');
    const cancel=btn('×',()=>form.remove());
    cancel.setAttribute('aria-label','取消');
    form.append(field,ok,cancel);
    if (current) {
      const note=input('描述（可选）',current.description || '');
      note.maxLength=1000;
      form.append(note);
    }
    form.onkeydown=e=>{
      e.stopPropagation();
      if (e.isComposing) return;
      if (e.key==='Escape') form.remove();
      if (e.key==='Enter') {e.preventDefault();form.requestSubmit();}
    };
    form.onsubmit=async e=>{
      e.preventDefault();
      if (ok.disabled) return;
      const title=field.value.trim();
      if (!title || title.includes('/')) {field.focus();return;}
      ok.disabled=cancel.disabled=true;
      try {
        await submit(current ? {op:'renameFolder',folder:current.id,title,description:form.querySelectorAll('input')[1].value}
          : {op:'create',target:parent,title});
        form.remove();
      } catch(err) {
        ok.disabled=cancel.disabled=false;
        const status=form.querySelector('output') || el('output');
        status.textContent=err.message;
        form.append(status);
      }
    };
    if (host.id==='folderTree' || host.id==='viewBody') host.prepend(form);
    else host.after(form);
    form.scrollIntoView({block:'nearest'});
    field.focus();
    field.select();
  }
  function touchFolders(root,parent) {
    if (!send || !mobile) return;
    async function submit(data) {
      await api(data);
      await window.refreshTouchGallery();
    }
    const create=btn('＋ 新建文件夹',()=>inlineFolder(root,parent,null,submit),'ev-folder-add');
    root.prepend(create);
    root.querySelectorAll('.fr:not(.locked)').forEach(row=>{
      const edit=btn('编辑',async()=>{
        try {
          const tree=await fetch('/api/tree').then(r=>r.json());
          function find(nodes) {
            for (const n of nodes) {
              if (n.id===row.dataset.fid) return n;
              const child=find(n.children||[]);
              if (child) return child;
            }
          }
          const current=find(tree.folders);
          if (current && row.isConnected) inlineFolder(wrap,parent,current,submit);
        } catch {edit.textContent='重试';}
      },'ev-folder-edit');
      const del=btn('删除',()=>{
        const name=row.querySelector('.fn')?.textContent || row.textContent.trim();
        const box=el('dialog',null,'bin-confirm');
        const cancel=btn('取消',()=>box.close());
        const ok=btn('删除文件夹',async()=>{
          cancel.disabled=ok.disabled=true;
          ok.textContent='删除中…';
          try {
            await submit({op:'deleteFolder',folder:row.dataset.fid});
            box.close();
          } catch {
            cancel.disabled=ok.disabled=false;
            ok.textContent='删除文件夹';
          }
        },'bin-danger');
        const actions=el('footer');
        actions.append(cancel,ok);
        box.append(el('strong','删除文件夹？'),el('p','将删除「'+name+'」。仅移除文件夹，素材文件仍保留在资料库中。'),actions);
        box.onclose=()=>box.remove();
        box.onclick=e=>{if (e.target===box && !ok.disabled) box.close();};
        document.body.append(box);
        box.showModal();
      },'ev-folder-edit ev-folder-del');
      const wrap=el('div',null,'ev-touch-folder');
      row.replaceWith(wrap);
      wrap.append(row,edit,del);
    });
  }
  function folderControls() {
    const section=document.getElementById('folderSection');
    const tree=document.getElementById('folderTree');
    const title=section.querySelector('.sidebar-section-title');
    title.title='拖到这里移至顶层，拖到文件夹上、下边缘排序，中间归入子层级';
    const plus=btn('＋',()=>editFolder('create','',''),'ev-new-folder');
    plus.setAttribute('aria-label','新建顶层文件夹');
    plus.title='新建顶层文件夹';
    title.after(plus);
    const menu=el('div',null,'item-context-menu ev-folder-menu');
    menu.hidden=true;
    document.body.append(menu);
    function hide() {menu.hidden=true;menu.classList.remove('open');}
    document.addEventListener('pointerdown',e=>{if (!menu.contains(e.target)) hide();},true);
    document.addEventListener('keydown',e=>{
      if (e.key==='Escape' && !menu.hidden) {hide();e.preventDefault();e.stopPropagation();}
    },true);
    let writing=false;
    function findParentId(nodes,targetId,parentId='') {
      for (const n of nodes || []) {
        if (n.id===targetId) return parentId;
        const found=findParentId(n.children,targetId,n.id);
        if (found!==null) return found;
      }
      return null;
    }
    function collectSubtreeIds(node,out=new Set()) {
      if (!node) return out;
      out.add(node.id);
      for (const child of node.children || []) collectSubtreeIds(child,out);
      return out;
    }
    function hasLockedDescendant(node) {
      if (!node) return false;
      if (node.locked) return true;
      return (node.children || []).some(hasLockedDescendant);
    }
    function menuSvg(path) {
      return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">'+path+'</svg>';
    }
    function menuItem(label,iconPath,action,opts={}) {
      const b=el('button',null,opts.danger ? 'ev-menu-danger' : '');
      b.type='button';
      b.innerHTML=menuSvg(iconPath)+'<span></span>'+(opts.kbd ? '<kbd>'+opts.kbd+'</kbd>' : '');
      b.querySelector('span').textContent=label;
      b.onclick=()=>{hide();action();};
      return b;
    }
    function confirmDeleteFolder(id) {
      const node=findFolderNodeById(id,state.treeData);
      if (!node || node.locked) return;
      if (hasLockedDescendant(node)) {showToast('包含受保护的子文件夹，无法删除');return;}
      const subtree=collectSubtreeIds(node);
      const subCount=subtree.size-1;
      const box=el('dialog',null,'bin-confirm');
      const desc=subCount
        ? '将删除「'+node.name+'」及其 '+subCount+' 个子文件夹。仅移除文件夹，素材文件仍保留在资料库中。'
        : '将删除「'+node.name+'」。仅移除文件夹，素材文件仍保留在资料库中。';
      const cancel=btn('取消',()=>box.close());
      const del=btn('删除文件夹',async()=>{
        cancel.disabled=del.disabled=true;
        del.textContent='删除中…';
        try {
          await commit({op:'deleteFolder',folder:id,removedSet:subtree});
          box.close();
          showToast('已删除文件夹「'+node.name+'」');
        } catch(err) {
          cancel.disabled=del.disabled=false;
          del.textContent='删除文件夹';
          showToast(err.message || '删除失败');
        }
      },'bin-danger');
      const actions=el('footer');
      actions.append(cancel,del);
      box.append(el('strong','删除文件夹？'),el('p',desc),actions);
      box.onclose=()=>box.remove();
      box.onclick=e=>{if (e.target===box && !del.disabled) box.close();};
      document.body.append(box);
      box.showModal();
      cancel.focus();
    }
    async function commit(data) {
      if (writing) throw new Error('请等待保存完成');
      writing=true;
      const removedSet=data.removedSet;
      const payload={...data};
      delete payload.removedSet;
      try {
        const result=await api(payload);
        if (dialog.open) dialog.close();
        await fetchTree();
        if (payload.op==='deleteFolder') {
          if (result.id) expandFolderPathTo(result.id,state.treeData);
          render.renderSidebar();
          if (state.currentView==='folder' && removedSet?.has(state.currentFolderId)) {
            if (result.id) await loadFolderItems(result.id,true,false);
            else await loadAllItems(true,false);
          } else {
            await refreshCurrentView({ silent: true });
          }
          return result;
        }
        expandFolderPathTo(result.id,state.treeData);
        render.renderSidebar();
        await refreshCurrentView({ silent: true });
        tree.querySelector('[data-folder-id="'+CSS.escape(result.id)+'"]')?.scrollIntoView({block:'nearest'});
        if (payload.op==='move') {
          const destNode=payload.target ? findFolderNodeById(payload.target,state.treeData) : null;
          showToast(destNode ? '已移动至「'+destNode.name+'」' : '已移动至顶层目录');
        }
        return result;
      } catch(e) {
        if (payload.op!=='move') throw e;
        if (dialog.open) message.textContent=e.message;
        else showToast(e.message);
      } finally {writing=false;}
    }
    function openMoveFolderDialog(folderId) {
      const movingNode=findFolderNodeById(folderId,state.treeData);
      if (!movingNode || movingNode.locked) return;
      if (hasLockedDescendant(movingNode)) {showToast('包含受保护的子文件夹，无法移动');return;}
      const currentParentId=findParentId(state.treeData,folderId) || '';
      const forbidden=collectSubtreeIds(movingNode);
      open('移动文件夹');
      dialog.classList.add('ev-move-dialog');
      const closeBtn=el('button',null,'ev-move-close');
      closeBtn.type='button';
      closeBtn.setAttribute('aria-label','关闭');
      closeBtn.innerHTML=menuSvg('<path d="M18 6 6 18M6 6l12 12"/>');
      closeBtn.onclick=()=>{if (!writing) dialog.close();};
      head.replaceChildren(el('strong','移动文件夹'),closeBtn);
      foot.replaceChildren();

      const searchWrap=el('label',null,'ev-move-search');
      searchWrap.innerHTML=menuSvg('<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>');
      const searchInput=input('搜索');
      searchWrap.append(searchInput);
      const hint=el('div','在下方列表选择移动的位置：','ev-move-hint');
      const list=el('div',null,'ev-move-tree');
      body.append(searchWrap,hint,list);

      const expanded=new Set();
      // Auto-expand ancestors of the moving folder so user immediately has spatial context
      (function expandAncestors(nodes,trail) {
        for (const n of nodes || []) {
          if (n.id===folderId) {trail.forEach(t=>expanded.add(t));return true;}
          if (expandAncestors(n.children,[...trail,n.id])) return true;
        }
        return false;
      })(state.treeData,[]);

      const folderSvg=menuSvg('<path d="M3 6.5A1.5 1.5 0 0 1 4.5 5h4.2l1.8 2h9A1.5 1.5 0 0 1 21 8.5v9A1.5 1.5 0 0 1 19.5 19h-15A1.5 1.5 0 0 1 3 17.5z"/>');
      const rootSvg=menuSvg('<path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5.5v-6.5h-5V21H4a1 1 0 0 1-1-1z"/>');
      const chevSvg=menuSvg('<path d="m9 6 6 6-6 6"/>');

      function matches(node,q) {
        if (!q) return true;
        if ((node.name || '').toLowerCase().includes(q)) return true;
        return (node.children || []).some(ch=>!ch.locked && matches(ch,q));
      }

      function renderTree() {
        const q=searchInput.value.trim().toLowerCase();
        list.replaceChildren();

        if (!q || '顶层目录 根目录'.includes(q)) {
          const rootDisabled=currentParentId==='';
          const rootRow=el('button',null,'ev-move-row ev-move-root'+(rootDisabled ? ' is-disabled' : ''));
          rootRow.type='button';
          rootRow.disabled=rootDisabled;
          rootRow.innerHTML='<span class="ev-move-spacer"></span>'+rootSvg+'<span class="ev-move-name">顶层（根目录）</span>'
            +(rootDisabled ? '<small class="ev-move-badge">当前位置</small>' : '');
          if (!rootDisabled) rootRow.onclick=()=>commit({op:'move',folder:folderId,target:''});
          list.append(rootRow);
        }

        function buildNodes(nodes,container) {
          let count=0;
          for (const n of nodes || []) {
            if (n.locked || !matches(n,q)) continue;
            count++;
            const visibleChildren=(n.children || []).filter(ch=>!ch.locked && matches(ch,q));
            const hasChildren=visibleChildren.length>0;
            const isOpen=q ? true : expanded.has(n.id);
            const isSelfOrChild=forbidden.has(n.id);
            const isCurrentParent=n.id===currentParentId;
            const disabled=isSelfOrChild || isCurrentParent;

            const wrap=el('div',null,'ev-move-node');
            const row=el('div',null,'ev-move-row'+(disabled ? ' is-disabled' : ''));
            if (hasChildren) {
              const tog=el('button',null,'ev-move-toggle'+(isOpen ? ' is-open' : ''));
              tog.type='button';
              tog.setAttribute('aria-label',isOpen ? '收起' : '展开');
              tog.innerHTML=chevSvg;
              tog.onclick=e=>{
                e.stopPropagation();
                if (expanded.has(n.id)) expanded.delete(n.id);
                else expanded.add(n.id);
                renderTree();
              };
              row.append(tog);
            } else {
              row.append(el('span',null,'ev-move-spacer'));
            }
            const pick=el('button',null,'ev-move-pick');
            pick.type='button';
            pick.disabled=disabled;
            pick.innerHTML=folderSvg+'<span class="ev-move-name"></span>'
              +(isCurrentParent ? '<small class="ev-move-badge">当前位置</small>' : '');
            pick.querySelector('.ev-move-name').textContent=n.name;
            if (!disabled) pick.onclick=()=>commit({op:'move',folder:folderId,target:n.id});
            row.append(pick);
            wrap.append(row);

            if (hasChildren && isOpen) {
              const branch=el('div',null,'ev-move-children');
              buildNodes(visibleChildren,branch);
              wrap.append(branch);
            }
            container.append(wrap);
          }
          return count;
        }

        const matched=buildNodes(state.treeData,list);
        if (!matched && q) list.append(el('div','没有匹配的文件夹','ev-move-empty'));
      }

      searchInput.oninput=renderTree;
      renderTree();
      searchInput.focus();
    }
    function editFolder(op,folder,title) {
      hide();
      if (op==='move') {
        openMoveFolderDialog(folder);
        return;
      }
      const node=folder ? tree.querySelector('[data-folder-id="'+CSS.escape(folder)+'"]') : null;
      const current=op==='renameFolder' ? findFolderNodeById(folder,state.treeData) : null;
      if (folder && !node) return;
      if (node) {
        expandFolderPathTo(folder,state.treeData);
        for (let el=node.parentElement;el && el!==tree;el=el.parentElement) el.classList.remove('collapsed');
      }
      if (innerWidth<=1024) document.getElementById('sidebar').classList.add('mobile-open');
      inlineFolder(node?.querySelector('.folder-row') || tree,folder,current,commit);
    }
    const rowOf=e=>e.target.closest('.folder-row:not(.locked)');
    const idOf=row=>row.parentElement.dataset.folderId;
    function folderMenu(id,x,y) {
      const node=findFolderNodeById(id,state.treeData);
      if (!node || node.locked) return;
      const parentId=findParentId(state.treeData,id) || '';
      const sep1=el('div',null,'item-context-separator');
      const sep2=el('div',null,'item-context-separator');
      menu.replaceChildren(
        menuItem('新增文件夹','<path d="M12 10v6M9 13h6"/><path d="M3 6.5A1.5 1.5 0 0 1 4.5 5h4.2l1.8 2h9A1.5 1.5 0 0 1 21 8.5v9A1.5 1.5 0 0 1 19.5 19h-15A1.5 1.5 0 0 1 3 17.5z"/>',()=>editFolder('create',parentId,'')),
        menuItem('新增子文件夹','<path d="M3 6.5A1.5 1.5 0 0 1 4.5 5h4.2l1.8 2h9A1.5 1.5 0 0 1 21 8.5v9A1.5 1.5 0 0 1 19.5 19h-15A1.5 1.5 0 0 1 3 17.5z"/><path d="M10 13h5M12.5 10.5v5"/>',()=>editFolder('create',id,'')),
        menuItem('移动文件夹','<path d="M3 6.5A1.5 1.5 0 0 1 4.5 5h4.2l1.8 2h9A1.5 1.5 0 0 1 21 8.5v9A1.5 1.5 0 0 1 19.5 19h-15A1.5 1.5 0 0 1 3 17.5z"/><path d="M9 13h6m-2.5-2.5L15 13l-2.5 2.5"/>',()=>editFolder('move',id,'')),
        sep1,
        menuItem('编辑文件夹','<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/>',()=>editFolder('renameFolder',id,node.name),{kbd:'F2'}),
        sep2,
        menuItem('删除文件夹','<path d="M3 6.5A1.5 1.5 0 0 1 4.5 5h4.2l1.8 2h9A1.5 1.5 0 0 1 21 8.5v9A1.5 1.5 0 0 1 19.5 19h-15A1.5 1.5 0 0 1 3 17.5z"/><path d="m10 11 4 4m0-4-4 4"/>',()=>confirmDeleteFolder(id),{danger:true,kbd:'Del'})
      );
      menu.hidden=false;
      menu.classList.add('open');
      menu.style.left=Math.max(8,Math.min(x,innerWidth-menu.offsetWidth-8))+'px';
      menu.style.top=Math.max(8,Math.min(y,innerHeight-menu.offsetHeight-8))+'px';
    }
    document.addEventListener('contextmenu',e=>{
      const row=e.target.closest('#folderTree .folder-row:not(.locked)');
      const card=e.target.closest('[data-destination]:not(.locked)');
      if (!row && !card) return;
      e.preventDefault();
      e.stopPropagation();
      folderMenu(row?idOf(row):card.dataset.destination,e.clientX,e.clientY);
    },true);
    tree.addEventListener('keydown',e=>{
      const row=rowOf(e);
      if (!row) return;
      if (e.key==='F2') {
        e.preventDefault();e.stopPropagation();
        editFolder('renameFolder',idOf(row),'');
      } else if ((e.key==='Delete' || e.key==='Backspace') && !state.selectedIds.size) {
        e.preventDefault();e.stopPropagation();
        confirmDeleteFolder(idOf(row));
      }
    },true);
    tree.addEventListener('click',e=>{
      const more=e.target.closest('.ev-folder-more');
      if (!more) return;
      e.preventDefault();e.stopPropagation();
      const r=more.getBoundingClientRect();
      folderMenu(more.parentElement.dataset.folderId,r.left,r.bottom);
    },true);
    document.body.classList.add('ev-folder-enabled');
    tree.addEventListener('pointerdown',e=>{
      const row=rowOf(e);
      if (row && e.pointerType==='mouse') row.draggable=true;
    });
    let dragged,hover,expand;
    function clear() {
      clearTimeout(expand);
      if (hover) delete hover.dataset.place;
      hover=null;
    }
    tree.addEventListener('dragstart',e=>{
      const row=rowOf(e);
      if (!row) return;
      dragged=idOf(row);
      e.dataTransfer.setData('application/x-eagle-folder',dragged);
      e.dataTransfer.effectAllowed='move';
    });
    section.addEventListener('dragover',e=>{
      if (!dragged) return;
      e.preventDefault();
      const row=rowOf(e) || (e.target===title?title:null);
      if (!row || row.closest('[data-folder-id="'+CSS.escape(dragged)+'"]')) {
        clear();
        e.dataTransfer.dropEffect='none';
        return;
      }
      const r=row.getBoundingClientRect();
      const y=(e.clientY-r.top)/r.height;
      const place=row===title?'inside':y<.26?'before':y>.74?'after':'inside';
      if (hover!==row || row.dataset.place!==place) {
        clear();
        hover=row;
        row.dataset.place=place;
        if (place==='inside' && row!==title && !state.folderExpanded[idOf(row)]) {
          expand=setTimeout(()=>row.querySelector('.folder-chevron:not(.is-leaf)')?.click(),650);
        }
      }
      e.dataTransfer.dropEffect='move';
    });
    section.addEventListener('dragleave',e=>{if (!section.contains(e.relatedTarget)) clear();});
    section.addEventListener('drop',e=>{
      if (!dragged) return;
      e.preventDefault();
      if (hover && hover.contains(e.target)) commit({op:'move',folder:dragged,
        target:hover===title?'':idOf(hover),position:hover.dataset.place});
      clear();
      dragged=null;
    });
    document.addEventListener('dragend',()=>{clear();dragged=null;});
  }
  function openSearchTool(kind, initialQuery, file) {
    if (!send) return;
    window._closeMobileSidebar?.();
    window._closeMobileSearchSheet?.();
    document.getElementById('prefsCloseBtn')?.click();
    if (!mobile) {
      clearTimeout(state.searchTimeout);
      document.getElementById('searchSuggest')?.classList.remove('open');
    }
    const ui={mobile,el,btn,input,historyIds,historyKey,send};
    if (kind === 'semantic') {
      window.discovery.open('visual', { semanticMode: true, compact:true, initialQuery: initialQuery || '', mobile, el, btn, input, historyIds, historyKey, send });
    } else if (kind === 'visual') {
      window.discovery.open('visual',{...ui,compact:true,file});
    } else if (kind === 'search') {
      window.discovery.open('search',{...ui,inline:!mobile,initialQuery:initialQuery??document.getElementById("searchInput")?.value,openSearchTool},mobile);
    }
  }
  function enable(sender) {
    send=sender;
    const ctx={el,btn,input,open,body,foot,message,send,dialog,mobile,ids,current:t=>t===generation&&dialog.open};
    window.tagDesk.init(ctx);
    window.libraryTransfer.init(ctx);
    if (!mobile) window.libraryWorkspace.quick(ctx);
    shortcut('random','随机浏览','⤨');
    shortcut('bin','回收站','♲');
    document.addEventListener('paste',e=>{
      if (!e.target.matches?.('#searchInput,#mobileSearchInput,#srchInput,#srchInput2')) return;
      const image=Array.from(e.clipboardData?.files||[]).find(f=>f.type.startsWith('image/'));
      if (!image) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      openSearchTool('visual','',image);
    },true);
    if (mobile) {
      shortcut('visual','以图搜图','▣');
      const semantic=btn('',()=>{
        document.querySelector('.ev-settings[open]')?.close();
        window.discovery.open('visual',{semanticMode:true,mobile,el,btn,input,historyIds,historyKey,send});
      },'org-shortcut');
      semantic.dataset.page='semantic';
      semantic.append(el('span','✦','sidebar-item-icon'),el('span','语义搜索','sidebar-item-name'));
      document.querySelector('[data-page=visual]')?.after(semantic);
      shortcut('duplicates','重复图片','▧');
      shortcut('smart','智能文件夹规则','⚙');
      shortcut('search','高级筛选','▽');
      shortcut('color','颜色筛选','◉');
      touchSelection();
      return;
    }
    window.visualSearch.mountSearchTools({
      onFilter: () => openSearchTool('search'),
    });
    window.studioToolMenu.add(btn('图像与语义搜索',()=>browse('visual')), {
      group:'maintain',desc:'更新本地索引、管理向量与 Magpie 模型'});
    window.studioToolMenu.add(btn('相似图检测',()=>window.discovery.open('visual',
      {groupMode:true,mobile,el,btn,input,historyIds,historyKey,send})), {
      group:'maintain',desc:'按相似程度分组对比图片'});
    const dupBtn = btn('重复图片', () => browse('duplicates'));
    window.studioToolMenu.add(dupBtn, { group: 'maintain', desc: '扫描并清理完全重复的图片' });
    const smartBtn = btn('智能文件夹规则', () => browse('smart'));
    window.studioToolMenu.add(smartBtn, { group: 'maintain', desc: '管理自动分类与多条件规则' });
    folderControls();
    if (state.inspectorItem) mountInspector(state.inspectorItem,document.getElementById('inspectorInner'));
    document.getElementById('eagleFilterBar').prepend(btn('◉ 颜色',()=>browse('color'),'ef-pill'));
    const actions=document.querySelector('.batch-actions');
    const popup=el('div',null,'ev-batch-menu');
    popup.id='batchMoreMenu';
    popup.setAttribute('popover','auto');
    popup.setAttribute('role','menu');
    popup.setAttribute('aria-label','更多操作');
    document.body.append(popup);
    const more=btn('更多',event=>{
      event.preventDefault();
      if (popup.matches(':popover-open')) return popup.hidePopover();
      const list=ids();
      if (!list.length) return;
      popup.replaceChildren();
      function action(icon,text,run,danger=false) {
        const b=btn('',()=>{popup.hidePopover();run();},danger?'context-danger':'');
        b.setAttribute('role','menuitem');
        b.innerHTML=icon;
        b.append(el('span',text));
        popup.append(b);
      }
      const separator=()=>popup.append(el('div',null,'item-context-separator'));
      const imgs=getSelectedItems().filter(i=>isImageExt(i.ext));
      if (list.length===1) {
        const current=state.currentItems.find(i=>i.id===list[0]);
        action(iconInfo(),'查看详情',()=>render.openInspector(current));
        action(visualSvg,'以图搜图',()=>browse('visual',list[0]));
      } else if (imgs.length>1) action(iconCompare(),'对比图片',()=>openCompare(imgs));
      action(renameSvg,'重命名',()=>edit('rename',list));
      action(iconTag(),'整理标签',()=>edit('tags',list));
      action(iconSliders(),'评分',()=>window.tagDesk.rate(list));
      if (window.tagDesk.canUndo()) action(iconRefresh(),'撤销上次评分或合并',()=>window.tagDesk.undo());
      separator();
      action(iconCopy(),'复制链接',()=>copySelectedLinks());
      action(iconFolder(),'复制到其他资源库',()=>window.libraryTransfer.copy(list));
      if (window.exportSelection) {
        action(iconDownload(),list.length>1?'打包下载':'下载原件',()=>window.exportSelection(list,true));
        if (imgs.length===list.length) action(iconExport(),'调整尺寸与格式…',()=>window.exportSelection(list));
      }
      separator();
      action(iconCheck(),'全选当前视图',()=>{
        state.currentItems.forEach(i=>state.selectedIds.add(i.id));
        updateBatchBar();
        updateCheckboxesInView();
      });
      action(iconCollection(),'反选',()=>invertSelection());
      separator();
      action(trashSvg,'移入回收站',()=>edit('trash',list),true);
      const r=more.getBoundingClientRect();
      popup.style.bottom=(innerHeight-r.top+14)+'px';
      popup.style.maxHeight=Math.max(80,r.top-22)+'px';
      popup.showPopover();
      popup.style.left=Math.max(8,Math.min(innerWidth-popup.offsetWidth-8,r.right-popup.offsetWidth))+'px';
      popup.querySelector('button').focus({preventScroll:true});
    },'batch-touch-more');
    more.popoverTargetElement=popup;
    more.setAttribute('aria-haspopup','menu');
    more.setAttribute('aria-controls',popup.id);
    popup.addEventListener('beforetoggle',e=>{
      const show=e.newState==='open';
      popup.classList.toggle('item-context-menu',show);
      popup.classList.toggle('open',show);
      more.setAttribute('aria-expanded',String(show));
    });
    popup.onkeydown=e=>{
      e.stopPropagation();
      if (e.key==='Escape') {popup.hidePopover();more.focus();}
      if (['ArrowDown','ArrowUp'].includes(e.key)) {
        e.preventDefault();
        const items=[...popup.querySelectorAll('button')];
        items[(items.indexOf(document.activeElement)+(e.key==='ArrowDown'?1:-1)+items.length)%items.length].focus();
      }
    };
    window.addEventListener('resize',()=>{if(popup.matches(':popover-open')) popup.hidePopover();});
    const clearBtn = document.getElementById('clearSelectBtn');
    if (clearBtn) clearBtn.before(more);
    else actions.append(more);
    window.addEventListener('keydown',e=>{
      if (e.target.closest('#folderTree')) return;
      if (!['F2','Delete'].includes(e.key) || e.repeat || e.altKey || e.metaKey || e.ctrlKey ||
          e.target.closest('input,textarea,select,[contenteditable=true]') ||
          document.querySelector('.ds-page,dialog[open],.compare-overlay,.preview-overlay,#prefsModal:not([hidden]),.quick-action-overlay,.item-context-menu:not([hidden])') ||
          !ids().length) return;
      e.preventDefault();
      e.stopPropagation();
      edit(e.key==='F2'?'rename':'trash');
    },true);
  }
  if (!mobile && /Android.*Mobile|iPhone|iPod|Mobile/i.test(navigator.userAgent)) {
    const grid = document.querySelector('.mobile-more-grid');
    if (grid) {
      const sw = btn('', () => location.assign('/mobile.html'));
      sw.innerHTML = '<span><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="7" y="2" width="10" height="20" rx="2"/><line x1="12" y1="18" x2="12.01" y2="18"/></svg></span><strong>手机版视图</strong><small>切换精简触控界面</small>';
      grid.prepend(sw);
    }
  }
  window.galleryTools = {enable,touchFolders,menu,remember,browse,mountInspector,openSearchTool};
  shortcut('history','最近使用','◷');
  if (mobile) document.querySelector('.ev-settings').append(btn('桌面版',()=>location.assign('/?desktop=1'),'org-shortcut'));
})();
