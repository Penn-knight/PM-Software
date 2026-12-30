import {openMacConfirm,openMacPrompt} from './mac-dialog.js?v=4';
import {createDocumentFind} from './document-find.js?v=5';
import {mountOfficeMenus} from './document-office-menus.js?v=3';
import {mountDocumentNotifications} from './document-notifications.js?v=6';
import {mountSheetMore} from './document-sheet-more.js?v=7';
import {wordFileCommands} from './document-word-file.js?v=5';
import {createSheetInformation} from './document-sheet-info.js?v=2';
import {copyShareLink} from './work-item-share.js?v=3';
import {documentLinkURL} from './document-share-access.js?v=2';
import {createCollaboratorPreview} from './document-collaborator-preview.js?v=1';

const sharePanel = () => import('./document-collaborators.js?v=18');

const HIDDEN_OFFICE_EXT = /\.(?:docx?|xlsx?|pptx?|pdf|csv|odt|ods|rtf|xmind|md|txt)$/i;
export function displayDocumentTitle(fileName) {
  const raw = String(fileName || '');
  return raw.replace(HIDDEN_OFFICE_EXT, '') || raw;
}
export function buildRenamedDocumentFileName(rawInput, currentFileName, fallbackExt = '.docx') {
  const trimmed = String(rawInput || '').trim();
  if (!trimmed || /^\.+$/.test(trimmed) || /[/\\\x00\r\n]/.test(trimmed)) return { error: '请输入有效名称，不能包含斜杠' };
  const extMatch = String(currentFileName || '').match(/\.[^.]+$/);
  const ext = extMatch ? extMatch[0] : fallbackExt;
  const escapedExt = ext.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const base = trimmed.replace(new RegExp(escapedExt + '$', 'i'), '').trim();
  if (!base || /^\.+$/.test(base)) return { error: '请输入有效名称' };
  const fullName = base + ext;
  if ([...fullName].length > 100) return { error: '文件名最多支持 100 个字符' };
  return { fileName: fullName, displayName: displayDocumentTitle(fullName) };
}

let active;
const interruptedDrafts = new Map();
const same = (a,b) => JSON.stringify(a) === JSON.stringify(b);

function base64(blob) {
  return new Promise((resolve,reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.onerror = () => reject(new Error('文件生成失败，请重试'));
    reader.readAsDataURL(blob);
  });
}

function closeSession(session) {
  if (!session || active !== session) return;
  active = null;
  session.controller?.destroy?.();
  clearTimeout(session.autosave);
  clearInterval(session.poll);
  session.abort.abort();
  session.dialog.close();
  session.dialog.remove();
  if (session.trigger?.isConnected) session.trigger.focus({preventScroll:true});
}

export function dismissDocumentOffice({clearDrafts=false}={}) {
  if (clearDrafts) interruptedDrafts.clear();
  else active?.rememberDraft?.();
  closeSession(active);
  document.querySelectorAll('dialog.document-versions[open]').forEach(dialog=>dialog.close());
}

