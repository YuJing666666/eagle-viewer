window.tagDesk=(()=>{
  const workspace=window.libraryWorkspace;
  let group='', ui;
  const tagInfo=name=>(workspace.read().tags||[]).find(t=>t.name===name)||{};
  function matches(name,q) {
    const info=tagInfo(name);
    return (!group||(group==='-'?!info.group:info.group===group)) &&
      (!q||[name,info.alias].some(v=>v?.toLowerCase().includes(q)));
  }
  function mount(container) {
    if (!ui) return;
    const {el,btn}=ui;
    const groups=el('select');
    groups.setAttribute('aria-label','标签群组');
    groups.add(new Option('全部群组',''));
    groups.add(new Option('未分组','-'));
    for (const label of new Set((workspace.read().tags||[]).map(t=>t.group).filter(Boolean))) {
      groups.add(new Option(label,label));
    }
    groups.value=group;
    if(groups.selectedIndex<0) {group='';groups.value='';}
    groups.onchange=()=>{group=groups.value;renderTagManagerGroups();};
    container.append(groups,btn('整理标签',()=>organizeTag(),'tm-tab'));
    if(canUndo()) container.append(btn('撤销批量操作',undo,'tm-tab'));
  }
  function decorate(wrap) {
    if (!ui) return;
    wrap.querySelectorAll('[data-tm-tag]').forEach(button=>{
      const name=button.dataset.tmTag,info=tagInfo(name);
      if(info.color) button.querySelector('.tm-dot').style.background=info.color;
      button.title=[name,info.group,info.alias,'右键整理'].filter(Boolean).join(' · ');
      button.oncontextmenu=e=>{e.preventDefault();organizeTag(name);};
    });
  }
  function organizeTag(initial) {
    const {el,btn,input,open,body,foot,dialog}=ui;
    open('整理标签');
    const source=el('select'), groupInput=input('群组名称'),alias=input('别名'),color=input('标记颜色');
    color.type='color';
    for (const t of state.tagData) source.add(new Option(t.name,t.name));
    if(initial) source.value=initial;
    function change() {
      const info=tagInfo(source.value);
      groupInput.value=info.group||'';
      alias.value=info.alias||'';
      color.value=info.color||'#999999';
    }
    source.onchange=change;
    change();
    const target=input('合并到标签');
    body.append(source,el('p','本机群组与搜索别名'),groupInput,alias,color,
      btn('保存到本机',()=>{
        if (!source.value) return;
        const info={name:source.value,alias:alias.value.trim(),group:groupInput.value.trim(),color:color.value};
        workspace.put('tags',[info,...(workspace.read().tags||[]).filter(t=>t.name!==source.value)]);
        group='';
        dialog.close();
        renderTagManager();
      }),el('p','合并会更新素材的原生标签，其他标签保留。'),target);
    foot.append(btn('预览合并',()=>preview({op:'merge',source:source.value,target:target.value.trim()})));
  }
  const undoKey=()=> 'ev-undo:'+ (window.EagleViewer?.state?.activeLibrary?.id||'default');
  async function submit(data,button) {
    const {send,message}=ui;
    button.disabled=true;
    try {
      const result=await send('curate',data);
      if(result.token) localStorage.setItem(undoKey(),result.token);
      else localStorage.removeItem(undoKey());
      location.reload();
    } catch(e) {message.textContent=e.message;button.disabled=false;}
  }
  async function preview(data) {
    const {open,el,btn,body,foot,message,send,current}=ui;
    const token=open(data.op==='rate'?'批量评分':'合并标签');
    message.textContent='检查变更…';
    try {
      const result=await send('curate',data);
      if(!current(token)) return;
      const label=v=>Array.isArray(v)?v.join('、'):v+' 星';
      const list=el('div',null,'change-review');
      for(const row of result.rows) {
        const line=el('div');
        line.append(el('strong',row.name),el('span',label(row.old)+' → '+label(row.value)));
        list.append(line);
      }
      body.append(list);
      message.textContent=result.rows.length+' 项变更 · 可撤销最近一次批量操作';
      const apply=btn('确认写入',()=>submit({...data,revision:result.revision},apply),'org-primary');
      foot.append(apply);
    } catch(e) {if(current(token)) message.textContent=e.message;}
  }
  function rate(ids) {
    const {open,btn,body,el}=ui;
    open('评分 · '+ids.length+' 项');
    const bar=el('div',null,'org-chips');
    for(let star=0;star<=5;star++) {
      bar.append(btn(star?'★'.repeat(star):'清除评分',()=>preview({op:'rate',ids,star})));
    }
    body.append(bar);
  }
  function undo() {
    const {btn,open,body}=ui;
    const revision=localStorage.getItem(undoKey());
    if (!revision) return;
    open('撤销最近一次评分或合并');
    const button=btn('确认撤销',()=>submit({op:'undo',revision},button));
    body.append(button);
  }
  function init(ctx) {
    ui=ctx;
    if(ctx.mobile) return;
    if(document.querySelector('.tag-manager')) renderTagManager();
    window.addEventListener('keydown',e=>{
      if(!/^[0-5]$/.test(e.key)||e.repeat||e.ctrlKey||e.altKey||e.metaKey||e.shiftKey||
         !state.selectedIds.size||e.target.closest('input,select,textarea,[contenteditable]')||
         document.querySelector('dialog[open],.preview-overlay,.ds-page,.compare-overlay,.quick-action-overlay,.item-context-menu:not([hidden])')) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      preview({op:'rate',ids:ctx.ids(),star:Number(e.key)});
    },true);
  }
  const canUndo=()=>!!localStorage.getItem(undoKey());
  return {init,rate,matches,mount,decorate,undo,canUndo};
})();
