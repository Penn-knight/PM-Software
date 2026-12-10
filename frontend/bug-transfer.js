// Defect transfer dialogs use the same project permissions as normal defect creation.
export function openBugTransfer({ mode, projectID, listID=0, currentIDs, download, upload, refresh }) {
  const dialog=document.createElement('dialog');
  dialog.className='bug-transfer-dialog'+(mode==='export'?' bug-transfer-export':'');
  dialog.setAttribute('aria-labelledby','bugTransferTitle');
  const importing=mode==='import';
  dialog.innerHTML=`<form><header><h3 id="bugTransferTitle">${importing?'导入缺陷':'导出缺陷'}</h3><button type="button" class="modal-close" data-close title="关闭" aria-label="关闭"><svg viewBox="0 0 24 24" width="20" height="20" stroke="currentColor" fill="none" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M18 6L6 18M6 6l12 12"/></svg></button></header><section>
    ${importing?`<p class="bug-transfer-intro">将文件中的缺陷新增到${listID?'当前清单':'当前项目'}，不覆盖已有记录。</p>
    <div class="bug-transfer-template"><div><strong>准备导入文件</strong><p>按模板填写，保存为 CSV UTF-8 格式。</p></div><button type="button" class="ghost-button" data-template>下载模板</button></div>
    <label class="bug-transfer-file"><span>选择文件</span><input type="file" accept=".csv,text/csv" required aria-label="选择 CSV 文件" aria-describedby="bugTransferFileHint"></label>
    <p id="bugTransferFileHint" class="bug-transfer-hint">支持 CSV UTF-8，最多 1000 行，文件不超过 5MB。</p>
    <details class="bug-transfer-rules"><summary>字段填写与导入规则</summary><ul><li>缺陷名称必填；支持描述、类型、严重程度、优先级、平台、日期及复现信息。</li><li>负责人、模块、版本填写当前项目对应 ID；平台用分号分隔，日期填写 YYYY-MM-DD。</li><li>${listID?'导入后进入当前清单的默认状态分组':'导入状态为“新建”'}；编号、状态及创建人等只读列忽略，不导入附件和评论。</li></ul></details>
    <p class="bug-transfer-notice">成功行会立即新增；失败后请只修正并重新导入失败行。</p>`:
    `<fieldset><legend>导出范围</legend><label class="bug-transfer-option"><input type="radio" name="scope" value="current" checked><span>当前筛选结果 <small>（${currentIDs.length} 条）</small></span></label><label class="bug-transfer-option"><input type="radio" name="scope" value="all"><span>当前项目全部缺陷</span></label></fieldset>`}
    <div data-result role="status" aria-live="polite"></div><ul data-errors></ul></section><footer><button type="button" class="ghost-button" data-close>关闭</button><button type="submit" class="primary-button">${importing?'开始导入':'导出 CSV'}</button></footer></form>`;
  document.body.append(dialog);
  const form=dialog.querySelector('form'),submit=dialog.querySelector('[type=submit]'),result=dialog.querySelector('[data-result]'),errors=dialog.querySelector('[data-errors]');
  let busy=false, completed=false;
  const dismiss=()=>{if(!busy){dialog.close();dialog.remove();}};
  dialog.querySelectorAll('[data-close]').forEach(button=>button.addEventListener('click',dismiss));
  dialog.addEventListener('cancel',event=>{event.preventDefault();dismiss();});
  dialog.querySelector('[data-template]')?.addEventListener('click',async()=>{try{await download(`/api/v1/projects/${projectID}/bugs/export.csv?format=full&template=1`,'缺陷导入模板.csv');}catch(e){result.textContent=e.message;}});
  form.addEventListener('submit',async event=>{
    event.preventDefault();if(busy||completed)return;
    errors.replaceChildren();result.textContent='';
    const file=dialog.querySelector('[type=file]')?.files?.[0];
    if(importing&&(!file||!file.name.toLowerCase().endsWith('.csv')||file.size>5*1024*1024)){result.textContent='请选择不超过 5MB 的 CSV 文件。';return;}
    const current=!importing&&form.elements.scope.value==='current';
    if(current&&!currentIDs.length){result.textContent='当前筛选结果为空，请调整筛选或选择导出全部缺陷。';return;}
    busy=true;submit.disabled=true;dialog.querySelectorAll('[data-close]').forEach(b=>b.disabled=true);result.textContent=importing?'正在导入，请勿重复提交…':'正在生成导出文件…';
    try {
      if(importing){
        const body=new FormData();body.append('file',file);
        const response=await upload(`/api/v1/projects/${projectID}/bugs/import.csv${listID?`?bug_list_id=${listID}`:''}`,body);
        completed=true;
        result.textContent=`导入完成：成功 ${response.imported_count} 条，失败 ${response.failed_count} 条。${response.failed_count?'请只修正并重新导入失败行。':''}`;
        for(const failure of response.errors||[]){const item=document.createElement('li');item.textContent=`第 ${failure.row} 行${failure.title?'（'+failure.title+'）':''}：${failure.message}`;errors.append(item);}
        dialog.querySelector('[type=file]').disabled=true;
        submit.textContent='已完成';
        try{await refresh(projectID);}catch{result.textContent+=' 列表刷新失败，请手动刷新页面查看已导入记录。';}
      }else{
        const query=new URLSearchParams({format:'full'});if(current)query.set('ids',currentIDs.join(','));
        await download(`/api/v1/projects/${projectID}/bugs/export.csv?${query}`,`缺陷-${projectID}.csv`);
        result.textContent='导出成功，文件已开始下载。';
      }
    }catch(e){result.textContent=e.message||'操作失败，请稍后重试';}
    finally{busy=false;submit.disabled=completed;dialog.querySelectorAll('[data-close]').forEach(b=>b.disabled=false);}
  });
  dialog.showModal();
}
