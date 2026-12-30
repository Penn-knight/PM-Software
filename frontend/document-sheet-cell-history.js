export function showCellHistory({root,path,name,key,XLSX,request,readVersion}){
  const dialog=document.createElement('dialog'),controller=new AbortController();
  dialog.className='mac-sheet-dialog document-versions';dialog.setAttribute('aria-label','单元格历史记录');
  dialog.innerHTML='<header class="mac-sheet-header"><h2></h2><button class="mac-sheet-close" aria-label="关闭">×</button></header><div class="mac-sheet-body"><ol></ol><p role="status"></p><button type="button">加载更早版本</button></div>';
  dialog.querySelector('h2').textContent=name+'!'+key+' · 单元格历史记录';
  const list=dialog.querySelector('ol'),status=dialog.querySelector('[role=status]'),more=dialog.querySelector('.mac-sheet-body button');
  let before=0,queue=[],exhausted=false,lastSignature;
  async function load(){
    more.disabled=true;status.textContent='正在读取已保存版本…';
    try{
      if(!queue.length&&!exhausted){
        const page=await request(path+(before?'?before='+before:''),{cache:'no-store',signal:controller.signal});
        queue=page.versions.filter(item => !/\.url$/i.test(item.file_name));before=page.before;exhausted=!before;
      }
      for(let i=0;i<5&&queue.length;i++){
        const v=queue[0],buffer=await readVersion(path+'/'+v.id+'/download',controller.signal);
        if(!dialog.open)return;
        const book=XLSX.read(buffer,{type:'array',sheets:[name],cellNF:true}),sheet=book.Sheets[name],cell=sheet?.[key];
        const signature=JSON.stringify([!!sheet,cell?.t,cell?.v,cell?.f,cell?.z]);
        if(signature!==lastSignature){
          const li=document.createElement('li');li.textContent=new Date(v.archived_at).toLocaleString('zh-CN')+' · '+(!sheet?'无此工作表':cell?.f?'='+cell.f:cell?XLSX.utils.format_cell(cell):'空白单元格');list.append(li);lastSignature=signature;
        }
        queue.shift();
      }
      more.hidden=!queue.length&&exhausted;
      status.textContent=list.children.length?'按归档时间显示，连续相同的值已合并。':'尚无已归档的版本。';
    }catch(error){if(dialog.open)status.textContent=error.message||'读取失败，请重试';}finally{more.disabled=false;}
  }
  more.onclick=load;dialog.querySelector('.mac-sheet-close').onclick=()=>dialog.close();
  dialog.onclose=()=>{controller.abort();dialog.remove();};root.append(dialog);dialog.showModal();void load();
}
