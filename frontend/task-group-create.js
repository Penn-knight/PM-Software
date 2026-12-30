let syncActiveDialog = null;

export function syncGroupDialogPermissions() {
  syncActiveDialog?.();
}

export function openTaskGroupCreate({trigger,canEdit,onSave,name='',rename=false}) {
  document.querySelector('.task-group-create-dialog')?.close();
  const dialog=document.createElement('dialog');dialog.className='task-group-create-dialog';dialog.setAttribute('aria-label','新建分组');
  dialog.innerHTML='<form><header><h2>新建分组</h2><button type="button" class="modal-close" data-close aria-label="关闭"><svg viewBox="0 0 24 24" width="20" height="20" stroke="currentColor" fill="none" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M18 6L6 18M6 6l12 12"/></svg></button></header><section><label for="taskGroupName">分组名称</label><input id="taskGroupName" name="name" maxlength="80" placeholder="请输入分组名称" autocomplete="off" required><p role="alert" hidden></p></section><footer><button type="button" class="ghost-button" data-close>取消</button><button type="submit" class="primary-button">创建</button></footer></form>';
  let saving=false;const input=dialog.querySelector('input'),error=dialog.querySelector('[role="alert"]');
  if(rename){dialog.setAttribute('aria-label','重命名分组');dialog.querySelector('h2').textContent='重命名分组';dialog.querySelector('[type="submit"]').textContent='保存';input.value=name;}
  dialog.querySelectorAll('[data-close]').forEach(button=>button.onclick=()=>{if(!saving)dialog.close()});
  dialog.addEventListener('cancel',event=>{if(saving)event.preventDefault()});
  const submit=dialog.querySelector('[type="submit"]');
  function syncControls() {
    const allowed=canEdit();
    input.disabled=submit.disabled=saving||!allowed;
    dialog.querySelectorAll('[data-close]').forEach(button=>button.disabled=saving);
    if(!allowed){
      error.textContent='当前账号无分组管理权限';
      error.hidden=false;
    }else if(error.textContent==='当前账号无分组管理权限')error.hidden=true;
    return allowed;
  }
  syncActiveDialog=syncControls;
  syncControls();
  dialog.addEventListener('close',()=>{
    if(syncActiveDialog===syncControls)syncActiveDialog=null;
    dialog.remove();if(trigger?.isConnected)trigger.focus();
  },{once:true});
  dialog.querySelector('form').onsubmit=async event=>{event.preventDefault();if(saving||!syncControls())return;const name=input.value.trim();if(!name){input.value='';input.reportValidity();return;}
    saving=true;error.hidden=true;syncControls();
    try{await onSave(name);dialog.close()}catch(e){error.textContent=e.message||'创建失败，请重试';error.hidden=false}
    finally{saving=false;syncControls();if(dialog.isConnected)input.focus()}
  };
  document.body.append(dialog);dialog.showModal();input.focus();return dialog;
}
