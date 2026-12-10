// On an HTTP intranet browser scripts cannot read the clipboard directly. A user
// paste into a focused textarea can still supply both plain text and the grid marker.
export async function readSheetClipboard(editor,valuesOnly) {
  try{
    const items=await navigator.clipboard.read();
    const item=items.find(entry=>entry.types.includes('text/plain'));
    if(!item)return {text:'',html:''};
    const text=await (await item.getType('text/plain')).text();
    const rich=items.find(entry=>entry.types.includes('text/html'));
    return {text,html:rich?await (await rich.getType('text/html')).text():''};
  }catch{
    if(!editor.isConnected)return null;
    const dialog=document.createElement('dialog');
    dialog.className='sheet-view-dialog sheet-paste-dialog';
    const title=valuesOnly?'仅粘贴值':'粘贴单元格';
    dialog.setAttribute('aria-label',title);
    dialog.innerHTML='<form method="dialog"><strong></strong><textarea rows="4" aria-label="待粘贴内容" placeholder="在此按 Ctrl / ⌘ + V"></textarea><footer><button type="button">取消</button><button type="submit" disabled>粘贴</button></footer></form>';
    dialog.querySelector('strong').textContent=title;
    const input=dialog.querySelector('textarea'),apply=dialog.querySelector('[type=submit]');
    let html='',result=null;
    input.onpaste=event=>{
      event.preventDefault();input.value=event.clipboardData.getData('text/plain');
      html=event.clipboardData.getData('text/html');apply.disabled=!input.value&&!html;
    };
    input.oninput=()=>{html='';apply.disabled=!input.value;};
    dialog.querySelector('[type=button]').onclick=()=>dialog.close();
    dialog.querySelector('form').onsubmit=()=>{result={text:input.value,html};};
    return new Promise(resolve=>{
      dialog.addEventListener('close',()=>{dialog.remove();resolve(result);},{once:true});
      editor.append(dialog);dialog.showModal();input.focus();
    });
  }
}
