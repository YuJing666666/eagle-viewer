window.studioToolMenu = {
  _meta(label) {
    const map = {
      '录入与整理': {
        desc: '上传图片、编辑标签与文件夹',
        icon: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14M5 12h14"/></svg>'
      },
      '导入中转包': {
        desc: '导入跨库导出的素材中转包',
        icon: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12m0 0-4-4m4 4 4-4M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/></svg>'
      },
      '素材表格与审核': {
        desc: '表格批量查看、筛选与标签审核',
        icon: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 10h18M9 4v16"/></svg>'
      },
      '素材表格': {
        desc: '表格视图批量查看与导出 CSV',
        icon: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 10h18M9 4v16"/></svg>'
      },
      '重复图片': {
        desc: '扫描并清理完全重复的图片',
        icon: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/></svg>'
      },
      '智能文件夹规则': {
        desc: '管理自动分类与多条件规则',
        icon: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>'
      }
    };
    return map[label] || {
      desc: '',
      icon: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/></svg>'
    };
  },
  add(button, opts) {
    const group = opts && opts.group === 'maintain' ? 'maintain' : 'manage';
    const tools = group === 'maintain'
      ? document.querySelector('#studioMaintainTools .ev-tools-grid')
      : document.querySelector('.ev-tools');
    if (!tools) return;
    const label = (button.textContent || '').trim();
    const meta = this._meta(label);
    const desc = (opts && opts.desc) || meta.desc || '';
    if (tools.closest('#prefsModal') && !button.classList.contains('ev-tool-tile')) {
      button.className = 'ev-tool-tile';
      button.innerHTML =
        '<span class="ev-tool-icon" aria-hidden="true">' + meta.icon + '</span>' +
        '<span class="ev-tool-copy"><strong>' + label + '</strong>' + (desc ? '<small>' + desc + '</small>' : '') + '</span>';
    }
    tools.append(button);
    const card = tools.closest('#studioTools, #studioMaintainTools');
    if (card) card.hidden = false;
    button.addEventListener('click', () => {
      document.getElementById('prefsCloseBtn')?.click();
      tools.closest('dialog')?.close();
    }, true);
  }
};
(() => {
  'use strict';
  const host = document.querySelector('.toolbar-right, #tabs');
  if (!host) return;
  const open = document.createElement('button');
  open.type = 'button';
  open.className = 'ev-add';
  open.textContent = '录入与整理';
  open.title = '添加素材或编辑所选图片';
  const dlg = document.createElement('dialog');
  dlg.className = 'ev-studio';
  dlg.innerHTML = `
    <form>
      <header><div><small>EAGLE STUDIO 2.8 / 素材管理</small><h2>录入与整理</h2></div>
        <button type="button" aria-label="关闭" class="close">×</button></header>
      <section class="modes"><button type="button" data-mode="add">添加图片</button>
        <button type="button" data-mode="edit">编辑素材</button><button type="button" data-mode="folder">文件夹</button></section>
      <label class="choose">选择、拖入或粘贴图片<input type="file" multiple accept="image/png,image/jpeg,image/webp,image/gif">
        <small>支持批量添加 · 每张最大 16 MiB</small></label>
      <label class="pick">选择素材<input type="search" placeholder="按名称、标签或备注搜索"><select id="evItem"></select></label>
      <label class="rename">操作对象<select id="evTarget"></select></label>
      <label class="naming">名称<input id="evName" maxlength="120" placeholder="留空使用图片文件名"></label>
      <label class="source">来源网址<input type="url" placeholder="未选择本地图片时，填写 HTTPS 图片直链"></label>
      <label class="destination">文件夹<select multiple size="3" id="evFolder"></select><small>可多选，留空表示未分类</small></label>
      <label class="tagging">标签<input id="evTags" placeholder="用逗号分隔，如 秋冬，针织"></label>
      <section class="ev-vision">
        <strong>AI 打标 · Magpie</strong>
        <button type="button" id="evModels">获取模型列表</button>
        <select id="evModel" aria-label="选择支持图片输入的模型"><option value="">未选择模型</option></select>
        <small>请选支持图片输入的模型。将发送去除元数据的缩略图，可能消耗模型额度。</small>
        <label class="auto"><input type="checkbox" id="evAuto">本次录入时自动打标</label>
        <button type="button" id="evSuggest">生成标签建议</button>
      </section>
      <label class="rating">评分<select id="evStar"><option value="0">未评分</option></select></label>
      <label class="notes">备注<textarea rows="2" maxlength="12000"></textarea></label>
      <output aria-live="polite"></output>
      <footer><button type="button" class="done">完成并刷新</button><button class="save">保存</button></footer>
    </form>`;
  const $ = s => dlg.querySelector(s);
  let mode, files = [], dirty = false, busy = false, sequence = 0;
  const msg = text => { $('output').textContent = text; };
  async function send(action, data) {
    const r = await fetch('/api/studio/' + action, {method:'POST', headers:{'Content-Type':'application/json','X-Eagle-Studio':'1'},body:JSON.stringify(data)});
    if (!r.ok) throw new Error((await r.json().catch(()=>({}))).detail || '操作失败，请检查登录状态');
    return r.json();
  }
  function options(select, list) {
    select.replaceChildren(...list.map(i => new Option(i.name, i.id)));
  }
  function choose(list) {
    files = Array.from(list);
    $('.choose small').textContent = files.length ? files.length + ' 张 · ' + files[0].name : '支持批量添加 · 每张最大 16 MiB';
  }
  async function fill() {
    const id = $('#evItem').value;
    $('.save').disabled = !id;
    if (!id) return;
    const v = await send('get',{id});
    if (mode !== 'edit' || $('#evItem').value !== id) return;
    $('#evTags').value = v.tags.join('，');
    $('#evStar').value = v.star;
    $('textarea').value = v.annotation;
    $('[type=url]').value = v.url;
    for (const o of $('#evFolder').options) o.selected = v.folders.includes(o.value);
  }
  async function list() {
    const ticket = ++sequence;
    const data = await send('search',{query:$('[type=search]').value});
    if (ticket !== sequence) return;
    const selected = window.EagleViewer?.state?.selectedIds;
    const id = selected?.size === 1 && !$('[type=search]').value ? Array.from(selected)[0] : '';
    if (id && !data.items.some(i=>i.id===id)) data.items.unshift(await send('get',{id}));
    options($('#evItem'),data.items);
    if (id) $('#evItem').value=id;
    options($('#evFolder'),data.folders);
    options($('#evTarget'),[{id:'',name:'新建顶层文件夹'},...data.folders.map(f=>({id:f.id,name:'重命名 · '+f.name}))]);
    if (mode==='edit') await fill();
  }
  async function switchMode(next) {
    if (busy) return;
    mode=next;
    $('form').reset();
    choose([]);
    msg('');
    dlg.dataset.mode=mode;
    dlg.querySelectorAll('[data-mode]').forEach(b=>b.setAttribute('aria-pressed',b.dataset.mode===mode));
    $('.save').disabled=true;
    try { await list(); $('.save').disabled=mode==='edit'&&!$('#evItem').value; } catch(e) { msg(e.message); }
  }
  function encode(file) {
    if (file.size>16777216) throw new Error('图片超过 16 MiB');
    return new Promise((resolve,reject)=>{
      const r=new FileReader();
      r.onload=()=>resolve(r.result.split(',')[1]);
      r.onerror=()=>reject(new Error('读取失败'));
      r.readAsDataURL(file);
    });
  }
  $('#evModels').onclick=async ()=>{
    if (busy) return;
    const button=$('#evModels');
    button.disabled=true;
    try {
      const {models}=await send('vision_models',{});
      $('#evModel').replaceChildren(new Option('选择支持图片输入的模型',''), ...models.map(m=>new Option(m,m)));
      msg('已读取 '+models.length+' 个候选模型，未发送图片');
    } catch (err) { msg(err.message); }
    finally { button.disabled=false; }
  };
  $('#evSuggest').onclick=async ()=>{
    if (busy) return;
    const model=$('#evModel').value, id=$('#evItem').value;
    if (!id || !model) return msg('请选择素材和模型');
    busy=true;
    msg('正在分析缩略图…');
    try {
      const result=await send('autotag',{id,model,apply:false});
      if ($('#evItem').value!==id) return msg('已切换素材，忽略上一次建议');
      const tags=$('#evTags').value.split(/[,，]/).map(t=>t.trim()).filter(Boolean);
      $('#evTags').value=[...new Set([...tags,...result.suggestions])].join('，');
      msg('建议已填入标签栏，检查后点保存');
    } catch (err) { msg(err.message); }
    finally { busy=false; }
  };
  $('form').onsubmit=async e=>{
    e.preventDefault();
    if (busy) return;
    busy=true;
    $('.save').disabled=true;
    const name=$('#evName').value.trim();
    const fields={tags:$('#evTags').value.split(/[,，]/).map(t=>t.trim()).filter(Boolean),
      folders:Array.from($('#evFolder').selectedOptions,o=>o.value),star:Number($('#evStar').value),
      annotation:$('textarea').value,url:$('[type=url]').value.trim()};
    let added=0, duplicates=0;
    try {
      if (mode==='folder') {
        await send('folder',{name,id:$('#evTarget').value});
        dirty=true;
        await list();
        msg('文件夹已保存');
      } else if (mode==='edit') {
        await send('edit',{...fields,id:$('#evItem').value});
        dirty=true;
        msg('素材已更新');
      } else {
        if (!files.length&&!fields.url) throw new Error('请选择图片或填写图片直链');
        if ($('#evAuto').checked) {
          if (!$('#evModel').value) throw new Error('请先获取模型列表并选择视觉模型');
          fields.model=$('#evModel').value;
        }
        for (const f of files.length ? files : [null]) {
          msg('正在录入 · '+(added+duplicates+1)+' / '+(files.length||1));
          const result=await send('add',{...fields,name:name||f?.name.replace(/\.[^.]+$/,'')||'Image',image:f?await encode(f):''});
          if (result.duplicate) duplicates++; else { added++; dirty=true; }
        }
        msg('已添加 '+added+' 张，跳过重复 '+duplicates+' 张');
        $('#evAuto').checked=false;
        choose([]);
        $('[type=file]').value='';
      }
    } catch(err) { msg((added?'已保存 '+added+' 张。':'')+err.message); }
    finally { busy=false; $('.save').disabled=false; }
  };
  for (let i=1;i<=5;i++) $('#evStar').add(new Option('★'.repeat(i),i));
  for (const b of dlg.querySelectorAll('[data-mode]')) b.onclick=()=>switchMode(b.dataset.mode);
  $('[type=file]').onchange=e=>choose(e.target.files);
  $('#evItem').onchange=()=>fill().catch(e=>msg(e.message));
  $('[type=search]').oninput=()=>list().catch(e=>msg(e.message));
  dlg.ondragover=e=>e.preventDefault();
  dlg.ondrop=e=>{e.preventDefault();if(mode==='add') choose(e.dataTransfer.files);};
  dlg.onpaste=e=>{if(mode==='add'&&e.clipboardData.files.length){e.preventDefault();choose(e.clipboardData.files);}};
  dlg.onkeydown=e=>e.stopPropagation();
  dlg.oncancel=e=>{if(busy)e.preventDefault();};
  $('.close').onclick=$('.done').onclick=()=>{if(!busy)dlg.close();};
  dlg.onclose=()=>{if(dirty) location.reload();};
  open.onclick=()=>{dlg.showModal();switchMode(window.EagleViewer?.state?.selectedIds?.size===1?'edit':'add');};
  fetch('/api/info').then(r=>r.json()).then(info=>{
    if (!info.features?.includes('studio')) return;
    window.studioToolMenu.add(open);
    document.body.append(dlg);
    window.enableTransfers?.(send);
    if (window.eagleCapture?.startsWith('https://') && window.eagleCapture.length<=2048) {
      dlg.showModal();
      switchMode('add');
      $('[type=url]').value=window.eagleCapture;
      msg('确认图片地址后保存');
    }
    window.desktopStudio?.({send,encode});
    window.galleryTools.enable(send);
  }).catch(()=>{});
})();
