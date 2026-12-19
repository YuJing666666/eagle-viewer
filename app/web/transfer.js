// An offline handoff keeps credentials and destination library paths off the source server.
window.libraryTransfer=(()=>{
  let ui;
  const limit=48*1024**2;
  function encode(blob) {
    return new Promise((resolve,reject)=>{
      const reader=new FileReader();
      reader.onload=()=>resolve(reader.result.split(',')[1]);
      reader.onerror=()=>reject(reader.error);
      reader.readAsDataURL(blob);
    });
  }
  async function copy(ids) {
    const {open,body,btn,el,message,current}=ui;
    const token=open('复制到其他资源库');
    body.append(el('p','导出原图、标签、评分、来源和备注。到目标 Studio 设置中导入中转包。文件夹归属不会复制。'));
    const download=btn('导出 '+ids.length+' 项',async()=>{
      download.disabled=true;
      try {
        if (!ids.length||ids.length>100) throw Error('每次请选择 1–100 项');
        const items=[];
        let bytes=0;
        for(const id of ids) {
          if(!current(token)) return;
          message.textContent='正在打包 '+(items.length+1)+' / '+ids.length;
          const path='/api/items/'+encodeURIComponent(id);
          const info=await fetch(path);
          if(!info.ok) throw Error('无法读取素材信息');
          const {name,ext,star,tags,url,annotation,size}=await info.json();
          if(!/^(jpe?g|png|gif|webp)$/i.test(ext)||size>16*1024**2||bytes+size>limit) throw Error('仅支持 JPG、PNG、GIF、WebP，单张 16 MiB，合计 48 MiB');
          const response=await fetch(path+'/file');
          if(!response.ok) throw Error('无法读取原图');
          const blob=await response.blob();
          bytes+=blob.size;
          if(bytes>limit||blob.size>16*1024**2) throw Error('请分批导出');
          items.push({name,star:star||0,tags,url:url||'',annotation:annotation||'',image:await encode(blob)});
        }
        if(!current(token)) return;
        const link=el('a');
        link.href=URL.createObjectURL(new Blob([JSON.stringify({format:'studio-copy-1',items})]));
        link.download='Eagle-'+Date.now()+'.studio-copy';
        link.click();
        setTimeout(()=>URL.revokeObjectURL(link.href),30000);
        message.textContent='中转包已生成，请妥善保管原图和备注。';
      } catch(e) {message.textContent=e.message;}
      finally {download.disabled=false;}
    });
    body.append(download);
  }
  function receive(){
    const {el,btn,open,body,foot,message,send,current}=ui;
    const token=open('导入中转包');
    const input=el('input'),list=el('div',null,'change-review');
    input.type='file';
    input.accept='.studio-copy';
    body.append(input,el('p','写入当前库，按原图内容跳过重复项。仅导入可信来源的中转包。'),list);
    input.onchange=async()=>{
      foot.replaceChildren();
      list.replaceChildren();
      try {
        const file=input.files[0];
        if(!file||file.size>72*1024**2) throw Error('请选择有效的中转包');
        const {format,items}=JSON.parse(await file.text());
        if(!current(token)) return;
        if(format!=='studio-copy-1'||!Array.isArray(items)||!items.length||items.length>100||
          items.some(i=>typeof i?.name!=='string'||typeof i.image!=='string'||!i.image)) throw Error('格式错误');
        for(const item of items) list.append(el('div',item.name));
        const apply=btn('确认导入 '+items.length+' 项',async()=>{
          apply.disabled=input.disabled=true;
          let added=0,skipped=0;
          try {
            for(const {name,image,tags,star,url,annotation} of items) {
              if(!current(token)) return;
              const result=await send('add',{name,image,tags,star,url,annotation});
              if(result.duplicate) skipped++; else added++;
              message.textContent='已导入 '+added+' 项，重复 '+skipped+' 项';
            }
            foot.replaceChildren(btn('刷新素材库',()=>location.reload()));
          } catch(e) {message.textContent='已写入 '+added+' 项，已停止：'+e.message;input.disabled=false;}
        });
        foot.append(apply);
      } catch(e) {message.textContent=e.message;}
    };
  }
  function init(ctx) {
    ui=ctx;
    const button=ui.btn('导入中转包',receive,'org-shortcut');
    if(ui.mobile) {
      button.addEventListener('click',()=>document.querySelector('.ev-settings[open]')?.close(),true);
      document.querySelector('.ev-settings')?.append(button);
    } else window.studioToolMenu.add(button);
  }
  return {init,copy};
})();