export async function openDocumentOffice(options) {
  const {attachment,projectID,request,trigger,current,author} = options;
  if (active && !(await active.leave())) return;
  if (!current()) return;
  const sheetFile=/\.xlsx$/i.test(attachment.file_name);
  const dialog = document.createElement('dialog');
  dialog.id='documentOfficeEditor'; dialog.setAttribute('aria-labelledby','documentOfficeName');
  dialog.innerHTML = `<div class="office-layout"><header class="office-bar">
    <button type="button" class="ghost-button" data-office-back>返回文档列表</button>
    <strong id="documentOfficeName"></strong>
    <span class="office-save-status" data-office-save-status aria-live="polite"></span>
    <div class="office-actions" role="group" aria-label="文件操作">
    <button type="button" class="office-share" data-office-share aria-haspopup="dialog" aria-expanded="false" disabled><svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="8.3"/><ellipse cx="10" cy="10" rx="3.7" ry="8.3"/><path d="M2 10h16"/></svg>分享</button>
    ${sheetFile?'':`<div class="office-mode-picker"><button type="button" class="office-mode-button" data-office-mode aria-haspopup="menu" aria-expanded="false" disabled>
      <svg viewBox="0 0 20 20" aria-hidden="true"><path d="m4 12 8.8-8.8a1.4 1.4 0 0 1 2 0l1.9 1.9a1.4 1.4 0 0 1 0 2L8 16l-5 1z M11.4 4.6l4 4"/></svg><span></span></button>
      <div role="menu" hidden></div></div>`}
    <div class="office-notifications-picker"${options.guest?' hidden':''}>
      <button type="button" class="office-notifications-button" data-office-notifications aria-label="消息通知" title="消息通知" aria-haspopup="dialog" aria-expanded="false"><svg viewBox="2.75 4 18.5 18.5" aria-hidden="true"><path d="M5 16.5c1.2-1.4 1.6-3 1.6-6.1a5.4 5.4 0 0 1 10.8 0c0 3.1.4 4.7 1.6 6.1l.8 1.2H4.2zM9.4 20a3 3 0 0 0 5.2 0"/></svg></button>
    </div>
    <div class="office-more-picker"><button type="button" class="office-more-button" data-office-more aria-label="更多" title="更多" aria-haspopup="menu" aria-expanded="false" disabled>
      <svg viewBox="0 0 20 20" aria-hidden="true" fill="currentColor"><circle cx="3.5" cy="10" r="1.5"/><circle cx="10" cy="10" r="1.5"/><circle cx="16.5" cy="10" r="1.5"/></svg></button>
      <div role="menu" aria-label="更多操作" hidden></div></div></div>
    </header><div class="office-notice" data-office-notice hidden><span role="status"></span><div>
    <button type="button" class="ghost-button" data-office-retry hidden>重试</button>
    <button type="button" class="ghost-button" data-office-preview hidden>继续预览</button>
    <button type="button" class="ghost-button" data-office-copy hidden>下载我的副本</button>
    <button type="button" class="ghost-button" data-office-remote hidden>采用最新版本</button>
    <button type="button" class="ghost-button" data-office-local hidden>保留我的修改</button>
    </div></div><div data-office-stage aria-busy="true"></div></div>`;
  const el = name => dialog.querySelector(`[data-office-${name}]`);
  const titleEl = dialog.querySelector('#documentOfficeName');
  let titleRenaming = false, titleInput = null;
  function canRenameTitle() {
    return !options.guest && Boolean(canShare) && !leaving;
  }
  function updateTitleUI() {
    const fileName = metadata?.file_name || attachment.file_name || '';
    const display = displayDocumentTitle(fileName);
    if (!titleRenaming) titleEl.textContent = display;
    const allowed = canRenameTitle();
    titleEl.classList.toggle('is-renamable', allowed);
    if (allowed) {
      titleEl.tabIndex = 0;
      titleEl.setAttribute('role', 'button');
      titleEl.title = `${fileName}（点击重命名）`;
      titleEl.setAttribute('aria-label', `${display}，点击重命名`);
    } else {
      titleEl.removeAttribute('tabindex');
      titleEl.removeAttribute('role');
      titleEl.title = fileName;
      titleEl.removeAttribute('aria-label');
    }
  }
  function startTitleRename() {
    if (!canRenameTitle() || titleRenaming) return;
    titleRenaming = true;
    const originalFileName = metadata?.file_name || attachment.file_name || '';
    const originalDisplay = displayDocumentTitle(originalFileName);
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'office-title-input';
    input.value = originalDisplay;
    input.maxLength = 100;
    input.setAttribute('aria-label', '重命名文档');
    input.spellcheck = false;
    titleInput = input;
    titleEl.hidden = true;
    titleEl.after(input);
    const syncWidth = () => {
      const len = Math.max(8, Math.min(34, [...input.value].reduce((n, ch) => n + (ch.charCodeAt(0) > 127 ? 2 : 1), 0) + 2));
      input.style.width = `${len}ch`;
    };
    syncWidth();
    input.focus({ preventScroll: true });
    input.select();

    let settled = false;
    const finish = (refocus = false) => {
      if (settled) return;
      settled = true;
      titleRenaming = false;
      titleInput = null;
      input.remove();
      titleEl.hidden = false;
      updateTitleUI();
      if (refocus && titleEl.isConnected) titleEl.focus({ preventScroll: true });
    };
    const commit = async (refocus = false) => {
      if (settled) return;
      const raw = input.value.trim();
      if (!raw || raw === originalDisplay) {
        finish(refocus);
        return;
      }
      const checked = buildRenamedDocumentFileName(raw, originalFileName, sheetFile ? '.xlsx' : '.docx');
      if (checked.error) {
        notice(checked.error);
        finish(refocus);
        return;
      }
      if (checked.fileName === originalFileName) {
        finish(refocus);
        return;
      }
      settled = true;
      input.disabled = true;
      setSaveStatus('重命名中…', 'saving');
      try {
        await request(`/api/v1/projects/${projectID}/documents`, {
          method: 'PATCH',
          body: { id: attachment.id, folder: metadata?.document_path || attachment.document_path || 'project', name: checked.fileName }
        });
        if (!live()) return;
        metadata = { ...metadata, file_name: checked.fileName };
        attachment.file_name = checked.fileName;
        needsRefresh = true;
        if (!dirty && !conflict) notice();
        void options.refresh?.();
      } catch (error) {
        if (live()) {
          notice(error?.message || '重命名失败，请重试');
        }
      } finally {
        if (live() && session.controller) refreshSaveStatus();
        titleRenaming = false;
        titleInput = null;
        input.remove();
        titleEl.hidden = false;
        updateTitleUI();
        if (refocus && titleEl.isConnected) titleEl.focus({ preventScroll: true });
      }
    };

    input.addEventListener('input', syncWidth);
    input.addEventListener('keydown', e => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        finish(true);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        void commit(true);
      }
    });
    input.addEventListener('blur', () => { void commit(false); });
  }
  const header=dialog.querySelector('.office-bar');
  const back=el('back');
  el('share').hidden=Boolean(options.guest);
  let sheetMore,word;
  dialog.classList.add(sheetFile?'office-spreadsheet':'office-document');
  back.title=sheetFile?'关闭文件':'返回文档列表';
  back.innerHTML='<svg aria-hidden="true" viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6"><path d="m12 4-6 6 6 6"/></svg>';
  back.setAttribute('aria-label',back.title);
  const path=`/api/v1/projects/${projectID}/documents/${attachment.id}/editor`;
  const collaboratorsPath=path.replace(/\/editor$/,'/collaborators');
  const abort = new AbortController();
  const session = active = {dialog,trigger,abort,controller:null,autosave:null,poll:null};
  const draftKey = [options.accountID,projectID,attachment.id].join('/');
  const live = () => active === session && current();
  const aborted = () => !live() || abort.signal.aborted;
  let baseline,revision,canEdit=false,canShare=false,dirty=false,operation=null,conflict=null,readRemote=null,leaving=false,composing=false;
  let importedSheetRevision;
  let factory,merge,kind,needsRefresh=false;
  let metadata=attachment;
  let collaboratorPreview,previewAbort;
  updateTitleUI();
  titleEl.addEventListener('click', () => startTitleRename(), { signal: abort.signal });
  titleEl.addEventListener('keydown', e => {
    if (e.key === 'Enter' || e.key === ' ' || e.key === 'F2') {
      e.preventDefault();
      startTitleRename();
    }
  }, { signal: abort.signal });
  abort.signal.addEventListener('abort',()=>previewAbort?.abort(),{once:true});
  const information=createSheetInformation({
    dialog,header,request,path:path.replace(/\/editor$/,''),signal:abort.signal,guest:options.guest,
    metadata:()=>metadata,creatorName:options.creatorName,workbook:()=>session.controller?.getContent()
  });
  const notifications=mountDocumentNotifications({dialog,request,accountID:options.accountID,userName:options.userName,
    path:path.replace(/\/editor$/,''),guest:options.guest,signal:abort.signal});
  const find = createDocumentFind({header:sheetFile ? header.parentElement : header, trigger:sheetFile?null:el('search'),menuButton:el('more'),
    controller:() => session.controller, canReplace:() => canEdit && !session.controller?.isReading?.() && !conflict && !el('stage').inert,
    isSheet:() => kind === 'spreadsheet', signal:abort.signal});
  let mode='read';
  async function savedRevision() {
    if(operation)await operation;
    if(readRemote)await readRemote;
    if(conflict || dirty && !await save())throw new Error('请先完成当前修改的保存');
    return revision;
  }
  async function showSheetHistory(trigger) {
    if(!options.readVersion)return options.history(trigger);
    await savedRevision();
    const {openSheetHistory}=await import('./document-sheet-history.js?v=9');
    if(!live() || el('more').disabled)return;
    openSheetHistory({root:dialog,trigger,fileName:metadata.file_name,path:path.replace(/editor$/,'versions'),
      request,readVersion:options.readVersion,userName:options.userName,signal:abort.signal,
      currentContent:()=>session.controller.getContent(),
      restored:async()=>{if(live()){await poll();await options.refresh();}}});
  }
  {
    word=sheetFile ? null : wordFileCommands({dialog,accountID:options.accountID,signal:abort.signal,
      controller:()=>session.controller,canWrite:()=>canEdit && mode==='edit',
      find:()=>find.open(canEdit && !session.controller.isReading(),el('more')),
      request,projectID,documentID:attachment.id,download:options.download,notice,fileName:()=>metadata.file_name});
    sheetMore=mountSheetMore({word,header,guest:options.guest,controller:()=>session.controller,
      fileName:()=>metadata?.file_name || attachment.file_name,
      library:options.library,request,path:path.replace(/\/editor$/,''),signal:abort.signal,
      currentFile,canEdit:()=>canEdit,history:options.history && (sheetFile?showSheetHistory:(opener)=>options.history(opener,async()=>{if(live())await poll();})),download:options.download,
      copy:()=>duplicate(),info:()=>showInfo(),getRevision:savedRevision,
      deleted:()=>{if(live()){closeSession(session);void options.refresh();}},notice,
      canCopy:()=>canEdit && Boolean(options.uploadDocumentFile)});
  }
  const menus=mountOfficeMenus({dialog,sheet:sheetFile,closeSheetMore:sheetMore?.close,changeMode(value) {
    if (!session.controller || el('stage').inert || (!canEdit && value!=='read')) return;
    session.controller.setMode(value);
    mode=value;
    menus.update(mode,canEdit,true);
    find.refresh();
    el('mode').focus({preventScroll:true});
  }});
  function closeSharing() {
    document.querySelector('dialog.document-collaborators[open]')?.close();
  }
  function setAccess(edit,share) {
    if (canEdit!==edit || canShare!==share) closeSharing();
    if (canShare!==share && !options.guest) {
      previewAbort?.abort();
      collaboratorPreview=null;
      if (share) {
        previewAbort=new AbortController();
        const ownerID=metadata.uploaded_by || attachment.uploaded_by;
        const displayName=options.creatorName || metadata.creator_name || attachment.creator_name ||
          (ownerID && Number(ownerID)===Number(options.accountID) ? author : '');
        const owner=displayName || options.creatorAvatar
          ? {id:ownerID,display_name:displayName,avatar_url:options.creatorAvatar} : null;
        collaboratorPreview=createCollaboratorPreview({path:collaboratorsPath,request,owner,signal:previewAbort.signal});
        void collaboratorPreview.read().catch(()=>{});
        void sharePanel().catch(()=>{});
      }
    }
    canEdit=edit;canShare=share;
    updateTitleUI();
  }
  function lockFile() {
    notifications.setReady(false);
    setAccess(false,false);closeSharing();
    dialog.querySelector('dialog[data-file-info][open]')?.close();
    dialog.querySelectorAll('dialog.word-file-panel[open]').forEach(panel=>panel.close());
    dialog.querySelector('.word-translation [data-close]')?.click();
    dialog.querySelector('.word-print-frame')?.remove();
    dialog.querySelector('dialog.sheet-history[open]')?.close();
    clearTimeout(session.autosave);clearInterval(session.poll);
    session.controller?.destroy?.();session.controller=null;
    interruptedDrafts.delete(draftKey);dirty=false;baseline=null;conflict=null;
    setSaveStatus();
    el('stage').replaceChildren();el('stage').inert=true;el('share').disabled=true;
    el('more').disabled=true;needsRefresh=true;
    mode='read';menus.update(mode,false,false);find.refresh();
  }
  session.rememberDraft=()=>{
    if (dirty && session.controller) interruptedDrafts.set(draftKey,{content:session.controller.getContent(),baseline,revision});
  };
  function notice(text='',buttons=[]) {
    el('notice').hidden=!text; el('notice').querySelector('span').textContent=text;
    for (const name of ['retry','preview','copy','remote','local']) el(name).hidden=!buttons.includes(name);
  }
  function setSaveStatus(text='',state='') {
    const badge=el('save-status');
    if(!badge)return;
    badge.textContent=text;
    if(state)badge.dataset.state=state;else delete badge.dataset.state;
  }
  function refreshSaveStatus() {
    if (operation) setSaveStatus('正在保存…','saving');
    else if (dirty) setSaveStatus('未保存','dirty');
    else if (!canEdit) setSaveStatus('只读模式','readonly');
    else setSaveStatus('已保存','saved');
  }
  function queueSave() {
    clearTimeout(session.autosave);
    if (dirty && canEdit && !conflict && !composing && live()) {
      setSaveStatus('未保存','dirty');
      session.autosave=setTimeout(()=>void save(),1100);
    }
  }
  function changed() {
    if(!live() || !session.controller || !canEdit)return;
    find.scheduleRefresh();
    dirty=true; queueSave();
  }
  const getLatest = (since='') => request(since ? path+'?since_revision='+encodeURIComponent(since) : path,{cache:'no-store',signal:abort.signal});
  async function setFactory(nextKind) {
    if (nextKind === 'document') {
      const word=await import('./document-word.js?v=31'); factory=word.createWordEditor;merge=word.mergeWordContent;
    } else if (nextKind === 'spreadsheet') {
      const sheet=await import('./document-spreadsheet.js?v=26'); factory=sheet.createSpreadsheetEditor;merge=sheet.mergeSpreadsheetContent;
    } else throw new Error('此格式暂不支持在线编辑');
    kind=nextKind;
  }
  async function importAttachment(data,root,readOnly,onChange) {
    const blob=data.content==null ? await options.readFile() : null;
    if(aborted())return null;
    const follow = action => action && (async id => {
      if (live() && await session.leave() && current()) await action(id);
    });
    const teamContext = {projectID,documentID:attachment.id,accountID:options.accountID,request,
      commitDocument:async()=>{
        if(operation)await operation;
        if(readRemote)await readRemote;
        return !dirty || save();
      },
      readSyncSource:async(documentID,signal)=>{
        const {importDocumentDocx}=await import('./document-docx-import.js?v=13');
        return importDocumentDocx(await options.readFile(documentID,signal));
      },
      saveSyncSource:async(sourcePath,sourceRevision,content,signal)=>{
        const {exportDocumentDocx}=await import('./document-docx-export.js?v=15');
        const file=await base64(await exportDocumentDocx(content));
        return request(sourcePath,{method:'PUT',body:{revision:sourceRevision,content,file_base64:file},signal});
      },
      subscription:subscribed=>request(path.replace(/editor$/,'subscription'),subscribed===undefined?
        {cache:'no-store',signal:abort.signal}:{method:'PUT',body:{subscribed},signal:abort.signal}),
      openDocument:follow(options.openLinkedDocument),openTaskList:follow(options.openLinkedTaskList)};
    return factory({root,content:data.content,blob,readOnly,onChange,author,authorAvatar:options.authorAvatar,creatorName:options.creatorName,creatorAvatar:options.creatorAvatar,updatedAt:attachment.updated_at,createdAt:attachment.created_at,uploadDocumentFile:options.uploadDocumentFile,fileName:attachment.file_name,onHistory:options.history?()=>el('history').click():undefined,
      teamContext:options.guest && !sheetFile ? undefined : teamContext,
      canManageProtection:()=>canShare,initialSelection:options.initialSelection,selectionLink:options.selectionLink,
      onBlockAction:options.guest ? undefined : blockAction,
      cellHistory:options.readVersion?async(name,key,XLSX)=>{
        const {showCellHistory}=await import('./document-sheet-cell-history.js?v=2');
        if(live())showCellHistory({root:dialog,path:path.replace(/editor$/,'versions'),name,key,XLSX,request,readVersion:options.readVersion});
      }:undefined,
      onFind:button=>find.open(false,button)});
  }
  function failed(error,loading=false) {
    if (!live()) return;
    const denied=[401,403,404].includes(Number(error?.status));
    if (denied) lockFile();
    const fallback=loading ? '文档加载失败，请重新打开或继续预览。' : '保存失败，修改已保留在编辑器中。';
    const message=denied ? '文件已不可访问，或你的权限已变更。' : !loading && error?.status===503
      ? '暂时无法保存。修改已保留在编辑器中，请重试或下载我的副本。'
      : /[\u3400-\u9fff]/.test(error?.message || '') ? error.message : fallback;
    notice(message,denied ? [] : loading?['retry','preview']:['retry','copy']);
  }
  function setRemoteConflict(remote) {
    conflict=remote; clearTimeout(session.autosave);
    find.refresh();
    notice('其他成员修改了相同内容。可先下载本地副本，再选择保留哪个版本。',['copy','remote','local']);
  }
  async function reconcile(data,focused=false) {
    if (!live()) return;
    if (kind!==data.kind) throw new Error('文件格式已变更，请下载本地副本后重新打开。');
    const wasEditable=canEdit;
    metadata=data.attachment || metadata;
    if (metadata?.file_name) attachment.file_name = metadata.file_name;
    setAccess(data.can_edit===true,data.can_share===true);
    notifications.refresh(!data.unchanged && data.revision!==revision,focused);
    if (!wasEditable && canEdit) {
      session.rememberDraft(); await load(); return;
    }
    if (wasEditable && !canEdit) {
      mode='read';menus.update(mode,false,true);
      find.refresh();
      if (dirty) {
        el('stage').inert=true;
        notice('编辑权限已变更。请下载本地副本以保留修改。',['copy']); return;
      }
      await load(); return;
    }
    if (el('stage').inert && !dirty) {await load();return;}
    if (conflict || revision===data.revision || composing || (!canEdit && dirty)) return;
    let remote=data.content;
    if(!remote) {
      const temp=await importAttachment(data,document.createElement('div'),true,()=>{});
      if (!temp) return;
      try { remote=temp.getContent(); } finally { temp.destroy?.(); }
      if(sheetFile)importedSheetRevision=data.revision;
    }
    if (!live() || composing)return;
    const local=session.controller.getContent();
    const result=dirty ? merge(baseline,local,remote) : {content:remote,conflict:false};
    if (result.conflict) { setRemoteConflict({revision:data.revision,content:remote}); return; }
    if (!same(result.content,local)) session.controller.setContent(result.content);
    find.scheduleRefresh();
    baseline=remote; revision=data.revision; dirty=!same(result.content,baseline);sheetMore.ready?.();
    conflict=null; notice(); queueSave();
  }
  async function poll(focused=false) {
    if (!live() || leaving || operation || readRemote || !session.controller || document.hidden || composing) return;
    readRemote=getLatest(conflict?.revision || revision).then(data=>reconcile(data,focused));
    const syncWarning='同步暂时不可用';
    try {
      await readRemote;
      if(live() && el('notice').querySelector('span').textContent===syncWarning)notice();
    }
    catch(error) {
      if (!live())return;
      if ([401,403,404].includes(error?.status)) failed(error);
      else if (!dirty && el('notice').hidden) notice(syncWarning);
    } finally { readRemote=null; if(dirty && !operation && !conflict)queueSave(); }
  }
  async function save() {
    if (operation) return operation;
    if (!live() || !session.controller || !canEdit || conflict || !dirty || composing) return false;
    if (readRemote) {queueSave(); return false;}
    clearTimeout(session.autosave);
    const model=session.controller.getContent();
    operation=(async()=>{
      let saved=false;
      setSaveStatus('正在保存…','saving');
      try {
        const body={revision,content:model,file_base64:await base64(await session.controller.exportFile(model))};
        if(sheetFile && revision===importedSheetRevision){
          // An uploaded workbook has no saved model yet. Describe its original
          // tabs for the first save without posting a second copy of every cell.
          body.imported_sheets=baseline.order.map(id=>{
            const original=baseline.sheets[id],next=model.sheets[id];
            const edited=!!next && !same({...original,name:undefined},{...next,name:undefined});
            return {id,name:original.name,edited};
          });
        }
        if(aborted())return false;
        const result=await putRevision(body);
        if(!live())return false;
        baseline=model; revision=result.revision; needsRefresh=true;sheetMore.ready?.();
        dirty=!same(session.controller.getContent(),baseline); conflict=null; notice(); saved=true;
        const now=new Date();
        setSaveStatus('已保存 '+String(now.getHours()).padStart(2,'0')+':'+String(now.getMinutes()).padStart(2,'0'),'saved');
        return true;
      } catch(error) {
        if (!live())return false;
        if (error.status===409) {
          try { await reconcile(await getLatest()); }
          catch(syncError) { failed(syncError); }
        } else if (error.status===403) {
          // A write denial may still allow reading. Reconcile with the latest
          // access result before discarding an unsaved local edit.
          try {
            const latest=await getLatest();
            if(latest.can_edit===false)await reconcile(latest);
            else failed(error);
          } catch(accessError) {failed(accessError);}
        } else {
          failed(error);
        }
        return false;
      } finally {
        operation=null;
        if(live() && session.controller && !saved)refreshSaveStatus();
        if(live() && saved && dirty)queueSave();
      }
    })();
    return operation;
  }
  async function putRevision(body) {
    // Every attempt uses the same expected revision, so a replay cannot add a second version.
    for (let attempt=0; ; attempt++) {
      if (aborted()) throw new DOMException('请求已取消','AbortError');
      try { return await request(path,{method:'PUT',body,signal:abort.signal}); }
      catch(error) {
        if (error.status!==503 || attempt>=2 || aborted()) throw error;
        await new Promise(resolve=>setTimeout(resolve,1000*(attempt+1)));
      }
    }
  }
  async function load() {
    notice(); el('stage').setAttribute('aria-busy','true'); el('retry').disabled=true;
    try {
      const data=await getLatest(); if(!live())return;
      metadata=data.attachment || attachment;
      setAccess(data.can_edit===true,data.can_share===true);
      await setFactory(data.kind); if(!live())return;
      clearInterval(session.poll);session.controller?.destroy?.();session.controller=null;
      revision=data.revision; dirty=false; conflict=null;
      const controller=await importAttachment(data,el('stage'),!canEdit,changed);
      if(!live()){controller?.destroy?.();return;}
      session.controller=controller; baseline=controller.getContent();sheetMore.ready?.();
      importedSheetRevision=sheetFile && !data.content ? revision : undefined;
      if(information)information.visit();
      el('stage').inert=false;el('share').disabled=false;
      mode=canEdit?'edit':'read';menus.update(mode,canEdit,true);
      notifications.setReady(true);
      find.refresh();
      const draft=interruptedDrafts.get(draftKey);
      if(draft) {
        interruptedDrafts.delete(draftKey);
        const latest=baseline,latestRevision=revision;
        const recovered=draft.revision===revision ? {content:draft.content,conflict:false} : merge(draft.baseline,draft.content,latest);
        controller.setContent(recovered.content); dirty=!same(recovered.content,latest);
        if (!canEdit && dirty) notice('已找回切换前的修改。当前为只读，可下载你的副本。',['copy']);
        else if(recovered.conflict) {
          baseline=draft.baseline; revision=draft.revision;
          setRemoteConflict({content:latest,revision:latestRevision});
        } else if(dirty) { notice('已找回切换前的修改。'); queueSave(); }
      }
      refreshSaveStatus();
      session.poll=setInterval(()=>void poll(),6000);
    } catch(error) { failed(error,true); }
    finally { if(live()){el('stage').setAttribute('aria-busy','false');el('retry').disabled=false;} }
  }
  session.leave = async () => {
    if (leaving) return false;
    leaving=true;
    try {
      await session.controller?.flushReminders?.();
      if (readRemote) await readRemote.catch(()=>{});
      if (operation && !(await operation)) return false;
      while (dirty && canEdit && !conflict) {
        if (!(await save())) return false;
      }
      if (dirty && !(await openMacConfirm({title:'退出编辑？',message:'当前修改尚未保存。继续编辑可以保存或下载本地副本。',cancelText:'继续编辑',confirmText:'放弃修改并退出',tone:'danger'}))) return false;
      closeSession(session); if (needsRefresh && current()) void options.refresh(); return true;
    } finally {leaving=false;}
  };
  el('back').onclick=()=>void session.leave();
  el('retry').onclick=()=>void (session.controller ? save() : load());
  el('preview').onclick=async()=>{ if(await session.leave() && current()) await options.preview(); };
  function currentFile() {
    if(!dirty && options.readFile)return options.readFile(attachment.id,abort.signal);
    return session.controller.exportFile(session.controller.getContent());
  }
  async function duplicate(){
    const item=el('duplicate');
    if(!canEdit || item.disabled || el('more').disabled || !options.uploadDocumentFile)return;
    item.disabled=true;
    try {
      const extension=sheetFile?'.xlsx':'.docx';
      const input=await openMacPrompt({title:'创建副本',label:'副本名称',defaultValue:attachment.file_name.slice(0,-extension.length)+' - 副本',
        validate:name=>name.trim() && !/[\\/:*?"<>|\p{Cc}]/u.test(name)?'':'请输入有效的文件名'});
      if(!input?.trim() || !live() || !canEdit)return;
      const name=input.trim(),file=await currentFile();
      if(!live() || !canEdit)return;
      await options.uploadDocumentFile(new File([file],name.toLowerCase().endsWith(extension)?name:name+extension,{type:file.type}));
      if(live())notice('副本已保存到当前文件夹');
    } catch(error) {if(live())notice(error.message || '创建副本失败，请重试');}
    finally {item.disabled=false;}
  }
  function showInfo(){
    if(el('more').disabled)return;
    information.open();
  }
  async function blockAction(action,block) {
    const id=block?.dataset.blockId;
    if(!id || !live() || el('stage').inert || !el('stage').contains(block))return;
    if(action==='translate')return word.translateBlock(id);
    if(action==='template'){
      if(!options.library?.state().canTemplate)throw new Error('没有保存模板的权限');
      const content=session.controller.blockContent(block);
      const title=[...block.innerText.trim().replace(/[\\/:*?"<>|\p{Cc}]/gu,' ')].slice(0,40).join('').trim() || '段落';
      return options.library.run('template',()=>{
        if(!live() || !session.controller || el('stage').inert)throw new Error('文档已关闭或无访问权限');
        return session.controller.exportFile(content);
      },title+'.docx');
    }
    if(action!=='share' && action!=='link')return;
    await savedRevision();
    if(!live() || !el('stage').querySelector(`[data-block-id="${CSS.escape(id)}"]`))throw new Error('段落已移除');
    const url=new URL(options.shareURL);
    url.searchParams.set('block',id);
    if(action==='share')return share(el('share'),url.href);
    const field=document.createElement('input');
    const settings=await request(path.replace(/\/editor$/,'/share-link'),{cache:'no-store',signal:abort.signal});
    if(!live())return;
    field.readOnly=true;field.value=documentLinkURL(url.href,settings);field.tabIndex=-1;
    field.style.cssText='position:fixed;opacity:0;pointer-events:none;width:1px;height:1px';
    dialog.append(field);
    try{
      await copyShareLink(field);
      if(live())notice('已复制段落链接');
    }catch{
      if(live())await share(el('share'),url.href);
    }finally{
      field.remove();
    }
  }
  async function share(trigger,shareURL=options.shareURL) {
    try {
      const {openDocumentCollaborators}=await sharePanel();
      if(live() && !el('share').disabled && !document.querySelector('dialog.document-collaborators[open]')) {
        openDocumentCollaborators({path:collaboratorsPath,linkPath:path.replace(/\/editor$/,'/share-link'),collaboratorPreview,
          canManage:canShare,canEdit,shareURL,paragraph:shareURL!==options.shareURL,initialView:trigger===el('more')?'members':'share',
          onOwnerChanged:()=>{if(live())needsRefresh=true;},request,trigger,signal:abort.signal});
      }
    } catch {if(live())notice('分享面板加载失败，请重试');}
  }
  el('share').addEventListener('pointerenter',()=>{void sharePanel();},{once:true});
  el('share').onclick=()=>void share(el('share'));
  el('copy').onclick=async()=>{
    try {
      const file=await session.controller.exportFile(session.controller.getContent());
      if (live()) options.download(file,attachment.file_name.replace(/(\.[^.]+)$/,'-我的副本$1'));
    } catch(error) { if(live()) el('notice').querySelector('span').textContent=error.message || '副本下载失败，请重试。'; }
  };
  async function resolveConflict(keepMine) {
    if (!conflict || !(await openMacConfirm({title:keepMine?'保留我的修改？':'采用最新版本？',
      message:keepMine?'发生冲突的部分将采用你的修改。其他可合并的内容会一起保存。':'这会用服务器上的内容替换编辑器中的本地修改。',
      confirmText:keepMine?'保留我的修改':'采用最新版本'})) || !live() || !conflict)return;
    const remote=conflict;
    const content=keepMine?merge(baseline,session.controller.getContent(),remote.content).content:remote.content;
    session.controller.setContent(content); baseline=remote.content; revision=remote.revision; conflict=null; dirty=!same(content,baseline);
    find.refresh();
    notice();if (dirty) await save();
  }
  el('remote').onclick=()=>void resolveConflict(false); el('local').onclick=()=>void resolveConflict(true);
  dialog.oncancel=e=>{e.preventDefault();if(!find.close())void session.leave();};
  dialog.addEventListener('compositionstart',()=>{composing=true;});
  dialog.addEventListener('compositionend',()=>{composing=false;queueSave();});
  dialog.onkeydown=e=>{
    if (!(e.ctrlKey || e.metaKey) || e.isComposing || e.altKey) return;
    const key = e.key.toLowerCase();
    if (key === 's') { e.preventDefault(); void save(); }
    if ((key === 'f' || key === 'h') && session.controller) {
      e.preventDefault();
      const button=dialog.querySelector('[data-sheet-find]');
      find.open(key === 'h', button || undefined);
    }
  };
  window.addEventListener('beforeunload', event => {
    if (!dirty || document.getElementById('sessionExpiredNotice')?.hidden === false) return;
    event.preventDefault();
    event.returnValue = '';
  }, {signal:abort.signal});
  window.addEventListener('focus',()=>void poll(true),{signal:abort.signal});
  document.body.append(dialog);dialog.showModal(); el('back').focus(); await load();
}
