(() => {
  'use strict';
  function panel(title, html) {
    const box = document.createElement('dialog');
    box.className = 'ev-settings ev-transfer';
    box.innerHTML = '<button type="button" aria-label="关闭">×</button><h3></h3>'+html;
    box.querySelector('h3').textContent = title;
    box.querySelector('button').onclick = () => box.close();
    box.onclose = () => box.remove();
    box.onkeydown = e => e.stopPropagation();
    document.body.append(box);
    box.showModal();
    return box;
  }
  async function download(ids, format, edge) {
    const r = await fetch('/api/studio/export', {method:'POST',
      headers:{'Content-Type':'application/json','X-Eagle-Studio':'1'},body:JSON.stringify({ids,format,edge})});
    if (!r.ok || r.redirected) throw new Error((await r.json().catch(()=>({}))).detail || '导出失败，请检查登录状态或图片格式');
    const link = document.createElement('a');
    link.href = URL.createObjectURL(await r.blob());
    link.download = decodeURIComponent(r.headers.get('Content-Disposition').split("''").pop());
    link.click();
    setTimeout(()=>URL.revokeObjectURL(link.href),60000);
  }
  window.enableTransfers = send => {
    window.exportSelection = (ids, original=false) => {
      if (ids.length>50) return showToast('每次最多导出 50 项');
      if (original) return download(ids,'original',0).catch(e=>showToast(e.message));
      const box = panel('导出图片'+(ids.length>1?' · '+ids.length+' 张':''),`
        <form><label>格式<select name="format"><option value="jpg">JPEG</option><option value="png">PNG</option><option value="webp">WebP</option></select></label>
        <label>最长边<input name="edge" type="number" min="1" max="8192" placeholder="原尺寸 · px"></label>
        <small>等比缩小 · 动图仅首帧 · JPEG 使用白底</small>
        <button>导出${ids.length>1?' ZIP':''}</button><output></output></form>`);
      const form = box.querySelector('form');
      form.onsubmit = async e => {
        e.preventDefault();
        const btn = form.querySelector('button');
        btn.disabled=true;
        form.querySelector('output').textContent='正在导出…';
        try {
          await download(ids,form.elements.format.value,Number(form.elements.edge.value));
          box.close();
        } catch (err) { form.querySelector('output').textContent=err.message; }
        finally { btn.disabled=false; }
      };
    };
    const tile = document.createElement('button');
    tile.textContent = '自动导入与采集';
    window.studioToolMenu.add(tile,{group:document.querySelector('#studioMaintainTools')?'maintain':'',desc:'NAS 收件箱、浏览器扩展'});
    tile.onclick = () => {
      const box=panel('自动导入与采集',`
        <label>NAS 收件箱<button disabled>读取中</button></label>
        <small>每 15 秒检查一次，保留原文件并跳过重复图片。</small>
        <output aria-live="polite"></output>
        <label>网页图片<a href="/api/collector.zip" download>下载扩展</a></label>
        <small>解压后在 Chrome 或 Edge 的扩展管理中开启开发者模式，加载解压目录。在 Eagle 页点扩展图标绑定，再右键网页图片收藏。</small>`);
      const toggle=box.querySelector('label button'), status=box.querySelector('output');
      async function load(data) {
        toggle.disabled=true;
        try {
          const s=await send('inbox',data);
          toggle.textContent=s.enabled?'暂停':'开启';
          toggle.onclick=()=>load({enabled:!s.enabled});
          status.textContent=s.folder+' · '+(!s.enabled?'已暂停':s.error || ('已处理 '+(s.processed||0)+' · 等待 '+(s.pending||0)+' · 失败 '+(s.failed||0)));
          toggle.disabled=false;
        } catch(e) { status.textContent=e.message; toggle.textContent='重试'; toggle.disabled=false; toggle.onclick=()=>load({}); }
      }
      load({});
      const timer=setInterval(()=>{if(!toggle.disabled) load({});},15000);
      box.addEventListener('close',()=>clearInterval(timer));
    };
  };
})();
