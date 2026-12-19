// Query images live only in this view. The optional AI call is never repeated by polling.
window.visualSearch=(()=>{
  function camera(open) {
    mountSearchTools({ onVisual: open });
  }

  function mountSearchTools({ onSemantic, onVisual, onFilter }) {
    const box = document.querySelector('.search-box');
    if (!box) return;
    let wrap = box.querySelector('.search-box-tools');
    if (!wrap) {
      wrap = document.createElement('div');
      wrap.className = 'search-box-tools';
      box.append(wrap);
    }
    wrap.replaceChildren();
    const specs = [
      onSemantic && {
        page: 'semantic',
        title: '语义搜索',
        cls: 'search-tool-btn',
        svg: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z"/><path d="M19 3v3M20.5 4.5h-3"/></svg>',
        run: () => onSemantic((document.getElementById('searchInput')?.value || '').trim()),
      },
      onVisual && {
        page: 'visual',
        title: '以图搜图',
        cls: 'search-tool-btn visual-camera',
        svg: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linejoin="round"><path d="M3 7h4l2-3h6l2 3h4v13H3z"/><circle cx="12" cy="13" r="3.8"/></svg>',
        run: () => onVisual(),
      },
      onFilter && {
        page: 'search',
        title: '高级搜索',
        cls: 'search-tool-btn',
        svg: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><line x1="4" y1="6" x2="20" y2="6"/><line x1="7" y1="12" x2="17" y2="12"/><line x1="10" y1="18" x2="14" y2="18"/></svg>',
        run: () => onFilter(),
      },
    ].filter(Boolean);
    for (const s of specs) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = s.cls;
      b.dataset.page = s.page;
      b.title = s.title;
      b.setAttribute('aria-label', s.title);
      b.innerHTML = s.svg;
      b.onclick = e => {
        e.stopPropagation();
        s.run();
      };
      wrap.append(b);
    }
  }

  function mount({page,header,editor,report,renderRows,el,btn,send,reference,groupMode,semanticMode,initialQuery,compact,file:initialFile}) {
    let source=reference?{id:reference}:null;
    let mode=semanticMode?'semantic':groupMode?'groups':'search';
    let timer,revision=0,poll=0,readId=0,ready=0,tags=[],running=false,disposed=false;
    const api=data=>send('visual',data);
    const controls=el('div',null,'ds-row');
    const progress=el('progress'), note=el('span');
    const index=btn('更新索引',()=>sync(running?'cancel':'start'));
    controls.append(progress,note,index);
    const file=el('input');
    file.type='file';
    file.hidden=true;
    file.accept='image/jpeg,image/png,image/gif,image/webp';
    const drop=btn('',()=>file.click(),'visual-drop');
    const thumb=el('img'),hint=el('span','选择、拖入或粘贴参考图 · 不加入素材库');
    thumb.alt='参考图';
    thumb.hidden=true;
    drop.append(thumb,hint);
    const panel=el('div',null,'ds-row');
    const model=el('select'),ai=btn('读取 Magpie 模型',getModels);
    model.hidden=true;
    model.setAttribute('aria-label','Magpie 视觉模型');
    const analyze=btn('分析参考图',assist);
    analyze.hidden=true;
    const words=el('div',null,'ds-row');
    const info=el('small','默认在本地匹配。点击分析后，仅向所选模型发送去除元数据的参考图缩略图，在语义搜索中补充描述，在参考图检索中匹配名称和标签。');
    const smart=el('div');
    smart.append(el('strong','AI 辅助'),ai,model,analyze,words,info);
    panel.append(file,drop,smart);
    const settings=el('div',null,'ds-row');
    const threshold=el('select');
    threshold.setAttribute('aria-label','相似度阈值');
    for(const [title,value] of [['严格 · 96 分',96],['标准 · 90 分',90],['宽松 · 82 分',82]]) threshold.add(new Option(title,value));
    threshold.value='90';
    threshold.onchange=()=>search();
    settings.append(threshold,el('small','按代表图分组，仅供人工对比。分数表示视觉接近程度，不是重复概率。'));
    const find=btn('参考图检索',()=>switchMode('search'));
    const group=btn('相似图检测',()=>switchMode('groups'));
    const semantic=btn('语义搜索',()=>switchMode('semantic'));
    const text=el('input');
    text.type='search';
    text.placeholder='描述想找的图片，例如：夕阳下的群山';
    text.maxLength=160;
    text.setAttribute('aria-label','图片描述');
    const form=el('form',null,'ds-row semantic-form');
    const submit=btn('搜索',()=>{},'primary');
    submit.type='submit';
    form.onsubmit=e=>{e.preventDefault();search();};
    const clear=btn('移除参考图',()=>{
      source=null;
      tags=[];
      words.replaceChildren();
      thumb.hidden=true;
      thumb.removeAttribute('src');
      hint.textContent='添加参考图（可选）';
      clear.hidden=true;
      search();
    });
    const meter=el('span');
    let updateTimer,building=false;
    const build=btn('更新向量',()=>semanticStatus(building?'stop':'start'));
    form.append(text,submit,clear,meter,build);
    header.append(find,semantic,group);
    editor.append(controls,form,panel,settings);
    async function semanticStatus(op='status') {
      clearTimeout(updateTimer);
      try {
        const state=await send('semantic',{op});
        if(disposed||mode!=='semantic') return;
        building=state.status==='running';
        meter.textContent=({idle:'尚未建立',running:'正在编码',paused:'已暂停',failed:'索引失败',done:'已就绪'})[state.status]+
          ' · '+state.ready+' / '+state.total+' · 跳过 '+state.skipped;
        build.textContent=building?'暂停':'更新向量';
        if(building) updateTimer=setTimeout(()=>semanticStatus(),3500);
      } catch(e) {meter.textContent=e.message;}
    }

    function switchMode(next) {
      mode=next;
      find.classList.toggle('primary',mode==='search');
      group.classList.toggle('primary',mode==='groups');
      semantic.classList.toggle('primary',mode==='semantic');
      panel.hidden=mode==='groups';
      settings.hidden=!panel.hidden;
      form.hidden=mode!=='semantic';
      controls.hidden=!form.hidden;
      clear.hidden=!source;
      clearTimeout(updateTimer);
      if(!form.hidden) {
        semanticStatus();
        text.focus();
      }
      search();
    }
    function changeSource(next,src) {
      source=next;
      tags=[];
      words.replaceChildren();
      thumb.hidden=false;
      thumb.src=src;
      hint.textContent='更换参考图';
      switchMode(mode==='semantic'?'semantic':'search');
    }
    function choose(blob) {
      if (!blob) return;
      if(!file.accept.split(',').includes(blob.type)||blob.size>16*1024**2) return report('请选择不超过 16 MiB 的 JPG、PNG、GIF 或 WebP 图片');
      const reader=new FileReader(),ticket=++readId;
      reader.onload=()=>{
        if(!disposed && ticket===readId) changeSource({image:reader.result.split(',')[1]},reader.result);
      };
      reader.onerror=()=>report('参考图读取失败');
      reader.readAsDataURL(blob);
    }
    file.onchange=()=>{choose(file.files[0]);file.value='';};
    const paste=e=>{
      if(e.target.closest('input,textarea,[contenteditable]')||!e.clipboardData?.files.length) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      choose(e.clipboardData.files[0]);
    };
    document.addEventListener('paste',paste,true);
    page.ondragover=e=>{e.preventDefault();drop.classList.add('primary');};
    page.ondragleave=()=>drop.classList.remove('primary');
    page.ondrop=e=>{
      e.preventDefault();
      e.stopPropagation();
      drop.classList.remove('primary');
      choose(e.dataTransfer.files[0]);
    };

    async function getModels() {
      ai.disabled=true;
      try {
        const result=await send('vision_models',{});
        model.replaceChildren(new Option('选择支持图片输入的模型',''),...result.models.map(m=>new Option(m,m)));
        model.hidden=analyze.hidden=false;
        ai.hidden=true;
      } catch(e) {report(e.message);}
      finally {ai.disabled=false;}
    }
    async function assist() {
      if(!source||!model.value) return report('请先选择参考图和视觉模型');
      const ref=source;
      const selected=model.value;
      analyze.disabled=true;
      analyze.textContent='分析中…';
      try {
        const result=await api({op:'assist',...ref,model:selected});
        if(disposed||ref!==source||model.value!==selected) return;
        tags=result.tags;
        words.replaceChildren(...tags.map(t=>el('span',t)));
        words.append(btn('恢复本地排序',()=>{tags=[];words.replaceChildren();search();}));
        if(mode!=='groups') search();
      } catch(e) {if(ref===source) report(e.message);}
      finally {analyze.disabled=false;analyze.textContent='分析参考图';}
    }

    async function search(offset=0) {
      const ticket=++revision;
      if(!offset) renderRows({items:[],totalItems:0,offset},search);
      if(mode==='semantic') {
        const query=[text.value.trim(),...tags].filter(Boolean).join(' ');
        if(!query&&!source) return report('直接输入中文描述，或搭配一张参考图。按语义接近程度排序。');
        report('正在本地检索…');
        try {
          const result=await send('semantic',{op:'query',text:query,...source,offset});
          if(disposed||ticket!==revision) return;
          renderRows(result,search);
          report(result.totalItems?'语义匹配 · 前 '+result.totalItems+' 张 · 余弦相似度 × 100':'暂无可用结果，请检查索引进度');
        } catch(e) {if(ticket===revision) report(e.message);}
        return;
      }
      if(mode==='search'&&!source) return report('也可以右键库内图片，选择「以图搜图」');
      if(!ready) return report(running?'正在建立本地视觉索引…':'暂无可检索图片，请更新索引');
      report(mode==='groups'?'正在比对相似图片…':'正在检索…');
      try {
        const data=await api(mode==='groups'?{op:mode,threshold:Number(threshold.value),offset}:{op:mode,...source,tags,offset});
        if(disposed||ticket!==revision) return;
        renderRows({...data,offset},search);
        const prefix=mode==='groups'?data.groupCount+' 组 · ':tags.length?'AI 辅助 · ':'本地匹配 · ';
        report(prefix+data.totalItems+' 张'+(data.totalItems===240&&mode==='search'?'（前 240 张）':'')+(running?' · 索引完成后自动刷新':''));
      } catch(e) {if(ticket===revision) report(e.message);}
    }
    async function sync(op='status') {
      clearTimeout(timer);
      const ticket=++poll;
      try {
        const data=await api({op});
        if(disposed||ticket!==poll) return;
        const first=!ready,wasRunning=running;
        running=data.status==='running';
        ready=data.ready;
        progress.max=data.total||1;
        progress.value=data.done;
        note.textContent=(running?'建立索引 ':data.status==='cancelled'?'已停止 · ':'本地索引 ')+ready+' / '+data.total+' · 跳过 '+data.skipped;
        index.textContent=running?'停止':data.status==='cancelled'?'继续建立':'更新索引';
        if(data.status==='failed') return report('索引失败，请检查图库及日志目录');
        if(op==='status'&&!running&&data.status!=='cancelled'&&!wasRunning&&
          (data.status==='idle'||ready+data.skipped<data.total)) return sync('start');
        if(mode!=='semantic'&&((first&&ready)||(wasRunning&&!running)||(!ready&&!running))) search();
        if(running) timer=setTimeout(()=>sync(),1600);
      } catch(e) {if(ticket===poll) report(e.message);}
    }
    let dock, dockCleanup;
    function undock() {
      if(!dock) return;
      dockCleanup?.();
      dockCleanup=null;
      panel.append(file,drop);
      header.hidden=false;
      page.classList.remove('ds-docked');
      dock.remove();
      dock=null;
    }
    if(compact) {
      page.classList.add('ds-quick-image');
      const expand=btn('搜索设置',()=>{
        undock();
        page.classList.remove('ds-quick-image');
        header.append(find,semantic,group);
        panel.append(smart);
        form.append(meter,build);
        editor.prepend(controls);
        expand.remove();
      });
      for(const part of [find,semantic,group,controls,smart,meter,build]) part.remove();
      header.append(expand);
      const box=document.querySelector('.toolbar .search-box');
      if(!semanticMode && box?.getClientRects().length) {
        dock=el('div',null,'reference-chip');
        dock.dataset.page='reference';
        drop.title='更换参考图';
        drop.setAttribute('aria-label','更换参考图');
        const options=btn('',()=>expand.click());
        options.title='搜索设置';
        options.setAttribute('aria-label',options.title);
        options.innerHTML='<svg width="13" height="13" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M3 5h12M3 13h12M6 3v4M12 11v4"/></svg>';
        const remove=btn('',()=>header.firstElementChild.click());
        remove.title='退出以图搜图';
        remove.setAttribute('aria-label',remove.title);
        remove.innerHTML='<svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="M4 4l8 8M12 4l-8 8"/></svg>';
        dock.append(file,drop,options,remove);
        box.prepend(dock);
        page.classList.add('ds-docked');
        header.hidden=true;
        const searchInput=document.getElementById('searchInput');
        const prevPlaceholder=searchInput?.placeholder ?? '';
        if (searchInput) {
          if (searchInput.value) {
            searchInput.value='';
            const clearBtn=document.getElementById('searchClearBtn');
            if (clearBtn) clearBtn.hidden=true;
          }
          searchInput.placeholder='输入文字或粘贴新图';
        }
        document.getElementById('searchSuggest')?.classList.remove('open');
        const onDragOver=e=>{
          if (!e.dataTransfer?.types?.includes('Files')) return;
          e.preventDefault();
          e.stopPropagation();
          dock.classList.add('is-dragover');
        };
        const onDragLeave=e=>{
          if (!box.contains(e.relatedTarget)) dock.classList.remove('is-dragover');
        };
        const onDrop=e=>{
          if (!e.dataTransfer?.files?.length) return;
          e.preventDefault();
          e.stopPropagation();
          dock.classList.remove('is-dragover');
          choose(e.dataTransfer.files[0]);
        };
        const onKeyDown=e=>{
          if (e.key==='Backspace' && !searchInput.value && !e.isComposing) {
            e.preventDefault();
            header.firstElementChild.click();
          }
        };
        box.addEventListener('dragover',onDragOver);
        box.addEventListener('dragleave',onDragLeave);
        box.addEventListener('drop',onDrop);
        searchInput?.addEventListener('keydown',onKeyDown);
        dockCleanup=()=>{
          box.removeEventListener('dragover',onDragOver);
          box.removeEventListener('dragleave',onDragLeave);
          box.removeEventListener('drop',onDrop);
          searchInput?.removeEventListener('keydown',onKeyDown);
          if (searchInput) searchInput.placeholder=prevPlaceholder;
        };
      }
    }
    if(initialQuery && semanticMode) text.value=initialQuery;
    if(reference) changeSource(source,'/api/items/'+encodeURIComponent(reference)+'/thumbnail');
    else switchMode(mode);
    if(initialFile) choose(initialFile);
    sync();
    return ()=>{undock();disposed=true;clearTimeout(timer);clearTimeout(updateTimer);document.removeEventListener('paste',paste,true);};
  }
  return {camera,mountSearchTools,mount};
})();
