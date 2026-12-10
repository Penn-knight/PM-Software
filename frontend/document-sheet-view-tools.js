const levels=[50,75,90,100,110,125,150,175,200];

export function mountSheetViewTools({editor,grid,readOnly,initialZoom=100,canFind,onZoom,notify}) {
  let zoom=initialZoom, sheetDialog;
  if(zoom!==100)grid.style.zoom=String(zoom/100);
  function setZoom(percent){
    if(percent===zoom || !levels.includes(percent))return;
    zoom=percent;
    // Zoom the scrollport itself: scrollLeft/clientWidth and the grid's virtual
    // coordinates continue to use unscaled layout units. Pointer events use viewport pixels.
    grid.style.zoom=String(percent/100);
    onZoom();
    notify('缩放 '+zoom+'%');
  }
  function pop(title,build){
    if(sheetDialog?.open){sheetDialog.focus();return;}
    const dialog=document.createElement('dialog');sheetDialog=dialog;
    dialog.className='sheet-view-dialog';dialog.setAttribute('aria-label',title);
    const header=document.createElement('header'),heading=document.createElement('strong'),close=document.createElement('button');
    heading.textContent=title;close.type='button';close.textContent='×';close.setAttribute('aria-label','关闭'+title);close.onclick=()=>dialog.close();
    header.append(heading,close);dialog.append(header);build(dialog);
    dialog.addEventListener('close',()=>{dialog.remove();if(sheetDialog===dialog)sheetDialog=null;grid.focus({preventScroll:true});},{once:true});
    editor.append(dialog);dialog.showModal();
  }
  function zoomDialog(){
    pop('工作表缩放',dialog=>{
      const form=document.createElement('form');form.method='dialog';
      const label=document.createElement('label'),select=document.createElement('select');
      label.textContent='缩放比例';for(const value of levels)select.add(new Option(value+'%',String(value)));
      select.value=String(zoom);select.autofocus=true;label.append(select);
      const apply=document.createElement('button');apply.type='submit';apply.textContent='应用';
      form.onsubmit=()=>setZoom(Number(select.value));form.append(label,apply);dialog.append(form);
    });
  }
  function shortcuts(){
    const mod=/Mac|iPhone|iPad/.test(navigator.platform)?'⌘':'Ctrl';
    const items=[
      ['移动单元格','↑ ↓ ← →'],['扩展选区','Shift + 方向键'],['向右 / 向左一格','Tab / Shift + Tab'],
      ['选中数据区域',mod+' + A'],['复制选区',mod+' + C'],
    ];
    if(canFind)items.push(['查找',mod+' + F']);
    if(!readOnly)items.push(['编辑单元格','F2 / Enter'],['单元格内换行',mod==='⌘'?'Option + Enter':'Alt + Enter'],['确认 / 取消输入','Enter / Esc'],['粘贴',mod+' + V'],
      ['清空选区','Delete'],['撤销',mod+' + Z'],['重做',mod+' + Shift + Z'],['加粗 / 斜体 / 下划线',mod+' + B / I / U']);
    pop('键盘快捷键',dialog=>{
      const list=document.createElement('dl');
      for(const [name,keys] of items){
        const dt=document.createElement('dt'),dd=document.createElement('dd'),kbd=document.createElement('kbd');
        dt.textContent=name;kbd.textContent=keys;dd.append(kbd);list.append(dt,dd);
      }
      dialog.append(list);
    });
  }
  async function fullscreen(){
    try{
      if(document.fullscreenElement===editor)await document.exitFullscreen();
      else if(editor.requestFullscreen && document.fullscreenEnabled)await editor.requestFullscreen();
      else {notify('当前浏览器不支持工作表全屏');return;}
      if(editor.isConnected)grid.focus({preventScroll:true});
    }catch{notify('浏览器未允许进入或退出全屏');}
  }
  function runView(action){
    if(action==='zoomIn')return setZoom(levels[Math.min(levels.length-1,levels.indexOf(zoom)+1)]);
    if(action==='zoomOut')return setZoom(levels[Math.max(0,levels.indexOf(zoom)-1)]);
    if(action==='zoomReset')return setZoom(100);
    if(action==='zoom')return zoomDialog();
    if(action==='fullscreen')return fullscreen();
    if(action==='shortcuts')return shortcuts();
  }
  return {runView,getZoom:()=>zoom,destroy(){sheetDialog?.remove();sheetDialog=null;}};
}
