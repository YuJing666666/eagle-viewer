(() => {
  'use strict';
  const el = (tag, text, cls) => {
    const node = document.createElement(tag);
    if (text != null) node.textContent = text;
    if (cls) node.className = cls;
    return node;
  };
  const labels = {all:'全部', unclassified:'未分类', untagged:'无标签', unrated:'未评分',
    untouched:'未送审', pending:'待审核', approved:'已通过', rejected:'已退回'};
  const dialog = el('dialog', null, 'ev-table');
  dialog.setAttribute('aria-label','素材表格');
  dialog.innerHTML = `
    <header><strong>素材表格</strong><small id="rvTotal"></small>
      <button id="rvCSV">导出 CSV</button><button id="rvClose" aria-label="关闭">×</button></header>
    <section class="rv-tools">
      <select id="rvStatus" aria-label="审核或分类状态"></select>
      <input type="search" id="rvQuery" placeholder="搜索名称、标签、建议、备注或网址" aria-label="搜索素材">
      <select id="rvFolder" aria-label="文件夹"><option value="">所有文件夹</option></select>
      <select id="rvSort" aria-label="排序"><option value="mtime">修改时间</option><option value="name">名称</option>
        <option value="size">文件大小</option><option value="star">评分</option><option value="ext">格式</option></select>
      <button id="rvDir" aria-label="切换排序方向">降序 ↓</button>
    </section>
    <section class="rv-actions">
      <button id="rvSelected">已选 0</button><button id="rvClear">清空选择</button>
      <div id="rvReview">
        <input id="rvTags" aria-label="待审核标签" placeholder="待审标签，逗号分隔">
        <button id="rvStage">提交待审</button>
        <button id="rvAI">AI 建议</button>
        <button id="rvApprove" class="rv-primary">通过并追加</button>
        <button id="rvReject">退回</button>
      </div>
    </section>
    <section id="rvVision" hidden><select id="rvModel" aria-label="选择视觉模型"></select>
      <span>发送选中图片的缩略图，可能产生费用。建议只进入待审区。</span>
      <button id="rvRun">生成待审标签</button><button id="rvStop">停止</button></section>
    <div class="rv-grid"><table><thead><tr>
      <th><input type="checkbox" id="rvAll" aria-label="选择本页"></th>
      <th>素材</th><th>审核状态</th><th>建议标签</th><th>已有标签</th><th>文件夹</th>
      <th>评分</th><th>尺寸 / 大小</th><th>修改时间</th><th>备注 / 来源</th>
    </tr></thead><tbody></tbody></table>
    <p id="rvEmpty" hidden>没有符合条件的素材</p></div>
    <footer><output aria-live="polite"></output>
      <button id="rvPrev">上一页</button><span id="rvPage"></span><button id="rvNext">下一页</button>
    </footer>`;
  const $ = s => dialog.querySelector(s);
  const by = name => $('#rv'+name);
  const selected = new Map();
  const size = 40;
  let rows=[], writable=false, page=0, desc=true, busy=false, dirty=false, stopped=false;
  let onlySelected=false, total=0, serial=0, timer;
  const say = msg => { $('output').textContent=msg; };
  const date = x => x ? new Date(x).toLocaleDateString() : '—';
  const parse = text => [...new Set(text.split(/[,，]/).map(t=>t.trim()).filter(Boolean))];
  async function request(path, data) {
    const res=await fetch('/api/'+path,{method:'POST',headers:{'Content-Type':'application/json','X-Eagle-Studio':'1'},body:JSON.stringify(data)});
    if (!res.ok) {
      const error=await res.json().catch(()=>({}));
      throw new Error(typeof error.detail==='string'?error.detail:'请求失败，请刷新重试');
    }
    return res.json();
  }
  function update() {
    const count=selected.size, checked=rows.filter(r=>selected.has(r.id)).length;
    by('All').checked=!!rows.length && checked===rows.length;
    by('All').indeterminate=checked>0 && checked<rows.length;
    by('Selected').textContent=onlySelected?'返回列表':'已选 '+count+' / 100';
    by('Selected').disabled=!onlySelected&&!count;
    by('Clear').disabled=!count;
    by('Prev').disabled=!page;
    by('Next').disabled=(page+1)*size>=total;
    for (const name of ['Approve','Reject','Stage','AI']) by(name).disabled=!count;
    for (const tr of $('tbody').rows) {
      const on=selected.has(tr.dataset.id);
      tr.classList.toggle('picked',on);
      tr.querySelector('input').checked=on;
    }
  }
  function select(row,on) {
    if (!on) selected.delete(row.id);
    else if (selected.size<100 || selected.has(row.id)) selected.set(row.id,row);
    else say('每批最多 100 项');
  }
  function render(row) {
    const tr=el('tr');
    tr.dataset.id=row.id;
    const cell=(text,cls)=>{const c=el('td',text,cls);tr.append(c);return c;};
    const check=el('input');
    check.type='checkbox';
    check.setAttribute('aria-label','选择 '+row.name);
    check.onchange=()=>{select(row,check.checked);update();};
    cell().append(check);
    const card=el('button',null,'rv-card');
    const img=el('img');
    img.loading='lazy';
    img.src='/api/items/'+encodeURIComponent(row.id)+'/thumbnail';
    img.alt='';
    const title=el('span',row.name);
    title.append(el('small',row.ext.toUpperCase()));
    card.append(img,title);
    card.onclick=()=>inspect(row,img.src);
    cell().append(card);
    cell(row.stale?'已变化，请重审':labels[row.status],'rv-state '+row.status);
    cell(row.suggestions.join(' · ')||'—');
    cell(row.tags.join(' · ')||'—');
    cell(row.folders.join('，')||'—');
    cell('★'.repeat(row.star)||'—');
    const dimensions=cell(row.width?row.width+' × '+row.height:'—');
    dimensions.append(el('small',Math.ceil(row.size/1024).toLocaleString()+' KB'));
    cell(date(row.mtime));
    const note=cell((row.annotation||'').slice(0,100)||'—');
    if (/^https?:\/\//i.test(row.url)) {
      const a=el('a','来源 ↗');a.href=row.url;a.target='_blank';a.rel='noopener noreferrer';note.append(a);
    }
    $('tbody').append(tr);
  }
  function inspect(row,src) {
    const panel=el('dialog',null,'rv-detail');
    const img=el('img');img.src=src;img.alt=row.name;
    const close=el('button','关闭');
    close.onclick=()=>panel.close();
    panel.append(img,el('h3',row.name),el('p','已有标签 · '+(row.tags.join('，')||'无')),el('p',row.annotation));
    if (writable) {
      const input=el('input');input.placeholder='待审标签，逗号分隔';input.value=row.suggestions.join('，');
      const save=el('button','保存待审标签','rv-primary');
      save.onclick=()=>{panel.close();submit('stage',[row],parse(input.value));};
      panel.append(input,save);
    }
    panel.append(close);
    panel.onclose=()=>panel.remove();
    panel.onkeydown=e=>e.stopPropagation();
    document.body.append(panel);panel.showModal();
  }
  async function load(reset=false) {
    const ticket=++serial;
    if (reset) page=0;
    if (onlySelected&&!selected.size) onlySelected=false;
    const args={offset:page*size,limit:size,sort:by('Sort').value,desc};
    if (onlySelected) args.ids=[...selected.keys()];
    else Object.assign(args,{query:by('Query').value,status:by('Status').value,folder:by('Folder').value});
    try {
      const data=await request('materials',args);
      if (ticket!==serial) return;
      total=data.total;
      if (page && page*size>=total) {page=Math.max(0,Math.ceil(total/size)-1);return load();}
      rows=data.items;
      by('Total').textContent=total.toLocaleString()+' 项';
      by('Page').textContent=(page+1)+' / '+Math.max(1,Math.ceil(total/size));
      for (const opt of by('Status').options) opt.textContent=labels[opt.value]+' · '+data.counts[opt.value].toLocaleString();
      by('Empty').hidden=rows.length>0;
      $('tbody').replaceChildren();
      for (const row of rows) {
        if (selected.has(row.id)&&selected.get(row.id).version!==row.version) {
          selected.delete(row.id);say('已取消选择发生变化的素材，请重新核对');
        }
        render(row);
      }
      $('.rv-grid').scrollTop=0;
      update();
    } catch(e) {say(e.message);}
  }
  function setBusy(on) {
    busy=on;
    for (const s of ['header','.rv-tools','.rv-actions','.rv-grid','footer']) $(s).inert=on;
    by('Run').disabled=on;by('Stop').disabled=!on;
  }
  async function submit(action, batch=[...selected.values()],tags=parse(by('Tags').value)) {
    if (busy||!batch.length) return;
    if (action==='stage'&&!tags.length) return say('请输入待审核的标签');
    if (action!=='stage'&&batch.some(r=>r.status!=='pending')) return say('请只选择待审核的素材');
    const question=action==='stage'?'替换待审建议（不修改原标签）':action==='approve'?'将建议追加到 Eagle 原生标签':'退回建议（不删除原图）';
    if (!confirm(question+'，共 '+batch.length+' 项，确认继续？')) return;
    setBusy(true);
    say('处理中…');
    try {
      const items=batch.map(({id,version})=>({id,version,...(action==='stage'?{tags}:{})}));
      const {results}=await request('studio/review',{action,items});
      const failures=results.filter(r=>r.error);
      for (const r of results) if(!r.error)selected.delete(r.id);
      if (action==='approve'&&results.length>failures.length) dirty=true;
      if (action==='stage') by('Tags').value='';
      say('完成 '+(results.length-failures.length)+' 项'+(failures.length?'，失败 '+failures.length+' 项 · '+failures[0].error:''));
      await load();
    } catch(e) {say(e.message);}
    finally {setBusy(false);}
  }
  by('AI').onclick=async ()=>{
    by('Vision').hidden=!by('Vision').hidden;
    if (by('Vision').hidden||by('Model').options.length) return;
    try {
      const {models}=await request('studio/vision_models',{});
      by('Model').replaceChildren(new Option('选择视觉模型',''),...models.map(m=>new Option(m,m)));
    } catch(e){say(e.message);}
  };
  by('Run').onclick=async ()=>{
    const model=by('Model').value,batch=[...selected.values()];
    if(!model||!batch.length)return say('请选择图片和视觉模型');
    if(!confirm('发送 '+batch.length+' 张预览图生成标签，并替换对应待审建议？'))return;
    stopped=false;setBusy(true);
    let ok=0,failed=0,last='';
    try {
      for (const {id,version} of batch) {
        if(stopped) break;
        say('正在处理 '+(ok+failed+1)+' / '+batch.length);
        try {
          const {suggestions}=await request('studio/autotag',{id,model,apply:false});
          const {results}=await request('studio/review',{action:'stage',items:[{id,version,tags:suggestions}]});
          if(results[0].error) throw new Error(results[0].error);
          selected.delete(id);ok++;
        } catch(e){failed++;last=e.message;}
      }
      say((stopped?'已停止 · ':'')+'待审 '+ok+' 项，失败 '+failed+' 项 '+last);
      await load();
    } finally {setBusy(false);}
  };
  by('Stop').onclick=()=>{stopped=true;say('当前素材完成后停止');};
  by('CSV').onclick=()=>{
    const out=selected.size?[...selected.values()]:rows;
    if(!out.length)return say('当前没有可导出的记录');
    const quote=value=>{
      let s=String(value??'');
      if (/^[\s]*[=+@-]/.test(s)) s="'"+s;
      return '"'+s.replaceAll('"','""')+'"';
    };
    const records=[['ID','名称','格式','标签','建议','状态','文件夹','评分','备注','来源','修改时间'],
      ...out.map(v=>[v.id,v.name,v.ext,v.tags.join('，'),v.suggestions.join('，'),labels[v.status],v.folders.join('，'),v.star,v.annotation,v.url,date(v.mtime)])];
    const a=el('a');
    a.href=URL.createObjectURL(new Blob(['\uFEFF'+records.map(r=>r.map(quote).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'}));
    a.download='Eagle-'+out.length+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);
    say('已导出'+(selected.size?'所选':'本页')+' '+out.length+' 项');
  };
  by('CSV').title='导出跨页选择，未选择时导出本页';
  by('All').onchange=()=>{for(const row of rows) select(row,by('All').checked);update();};
  by('Selected').onclick=()=>{onlySelected=!onlySelected;load(true);};
  by('Clear').onclick=()=>{selected.clear();onlySelected=false;load(true);};
  by('Stage').onclick=()=>submit('stage');
  by('Approve').onclick=()=>submit('approve');
  by('Reject').onclick=()=>submit('reject');
  by('Prev').onclick=()=>{page--;load();};
  by('Next').onclick=()=>{page++;load();};
  by('Dir').onclick=()=>{desc=!desc;by('Dir').textContent=desc?'降序 ↓':'升序 ↑';load(true);};
  const filter=()=>{onlySelected=false;load(true);};
  by('Query').oninput=()=>{clearTimeout(timer);timer=setTimeout(filter,300);};
  for(const id of ['Folder','Sort','Status'])by(id).onchange=filter;
  by('Close').onclick=()=>dialog.close();
  dialog.onkeydown=e=>e.stopPropagation();
  dialog.oncancel=e=>{if(busy)e.preventDefault();};
  dialog.onclose=()=>{clearTimeout(timer);serial++;if(dirty)location.reload();};
  async function open(status) {
    if(dialog.open)return;
    by('Status').value=status;by('Query').value='';by('Folder').value='';
    by('Vision').hidden=true;by('Model').value='';by('Tags').value='';
    selected.clear();onlySelected=false;
    rows=[];page=0;total=0;
    $('tbody').replaceChildren();
    by('Empty').hidden=true;by('Total').textContent='加载中…';by('Page').textContent='';
    update();say('');
    dialog.showModal();
    if (status==='all') {
      const ids=Array.from(window.EagleViewer?.state?.selectedIds||[]).slice(0,100);
      if(ids.length) {
        try {
          const data=await request('materials',{ids,limit:100});
          data.items.forEach(row=>select(row,true));
          say('已带入画廊选中项，最多 100 项');
        } catch(e){say(e.message);}
      }
    }
    await load(true);
    try {
      const tree=await fetch('/api/tree').then(r=>r.json());
      by('Folder').replaceChildren(new Option('所有文件夹',''));
      function add(nodes,prefix) {
        for(const node of nodes||[]) {
          by('Folder').add(new Option(prefix+node.name,node.id));
          add(node.children,prefix+node.name+' / ');
        }
      }
      add(tree.folders,'');
    } catch(e){say('文件夹列表暂不可用');}
  }
  fetch('/api/info').then(r=>r.json()).then(info=>{
    if(!info.features?.includes('materials'))return;
    writable=info.features.includes('studio');
    by('Review').hidden=!writable;
    for(const [id,name] of Object.entries(labels)) {
      if(writable||['all','unclassified','untagged','unrated'].includes(id))by('Status').add(new Option(name,id));
    }
    document.body.append(dialog);
    setBusy(false);
    const button=el('button', '表格', 'ev-table-open');
    button.title='素材表格与批量审核';
    button.onclick=()=>open('all');
    document.querySelector('.toolbar-center, #tabs')?.append(button);
    const before=document.getElementById('tagManagerBtn');
    for(const [id,name] of Object.entries({all:'素材表格',unclassified:'未分类',untagged:'无标签',pending:'待审核'})) {
      if(!before||(!writable&&id==='pending'))continue;
      const b=el('button',null,'sidebar-item rv-entry');
      const icon=el('span',({all:'▦',unclassified:'▱',untagged:'◇',pending:'◷'})[id],'sidebar-item-icon');
      b.append(icon,el('span',name,'sidebar-item-name'));
      b.onclick=()=>open(id);before.before(b);
    }
  }).catch(()=>{});
})();
