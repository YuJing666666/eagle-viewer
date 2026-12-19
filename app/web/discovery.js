window.discovery=(()=>{
  const titles={visual:'以图搜图',history:'最近使用',bin:'回收站',color:'颜色筛选',search:'高级筛选',smart:'智能文件夹规则',random:'随机浏览',duplicates:'重复图片'};
  let active, context;
  function close() {
    if (!active) return;
    active.dispose?.();
    active.remove();
    active=null;
    document.querySelectorAll('[data-page].ds-active').forEach(b=>b.classList.remove('ds-active'));
    if (history.state?.discovery) history.replaceState(null,'');
  }
  window.addEventListener('popstate',e=>{
    if (document.querySelector('.preview-overlay') || e.state?.pv) return;
    if (e.state?.discovery && context && active?.dataset.mode!==e.state.discovery) open(e.state.discovery,context,false);
    else if (!e.state?.discovery) close();
  });
  document.addEventListener('click',e=>{
    if (active?.classList.contains('ds-docked') && e.target.closest('#searchInput')) return;
    if (active?.classList.contains('ds-inline')) {
      if (e.target.closest('.ds-search-popover,.search-tool-btn[data-page=search],[data-inline-toggle]')) return;
      if (active.closePopover && !active.popoverHidden?.()) {
        if (active.classList.contains('has-results')) { active.closePopover(); return; }
        close();
        return;
      }
    }
    if (active && e.target.closest('#sidebar,#tabs,#topbar,.toolbar') && !e.target.closest('[data-page]')) close();
  },true);
  document.addEventListener('input',e=>{
    if(e.target.id==='searchInput' && active?.classList.contains('ds-docked')) close();
  });
  document.addEventListener('keydown',e=>{
    if (!active || document.querySelector('.preview-overlay,.compare-overlay,dialog[open]')) return;
    if (active.binKey?.(e)) {e.preventDefault();e.stopImmediatePropagation();return;}
    if (e.key==='Escape') {
      e.preventDefault();
      if (active.classList.contains('ds-inline') && active.classList.contains('has-results') && !active.popoverHidden?.()) {
        active.closePopover?.();
      } else close();
      return;
    }
    if (!e.target.closest('.ds-page input,.ds-page select,.ds-search-popover input,.ds-search-popover select')) e.stopImmediatePropagation();
  },true);
  function open(mode,ui,push=true) {
    if (ui.inline && active?.classList.contains('ds-inline')) {
      if (active.classList.contains('has-results')) return active.togglePopover?.();
      return close();
    }
    if (ui.inline && history.state?.discovery) close();
    // Keep clipboard images out of navigation history.
    context={...ui};
    delete context.file;
    const {mobile,el,btn,input,historyIds,historyKey,send}=ui;
    active?.dispose?.();
    active?.remove();
    const page=active=el('section',null,'ds-page');
    page.dataset.mode=mode;
    page.items=[];
    if (push) history[history.state?.discovery?'replaceState':'pushState']({discovery:mode},'');
    document.querySelectorAll('[data-page]').forEach(b=>b.classList.toggle('ds-active',b.dataset.page===(ui.semanticMode?'semantic':mode)));
    if (!mobile) {
      state.selectedIds.clear();
      updateBatchBar();
      window.EagleViewer.modules.render?.closeInspector?.();
    }
    const header=el('header',null,'ds-row'), editor=el('div'), status=el('output'), grid=el('div',null,'ds-grid');
    const footer=el('footer',null,'ds-row');
    header.append(btn('‹ 返回',close),el('strong',titles[mode]));
    page.append(header,editor,status,grid,footer);
    let popStatus;
    if (ui.inline) {
      page.classList.add('ds-inline');
      page.hidden=true;
      const toggle=document.querySelector('.search-tool-btn[data-page=search]');
      const popover=el('div',null,'ds-search-popover');
      popover.setAttribute('role','dialog');
      popover.setAttribute('aria-label','高级搜索');
      popStatus=el('output',null,'ds-pop-status');
      const upload=el('input');
      upload.type='file';
      upload.hidden=true;
      upload.accept='image/jpeg,image/png,image/webp,image/gif';
      upload.onchange=()=>{if(upload.files.length) ui.openSearchTool('visual','',upload.files[0]);};
      const closePopBtn=btn('',()=>{
        if (page.classList.contains('has-results')) hidePopover();
        else close();
      },'ds-pop-close');
      closePopBtn.title='关闭';
      closePopBtn.setAttribute('aria-label','关闭');
      closePopBtn.innerHTML='<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M4 4l8 8M12 4l-8 8"/></svg>';
      header.replaceChildren(el('strong','高级搜索'),upload,
        btn('以图搜图',()=>upload.click()),
        btn('语义搜索',()=>ui.openSearchTool('semantic',ui.initialQuery)),
        closePopBtn);
      popover.append(header,editor,popStatus);
      document.body.append(popover);
      const resultBar=el('div',null,'ds-row ds-inline-bar');
      const adjustBtn=btn('调整条件',()=>showPopover());
      adjustBtn.dataset.inlineToggle='1';
      resultBar.append(el('strong','高级筛选'),status,adjustBtn,btn('退出筛选',close));
      page.replaceChildren(resultBar,grid,footer);
      document.getElementById('contentBody').before(page);
      function positionPopover() {
        const anchor=document.querySelector('.toolbar .search-box')||toggle;
        if (!anchor) return;
        const r=anchor.getBoundingClientRect();
        const w=Math.min(Math.max(r.width,520),window.innerWidth-20);
        const left=Math.max(10,Math.min(r.right-w,window.innerWidth-w-10));
        popover.style.top=(r.bottom+6)+'px';
        popover.style.left=left+'px';
        popover.style.width=w+'px';
      }
      function showPopover() {
        popover.hidden=false;
        positionPopover();
        toggle?.setAttribute('aria-expanded','true');
        toggle?.classList.add('ds-active');
      }
      function hidePopover() {
        popover.hidden=true;
        toggle?.setAttribute('aria-expanded','false');
        if (!page.classList.contains('has-results')) toggle?.classList.remove('ds-active');
      }
      showPopover();
      window.addEventListener('resize',positionPopover);
      page.closePopover=hidePopover;
      page.popoverHidden=()=>popover.hidden;
      page.togglePopover=()=>{if(popover.hidden) showPopover(); else hidePopover();};
      page.dispose=()=>{
        window.removeEventListener('resize',positionPopover);
        popover.remove();
        toggle?.setAttribute('aria-expanded','false');
        toggle?.classList.remove('ds-active');
      };
    } else document.getElementById(mobile?'view':'mainArea').append(page);
    const query=input('搜索名称'),color=input('选择颜色','#cc4949');
    const countPill=el('span','','ds-count-pill');
    countPill.hidden=true;
    if (!ui.inline) header.append(countPill);
    const marked=new Map();
    let offset=0, serial=0, timer, conditions=[], seed=0, op=mode;
    const report=msg=>{
      status.textContent=msg;
      if (popStatus) popStatus.textContent=page.classList.contains('has-results')?'':msg;
    };
    function showCentered(msg, retry) {
      report('');
      grid.replaceChildren();
      footer.replaceChildren();
      const box=el('div',null,'ds-empty');
      box.append(el('span',msg));
      if (retry) box.append(btn('重试',retry,'ds-empty-retry'));
      grid.append(box);
    }
    let busyAction='';
    let closeBinMenu=()=>{};
    const all=btn('全选本页',()=>{
      if (marked.size===page.items.length) marked.clear();
      else for (const {id,mtime} of page.items) marked.set(id,{id,mtime});
      syncBin();
    });
    const restore=btn('恢复',()=>recover([...marked.values()]),'bin-restore');
    async function confirmDestroy(explicitItems) {
      if (busyAction || page!==active) return;
      closeBinMenu();
      const chosen=explicitItems!==undefined ? explicitItems : [...marked.values()];
      const request={op:chosen.length?'purge':'emptyBin',items:chosen};
      const title=chosen.length?'彻底删除':'清空回收站';
      busyAction='confirm';
      query.disabled=true;
      footer.inert=true;
      syncBin();
      try {
        clearTimeout(timer);
        const plan=await send('organize',request);
        if (page!==active) return;
        const confirm=el('dialog',null,'bin-confirm');
        const cancel=btn('取消',()=>confirm.close());
        const proceed=btn(title,()=>confirm.close('delete'),'bin-danger');
        const buttons=el('footer');
        buttons.append(cancel,proceed);
        confirm.append(el('strong',title+'？'),el('p',(chosen.length?'选中的 ':'回收站内所有可访问的 ')+plan.count+' 项将永久删除，无法恢复。'),buttons);
        confirm.onkeydown=e=>e.stopPropagation();
        confirm.addEventListener('pointerdown',e=>{
          if (e.target!==confirm) return;
          const r=confirm.getBoundingClientRect();
          if (e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom) confirm.close();
        });
        document.body.append(confirm);
        const decision=new Promise(resolve=>{confirm.onclose=()=>{confirm.remove();resolve(confirm.returnValue);};});
        confirm.showModal();
        cancel.focus();
        if (await decision!=='delete' || page!==active) return;
        busyAction='delete';
        syncBin();
        await send('organize',{...request,confirmation:plan.confirmation});
        if (page!==active) return;
        offset=0;
        marked.clear();
        await load();
      } catch(e) {window.showToast ? window.showToast(e.message,'error') : report(e.message);}
      finally {busyAction='';query.disabled=false;footer.inert=false;syncBin();}
    }
    const destroy=btn('清空回收站',()=>confirmDestroy(),'bin-danger');
    function bindBinSelection() {
      let drag=null, frame=0, suppress=false;
      page.tabIndex=-1;
      const binMenu=el('div',null,'item-context-menu bin-context-menu');
      binMenu.setAttribute('role','menu');
      binMenu.hidden=true;
      document.body.append(binMenu);
      closeBinMenu=()=>{binMenu.hidden=true;binMenu.classList.remove('open');};
      const restoreSvg='<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7v6h6"/><path d="M21 17a9 9 0 0 0-9-9 9 9 0 0 0-6 2.3L3 13"/></svg>';
      const checkSvg='<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 8.5l3 3 6-6.5"/></svg>';
      const trashSvg='<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/></svg>';
      function openBinMenu(row, x, y) {
        if (busyAction) return;
        if (row && !marked.has(row.id)) {
          marked.clear();
          marked.set(row.id,{id:row.id,mtime:row.mtime});
          syncBin();
        }
        const targetList=[...marked.values()];
        const addItem=(svg, label, run, kbd='', danger=false)=>{
          const b=btn('',()=>{closeBinMenu();run();},danger?'context-danger':'');
          b.setAttribute('role','menuitem');
          b.innerHTML=svg+'<span>'+label+'</span>'+(kbd?'<kbd>'+kbd+'</kbd>':'');
          binMenu.append(b);
        };
        binMenu.replaceChildren();
        if (targetList.length) {
          addItem(restoreSvg, targetList.length>1 ? '恢复 '+targetList.length+' 项' : '恢复', ()=>recover(targetList));
        }
        if (page.items.length) {
          const allSelected=marked.size===page.items.length;
          addItem(checkSvg, allSelected?'取消全选':'全选本页', ()=>{all.click();}, 'Ctrl+A');
        }
        if (targetList.length || page.items.length) {
          binMenu.append(el('div',null,'item-context-separator'));
        }
        if (targetList.length) {
          addItem(trashSvg, targetList.length>1 ? '彻底删除 '+targetList.length+' 项' : '彻底删除', ()=>confirmDestroy(targetList), 'Del', true);
        }
        if (page.items.length && !query.value) {
          addItem(trashSvg, '清空回收站', ()=>confirmDestroy([]), '', true);
        }
        binMenu.hidden=false;
        binMenu.classList.add('open');
        binMenu.style.left=Math.max(8,Math.min(x,innerWidth-binMenu.offsetWidth-8))+'px';
        binMenu.style.top=Math.max(8,Math.min(y,innerHeight-binMenu.offsetHeight-8))+'px';
      }
      page.addEventListener('contextmenu',e=>{
        if (busyAction || e.target.closest('header,footer,input')) return;
        const pick=e.target.closest('.bin-pick');
        if (!pick && !page.items.length) return;
        e.preventDefault();
        e.stopPropagation();
        const row=pick ? page.items.find(i=>i.id===pick.dataset.id) : null;
        openBinMenu(row, e.clientX, e.clientY);
      });
      function select(rows) {
        marked.clear();
        for (const {id,mtime} of rows) marked.set(id,{id,mtime});
        syncBin();
      }
      function draw() {
        frame=0;
        if (!drag?.box) return;
        const {x,y,box,base}=drag;
        const bounds=page.getBoundingClientRect();
        const top=header.getBoundingClientRect().bottom;
        const bottom=bounds.bottom;
        const dy=y<top+24 ? -14 : y>bottom-24 ? 14 : 0;
        const before=page.scrollTop;
        if (dy) page.scrollTop+=dy;
        const start=drag.startY+drag.scroll-page.scrollTop;
        const left=Math.min(drag.startX,x), right=Math.max(drag.startX,x);
        const upper=Math.min(start,y), lower=Math.max(start,y);
        Object.assign(box.style,{
          left:Math.max(bounds.left,left)+'px',top:Math.max(top,upper)+'px',
          width:Math.max(0,Math.min(bounds.right,right)-Math.max(bounds.left,left))+'px',
          height:Math.max(0,Math.min(bottom,lower)-Math.max(top,upper))+'px'
        });
        const next=new Map(base);
        for (const card of grid.querySelectorAll('.bin-pick')) {
          const r=card.getBoundingClientRect();
          if (r.left<right && r.right>left && r.top<lower && r.bottom>upper) {
            const id=card.dataset.id;
            next.set(id,drag.rows.get(id));
          }
        }
        if (next.size!==marked.size || [...next.keys()].some(id=>!marked.has(id))) select(next.values());
        if (page.scrollTop!==before) frame=requestAnimationFrame(draw);
      }
      function stop(cancel=false) {
        if (!drag) return;
        const old=drag;
        drag=null;
        cancelAnimationFrame(frame);
        frame=0;
        old.box?.remove();
        if (page.hasPointerCapture(old.id)) page.releasePointerCapture(old.id);
        if (cancel && old.box) select(old.original.values());
        if (old.box) {
          suppress=true;
          setTimeout(()=>{suppress=false;},0);
        }
      }
      page.addEventListener('pointerdown',e=>{
        closeBinMenu();
        if (busyAction || drag || e.button!==0 || e.pointerType!=='mouse' ||
            e.target.closest('header,footer,.bin-one,input,select,a,output button') ||
            e.clientX>=page.getBoundingClientRect().left+page.clientWidth) return;
        if (!e.target.closest('.bin-pick')) page.focus({preventScroll:true});
        const original=new Map(marked);
        drag={id:e.pointerId,startX:e.clientX,startY:e.clientY,scroll:page.scrollTop,
          base:e.ctrlKey||e.metaKey||e.shiftKey?original:new Map(),original,
          rows:new Map(page.items.map(({id,mtime})=>[id,{id,mtime}]))};
      });
      page.addEventListener('pointermove',e=>{
        if (!drag || e.pointerId!==drag.id) return;
        if (!(e.buttons&1)) return stop(true);
        if (!drag.box) {
          if (Math.hypot(e.clientX-drag.startX,e.clientY-drag.startY)<5) return;
          page.focus({preventScroll:true});
          page.setPointerCapture(e.pointerId);
          drag.box=el('div',null,'ev-marquee');
          document.body.append(drag.box);
        }
        drag.x=e.clientX;
        drag.y=e.clientY;
        if (!frame) frame=requestAnimationFrame(draw);
      });
      page.addEventListener('click',e=>{
        if (suppress && e.detail>0) {e.preventDefault();e.stopPropagation();}
      },true);
      page.addEventListener('scroll',closeBinMenu);
      const controller=new AbortController();
      const options={signal:controller.signal,capture:true};
      document.addEventListener('pointerdown',e=>{if (!binMenu.hidden && !binMenu.contains(e.target)) closeBinMenu();},options);
      window.addEventListener('pointerup',e=>{
        if (!drag || e.pointerId!==drag.id) return;
        if (drag.box) {
          cancelAnimationFrame(frame);
          draw();
        } else if (page.contains(e.target) && !e.target.closest('button')) select(drag.base.values());
        stop();
      },options);
      const cancel=()=>stop(true);
      window.addEventListener('pointercancel',cancel,options);
      window.addEventListener('blur',cancel,options);
      page.cancelMarquee=cancel;
      page.dispose=()=>{stop();closeBinMenu();binMenu.remove();controller.abort();};
      page.binKey=e=>{
        if (e.isComposing || e.target.closest('input,textarea,select,[contenteditable=true]')) return false;
        if (e.key==='Escape' && (!binMenu.hidden || drag || marked.size)) {
          if (!binMenu.hidden) closeBinMenu();
          else if (drag) cancel();
          else select([]);
        } else if (e.key==='Delete') {
          if (!drag && !busyAction && !e.repeat && marked.size) confirmDestroy();
        } else if ((e.ctrlKey||e.metaKey) && e.key.toLowerCase()==='a') {
          if (!busyAction && !drag) select(page.items);
        } else return false;
        return true;
      };
    }
    function syncBin() {
      const busy=!!busyAction;
      destroy.textContent=busyAction==='delete'?'删除中…':marked.size?'彻底删除':'清空回收站';
      destroy.hidden=!marked.size && !!query.value;
      destroy.disabled=busy || !page.items.length;
      all.disabled=busy || !page.items.length;
      all.textContent=marked.size && marked.size===page.items.length?'取消全选':'全选本页';
      restore.disabled=busy || !marked.size;
      restore.textContent=busyAction==='restore'?'恢复中…':marked.size?'恢复 '+marked.size+' 项':'恢复';
      for (const card of grid.querySelectorAll('.bin-pick')) {
        card.setAttribute('aria-pressed',String(marked.has(card.dataset.id)));
        card.disabled=busy;
      }
      grid.querySelectorAll('.bin-one').forEach(b=>b.disabled=busy);
    }
    async function recover(items) {
      if (busyAction || !items.length) return;
      closeBinMenu();
      busyAction='restore';
      syncBin();
      query.disabled=true;
      footer.inert=true;
      let saved=false;
      try {
        await send('organize',{op:'restore',items});
        saved=true;
        if (page===active) {
          marked.clear();
          if (offset && items.length===page.items.length) offset=Math.max(0,offset-60);
          await load();
        }
        if (mobile) {
          await window.refreshTouchGallery();
        } else {
          await Promise.all([fetchTree(),fetchTags()]);
          render.renderSidebar();
          render.renderTagList();
          await refreshCurrentView({ silent: true });
        }
      } catch(e) {window.showToast ? window.showToast(saved?'已恢复，请刷新列表':e.message,'error') : report(saved?'已恢复，请刷新列表':e.message);}
      finally {busyAction='';query.disabled=false;footer.inert=false;syncBin();}
    }
    function binCard(row) {
      const {id,mtime}=row;
      const tile=el('article',null,'card bin-tile');
      const pick=btn('',()=>{
        if (marked.has(id)) marked.delete(id);
        else marked.set(id,{id,mtime});
        syncBin();
      },'bin-pick');
      pick.dataset.id=id;
      pick.title=row.name+'.'+row.ext;
      pick.setAttribute('aria-label','选择 '+pick.title);
      const img=el('img');
      img.loading='lazy';
      img.alt='';
      img.onerror=()=>img.replaceWith(el('b',row.ext.toUpperCase() || '文件','bin-file'));
      img.draggable=false;
      img.src='/api/bin/'+encodeURIComponent(id)+'/thumbnail?v='+mtime;
      const thumb=el('div',null,'card-thumb');
      thumb.append(img);
      const details=el('div',null,'card-details');
      const line=el('div',null,'card-details-meta bin-line');
      const date=new Date(mtime);
      const stamp=el('time',mtime ? date.toLocaleDateString('zh-CN') : '—');
      stamp.title=mtime ? date.toLocaleString('zh-CN') : '';
      const one=btn('恢复',()=>recover([{id,mtime}]),'bin-one');
      one.setAttribute('aria-label','恢复 '+pick.title);
      line.append(stamp);
      const pills=el('div',null,'card-details-pills');
      pills.append(el('b',row.ext.toUpperCase(),'card-details-ext'));
      details.append(el('div',row.name,'card-details-name'),line,pills);
      pick.append(thumb,details);
      tile.append(pick,one);
      grid.append(tile);
    }
    let clearHistoryBtn;
    function renderRows(data, navigate) {
      page.cancelMarquee?.();
      grid.replaceChildren();
      footer.replaceChildren();
      page.items=data.items;
      let last;
      data.items.forEach((row,i)=>{
        if (row.group && row.group!==last) {
          last=row.group;
          const title=el('strong','第 '+last+' 组');
          const members=data.items.filter(item=>item.group===last);
          if (mode==='visual' && !mobile && members.length>1) {
            title.append(btn('对比',()=>openCompare(members)));
          }
          grid.append(title);
        }
        if (mode==='bin') return binCard(row);
        const card=btn('',()=>{
          if (mobile) window.previewGalleryResults(data.items,i);
          else previewItem(row,'/api/items/'+encodeURIComponent(row.id)+'/file');
        },'ds-card');
        const thumb=el('div',null,'ds-card-thumb');
        const img=el('img');
        if(!mobile) card.dataset.resultId=row.id;
        img.draggable=!mobile;
        img.loading='lazy';
        img.alt=row.name||'';
        img.src='/api/items/'+encodeURIComponent(row.id)+'/thumbnail';
        thumb.append(img);
        card.append(thumb);
        card.title=row.name+'.'+row.ext;
        const caption=el('div',null,'ds-card-meta');
        caption.append(el('span',row.name || card.title));
        if(row.similarity!=null) caption.append(el('small',row.similarity+' 分'));
        else if(row.ext) caption.append(el('small',row.ext.toUpperCase()));
        card.append(caption);
        grid.append(card);
      });
      const total=data.totalItems??data.total;
      if (clearHistoryBtn) clearHistoryBtn.hidden=!total;
      if (['bin','history','random'].includes(mode)) {
        countPill.textContent=total ? total+' 项' : '';
        countPill.hidden=!total;
        report('');
      } else if (!navigate && mode!=='duplicates') {
        report(total?'共 '+total+' 项':'');
      }
      if (mode==='bin') {
        marked.clear();
        syncBin();
        if (!total) showCentered(query.value?'未找到匹配素材':'回收站为空');
      } else if (!total && !navigate && mode!=='duplicates') {
        showCentered(mode==='history'?'暂无最近使用记录':mode==='random'?'暂无可浏览素材':'暂无匹配素材');
      }
      if(navigate) offset=data.offset;
      function turn(delta) {
        offset+=delta;
        page.scrollTop=0;
        if(navigate) navigate(offset); else load();
      }
      if (offset) footer.append(btn('上一页',()=>turn(-60)));
      if (offset+data.items.length<total) footer.append(btn('下一页',()=>turn(60)));
    }
    async function load(action=op,fill=false) {
      const ticket=++serial;
      clearTimeout(timer);
      if (!grid.children.length && ['bin','history','random','color'].includes(mode)) {
        showCentered('加载中…');
      }
      try {
        let data;
        if (mode==='history') {
          const histIds=historyIds();
          if (!histIds.length) {
            data={total:0,items:[]};
          } else {
            const response=await fetch('/api/items/resolve',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(histIds)});
            if (!response.ok) throw Error('无法读取最近使用');
            const items=(await response.json()).items;
            data={total:items.length,items:items.slice(offset,offset+60)};
          }
        } else if (mode==='bin'||mode==='color') {
          data=await send('organize',{op,offset,color:color.value,query:query.value});
        } else data=await send('discover',{op:action,offset,seed,conditions,fill});
        if (ticket!==serial || page!==active) return;
        if (mode==='duplicates') {
          const running=data.status==='running';
          start.disabled=running;
          cancel.hidden=!running;
          report(({idle:'仅检查原图内容完全相同的图片，不会删除文件。',failed:'扫描失败，请重试',cancelled:'已停止扫描',
            running:data.phase+' · '+data.done+' / '+data.total,done:data.groups+' 组 · '+data.totalItems+' 张 · 跳过 '+data.skipped+' 张'})[data.status]);
          if (running) timer=setTimeout(()=>{if(page===active) load();},900);
        }
        if (fill && data.pending && page===active) {
          report('正在补算色板 · 剩余 '+data.pending+' 项 ');
          status.append(btn('停止',()=>{clearTimeout(timer);load();}));
          timer=setTimeout(()=>{if(active===page) load(op,true);},150);
          return;
        }
        renderRows(data);
        if (data.pending) {
          status.append(' · ',btn('补算缺失色板（'+data.pending+'）',()=>{offset=0;load(op,true);}));
        }
      } catch(e) {
        if (ticket!==serial || page!==active) return;
        if (['bin','history','random','color'].includes(mode)) showCentered(e.message, ()=>load(action,fill));
        else report(e.message);
      }
    }
    function reset() {
      offset=0;
      marked.clear();
      restore.disabled=true;
      restore.textContent='恢复';
      load();
    }
    function shuffle() {
      seed=crypto.getRandomValues(new Uint32Array(1))[0];
      reset();
    }
    if(mode==='visual') {
      page.dispose=window.visualSearch.mount({page,header,editor,report,renderRows,...ui});
      return;
    }
    const start=btn('开始检测',()=>{offset=0;load('start');}),cancel=btn('停止',()=>load('cancel'));
    if (mode==='duplicates') {
      op='status';
      cancel.hidden=true;
      header.append(start,cancel,btn('检测相似图',()=>open('visual',{...ui,reference:null,groupMode:true})));
    } else if (mode==='random') {
      const refreshBtn=btn('',shuffle,'ds-icon-btn ds-header-end');
      refreshBtn.title='换一批';
      refreshBtn.setAttribute('aria-label','换一批');
      refreshBtn.innerHTML='<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"/><path d="M16 16h5v5"/></svg>';
      header.append(refreshBtn);
      return shuffle();
    } else if (mode==='search'||mode==='smart') {
      window.mountRuleEditor(editor,ui,(next,rules)=>{
        if(ui.inline) {
          page.classList.add('has-results');
          page.hidden=false;
          page.closePopover?.();
          if (popStatus) popStatus.textContent='';
        }
        op=next;
        conditions=rules;
        report('查找中…');
        if(op==='random') shuffle(); else reset();
      },report).catch(e=>report(e.message));
      return;
    } else if (mode==='history') {
      clearHistoryBtn=btn('清空记录',()=>{
        localStorage.removeItem(historyKey());
        reset();
      },'ds-header-end');
      clearHistoryBtn.hidden=true;
      header.append(clearHistoryBtn);
    } else {
      header.append(query);
      query.oninput=()=>{
        if (mode==='bin') {page.cancelMarquee?.();marked.clear();page.items=[];grid.replaceChildren();syncBin();}
        serial++;clearTimeout(timer);timer=setTimeout(reset,180);
      };
      if (mode==='bin') {
        if (!mobile) grid.style.setProperty('--bin-size',getGridThumbWidth()+'px');
        query.type='search';
        query.placeholder='搜索回收站';
        header.append(all,restore,destroy);
        bindBinSelection();
        syncBin();
      }
      if (mode==='color') {
        color.type='color';
        color.onchange=reset;
        header.append(color);
        for (const value of ['#cc4949','#df8c39','#e6cc49','#549661','#477cca','#865ab9','#e59aba','#eeeeee','#888888','#222222']) {
          const swatch=btn('',()=>{color.value=value;reset();},'org-color');
          swatch.style.backgroundColor=value;
          swatch.setAttribute('aria-label',value);
          header.append(swatch);
        }
      }
    }
    load();
  }
  return {open,get items(){return active?.items;}};
})();
