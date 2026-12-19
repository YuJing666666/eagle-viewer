// Browser-local preferences never add custom keys to Eagle metadata.
window.libraryWorkspace=(()=>{
  const key=()=> 'ev-workspace-v1:'+(window.EagleViewer?.state?.activeLibrary?.id||'default');
  function read() {
    try {return JSON.parse(localStorage.getItem(key()))||{};} catch {return {};}
  }
  function put(section,rows) {
    localStorage.setItem(key(),JSON.stringify({...read(),[section]:rows}));
  }
  function presets(select,readRules,fill,report,ui) {
    const {btn,el}=ui;
    const box=el('div',null,'ds-row');
    function refresh() {
      select.replaceChildren(new Option('本机筛选器',''));
      (read().presets||[]).forEach((p,i)=>select.add(new Option(p.name,String(i))));
    }
    select.onchange=()=>{
      if (select.value!=='') fill(read().presets[Number(select.value)].rules);
    };
    refresh();
    box.append(select,btn('保存筛选',()=>{
      try {
        const rules=readRules();
        const name=prompt('保存到本机，输入筛选器名称')?.trim();
        if (!name) return;
        const list=read().presets||[];
        if (list.some(p=>p.name===name)&&!confirm('覆盖同名筛选器？')) return;
        put('presets',[{name,rules},...list.filter(p=>p.name!==name)]);
        refresh();
        select.value='0';
        report('已保存到本机');
      } catch(e){report(e.message);}
    }),btn('移除筛选器',()=>{
      if (select.value===''||!confirm('移除此本机筛选器？')) return;
      put('presets',read().presets.filter((_,i)=>String(i)!==select.value));
      refresh();
    }));
    return box;
  }
  function quick({el,btn}) {
    const box=el('div',null,'quick-links');
    document.getElementById('tagManagerBtn').before(box);
    function refresh() {
      const links=read().links||[];
      box.replaceChildren();
      const top=el('div',null,'ds-row');
      top.append(el('span','快速访问'),btn('＋',()=>{
        const hash=location.hash;
        if(!hash||document.querySelector('.ds-page')) return showToast('请先打开文件夹、标签或搜索结果');
        const label=prompt('固定当前浏览位置',document.querySelector('#contentCrumbs')?.innerText.trim().split('\n').at(-1)||'')?.trim();
        if(!label) return;
        put('links',[{label,hash},...links.filter(l=>l.hash!==hash)]);
        refresh();
      }));
      box.append(top);
      links.forEach(link=>{
        const row=el('div',null,'ds-row');
        const jump=btn('☆  '+link.label,()=>{location.hash=link.hash;},'sidebar-item');
        jump.title=link.label;
        const remove=btn('×',()=>{put('links',links.filter(l=>l!==link));refresh();});
        remove.title='取消固定';
        row.append(jump,remove);
        box.append(row);
      });
    }
    refresh();
  }
  return {read,put,quick,presets};
})();
