// The editor produces the same condition groups as the native library parser.
window.mountRuleEditor = async function(host, ui, run, report) {
  const {el,btn,input,send}=ui;
  const text={name:'名称',tags:'标签',type:'格式',url:'来源',annotation:'备注',folders:'文件夹',ext:'扩展名'};
  const numeric={width:'宽度 px',height:'高度 px',star:'评分',size:'大小 B',duration:'时长 s',mtime:'修改时间 ms',btime:'创建时间 ms'};
  const equal={equal:'等于',notEqual:'不等于'};
  const stringOps={...equal,contain:'包含',notContain:'不包含',empty:'为空',notEmpty:'非空'};
  const numberOps={...equal,greater:'大于',less:'小于',greaterOrEqual:'至少',lessOrEqual:'至多'};
  function select(labels,key,label) {
    const box=el('select');
    box.setAttribute('aria-label',label);
    for (const [value,title] of Object.entries(labels)) box.add(new Option(title,value));
    box.value=key;
    return box;
  }
  const groups=el('div'), controls=el('div',null,'ds-row');
  const name=input('智能文件夹名称');
  const first={property:'name',method:'contain',value:''};
  function addGroup(data={match:'AND',boolean:'TRUE',rules:[first]}) {
    const panel=el('fieldset'), header=el('div',null,'ds-row');
    const match=select({AND:'全部条件',OR:'任一条件'},data.match,'匹配方式');
    const positive=select({TRUE:'满足',FALSE:'排除'},data.boolean,'是否排除');
    function addRule(rule=first) {
      const row=el('div',null,'ds-row ds-rule');
      const field=select({...text,...numeric},rule.property,'属性');
      const value=input('条件值',Array.isArray(rule.value)?rule.value.join('，'):rule.value);
      const folder=select(Object.fromEntries(folders.map(f=>[f.id,f.name])),rule.value,'文件夹');
      const useFolder=()=>field.value==='folders' && !(Array.isArray(rule.value) && rule.value.length>1);
      let operator;
      function update(method) {
        const number=Object.hasOwn(numeric,field.value);
        value.type=number?'number':'text';
        const next=select(number?numberOps:stringOps,method,'运算符');
        operator?.replaceWith(next);
        operator=next;
        operator.onchange=()=>{
          const empty=['empty','notEmpty'].includes(operator.value);
          folder.hidden=empty||!useFolder();
          value.hidden=empty||useFolder();
        };
        operator.onchange();
      }
      update(rule.method);
      field.onchange=()=>{value.value='';folder.selectedIndex=0;update('equal');};
      row.read=()=>{
        let v=!folder.hidden?folder.value:value.hidden?'':value.value.trim();
        if (!value.hidden && !v) throw Error('请填写所有条件');
        if (value.type==='number') v=Number(v);
        else if (['type','ext','tags','folders'].includes(field.value) && (Array.isArray(rule.value)||/[,，]/.test(v))) {
          v=v.split(/[,，]/).map(s=>s.trim()).filter(Boolean);
        }
        return {property:field.value,method:operator.value,value:v};
      };
      row.append(field,operator,value,folder,btn('−',()=>row.remove()));
      panel.append(row);
    }
    header.append(positive,match,btn('＋ 条件',()=>addRule()),btn('移除组',()=>panel.remove()));
    panel.append(header);
    data.rules.forEach(addRule);
    panel.read=()=>{
      const rules=Array.from(panel.querySelectorAll('.ds-rule'),row=>row.read());
      if (!rules.length) throw Error('每组至少需要一个条件');
      return {match:match.value,boolean:positive.value,rules};
    };
    groups.append(panel);
  }
  function read() {
    if (!groups.children.length) throw Error('请添加条件组');
    return Array.from(groups.children,g=>g.read());
  }
  const {entries,revision,folders}=await send('discover',{op:'list'});
  const picker=select({'':'新建规则'},'','编辑智能文件夹');
  for (const item of entries) {
    const option=new Option(item.name+(item.conditions?'':' · 只读'),item.id);
    option.disabled=!item.conditions;
    picker.add(option);
  }
  picker.onchange=()=>{
    const item=entries.find(i=>i.id===picker.value);
    name.value=item?.name||'';
    groups.replaceChildren();
    if (item) item.conditions.forEach(addGroup);
    else addGroup();
  };
  picker.onchange();
  const apply=async op=>{
    try {
      const conditions=read();
      if(op!=='save') return run(op,conditions);
      if (!name.value.trim()) throw Error('请填写智能文件夹名称');
      if (picker.value && !confirm('更新此智能文件夹的名称及规则？')) return;
      save.disabled=true;
      await send('discover',{op,id:picker.value,name:name.value.trim(),conditions,revision});
      location.reload();
    } catch(e) { report(e.message); save.disabled=false; }
  };
  const save=btn('保存到智能文件夹',()=>apply('save'));
  controls.append(picker,name,save);
  const actions=el('div',null,'ds-row');
  actions.append(btn('＋ 条件组（且）',()=>addGroup()),btn('应用筛选',()=>apply('search'),'primary'),btn('随机浏览结果',()=>apply('random')));
  host.append(controls,groups,actions);
};
