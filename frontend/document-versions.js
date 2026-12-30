import {openMacConfirm} from './mac-dialog.js?v=4';

export async function downloadDocumentVersion(path, fileName, bearer) {
  const response = await fetch(path, {headers: {Authorization: 'Bearer ' + bearer}, cache: 'no-store'});
  if (!response.ok) throw new Error('历史文件下载失败，请刷新后重试');
  const url = URL.createObjectURL(await response.blob());
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function openDocumentVersions({projectID, attachmentID, fileName, request, download, canRestore = false, trigger, onRestore}) {
  const path = `/api/v1/projects/${Number(projectID)}/documents/${Number(attachmentID)}/versions`;
  const dialog = document.createElement('dialog');
  dialog.className = 'mac-sheet-dialog document-versions';
  dialog.setAttribute('aria-label', '历史版本');
  dialog.innerHTML = '<header class="mac-sheet-header"><h2>历史版本</h2><button type="button" class="mac-sheet-close" aria-label="关闭">×</button></header><div class="mac-sheet-body"><p class="mac-sheet-message"></p><ol></ol><p class="mac-sheet-submessage" role="status"></p><button class="ghost-button" type="button" data-more hidden>加载更早版本</button></div>';
  dialog.querySelector('.mac-sheet-message').textContent = fileName;
  const list = dialog.querySelector('ol');
  const message = dialog.querySelector('[role="status"]');
  const more = dialog.querySelector('[data-more]');
  let before = 0;
  let revision = '';
  let busy = false;
  const controller = new AbortController();

  function button(text, action) {
    const node = document.createElement('button');
    node.type = 'button';
    node.className = 'link-button';
    node.textContent = text;
    node.onclick = async () => {
      if (busy) return;
      busy = node.disabled = true;
      message.textContent = '';
      try { await action(); }
      catch (error) { if (dialog.open) message.textContent = error.message || '操作失败，请重试'; }
      finally { busy = node.disabled = false; }
    };
    return node;
  }
  async function load() {
    more.disabled = true;
    message.textContent = '正在读取历史版本…';
    try {
      const data = await request(path + (before ? '?before=' + before : ''), {cache: 'no-store', signal: controller.signal});
      if (!dialog.open) return;
      if (!before) revision = data.revision;
      for (const version of data.versions) {
        const row = document.createElement('li');
        const time = document.createElement('time');
        time.dateTime = version.archived_at;
        time.textContent = new Date(version.archived_at).toLocaleString('zh-CN', {hour12: false});
        const resource = path + '/' + version.id;
        const originalShortcut = /\.url$/i.test(version.file_name) && /\.(?:docx|xlsx)$/i.test(fileName);
        if (version.label || originalShortcut) {
          const name=document.createElement('strong');
          name.textContent=version.label || '原始快捷方式';
          row.append(name);
        }
        row.append(time, button('下载', () => download(resource + '/download', version.file_name)));
        if (canRestore && data.can_restore && !originalShortcut) {
          row.append(button('恢复', async () => {
            if (!await openMacConfirm({title: '恢复这个版本？', message: '当前内容将保留在历史版本中。', confirmText: '恢复版本'})) return;
            await request(resource + '/restore', {method: 'POST', body: {revision}});
            dialog.close();
            await onRestore?.();
          }));
        }
        list.append(row);
      }
      before = data.before;
      more.hidden = !before;
      message.textContent = list.children.length ? '' : '尚无历史版本。首次修改保存后，可在这里找回原件。';
    } catch (error) {
      if (dialog.open) {
        message.textContent = error.message || '读取历史版本失败';
        more.hidden = false;
        more.textContent = '重试';
      }
    } finally { more.disabled = false; }
  }
  more.onclick = () => { more.textContent = '加载更早版本'; void load(); };
  dialog.querySelector('[aria-label="关闭"]').onclick = () => dialog.close();
  dialog.addEventListener('close', () => {
    controller.abort();
    dialog.remove();
    if (trigger?.isConnected) trigger.focus({preventScroll: true});
  }, {once: true});
  document.body.append(dialog);
  dialog.showModal();
  void load();
}
