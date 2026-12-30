import { createSheetDialog } from './mac-dialog.js?v=4';

const maxShortcutBytes = 64 * 1024;
const feishuHost = /(^|\.)feishu\.cn\.?$/;
export const feishuImportUpgradeMessage = '当前后端尚未更新，暂不支持飞书导入。请联系管理员更新并重启后端服务，再点击文件重试，无需重新上传。';
const documentTypes = new Map([
  ['docx', '文档'], ['docs', '文档'], ['doc', '文档'], ['sheets', '表格'], ['base', '多维表格'],
  ['wiki', '知识库'], ['slides', '幻灯片'], ['mindnotes', '思维笔记'], ['file', '文件'],
]);

// Only read the web address. Other shell shortcut properties are not commands
// or resources for the browser to load.
export async function readInternetShortcut(blob) {
  if (blob.size > maxShortcutBytes) throw new Error('快捷方式过大，无法读取链接。');
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const encoding = (bytes[0] === 0xfe && bytes[1] === 0xff) || bytes[0] === 0 ? 'utf-16be'
    : (bytes[0] === 0xff && bytes[1] === 0xfe) || bytes[1] === 0 ? 'utf-16le' : 'utf-8';
  const text = new TextDecoder(encoding).decode(bytes);
  let inShortcut = false;
  let address = '';
  for (const raw of text.split(/[\r\n]+/)) {
    const line = raw.trim();
    if (line.startsWith('[')) {
      inShortcut = /^\[InternetShortcut\]$/i.test(line);
      continue;
    }
    const field = inShortcut && /^URL\s*=\s*(.+)$/i.exec(line);
    if (field) {
      address = field[1];
      break;
    }
  }
  if (!address) throw new Error('未找到网页地址，请检查快捷方式或重新上传。');
  let url;
  if (/^https?:\/\//i.test(address) && !/[\u0000-\u001f\u007f\\\ufffd]/.test(address)) {
    try { url = new URL(address); } catch { /* Invalid web address. */ }
  }
  if (!url || url.username || url.password) throw new Error('链接无效，仅支持不含登录信息的 HTTP 或 HTTPS 地址。');
  const cloud = url.protocol === 'https:' && !url.port;
  const provider = cloud && feishuHost.test(url.hostname) ? '飞书'
    : cloud && /(^|\.)larksuite\.com$/.test(url.hostname) ? 'Lark' : '';
  const type = documentTypes.get(url.pathname.split('/')[1].toLowerCase()) || '云文档';
  return {href: url.href, host: url.host, provider, type};
}

export async function savedAsFeishuShortcut(file, result) {
  if (!/\.url$/i.test(result?.attachment?.file_name) || !/\.url$/i.test(file.name)) return false;
  try { return (await readInternetShortcut(file)).provider === '飞书'; }
  catch { return false; } // Generic and invalid shortcuts still use the ordinary preview.
}

const shortcutExplanation = '飞书下载文件夹时，.url 快捷方式只保存网址，不含文档正文或表格数据。';
const officeDownload = '在飞书中逐个打开原文件，点击「… → 下载为」，选择 Word（.docx）或 Excel（.xlsx）。';
const batchWideErrors = new Set(['feishu_export_scope', 'feishu_not_configured', 'feishu_import_forbidden', 'feishu_auth_failed']);

function feishuFailureCode(error) {
  const code = error.data?.code;
  if (typeof code === 'string' && code.startsWith('feishu_')) return code;
  // Previous servers used the same message for application and individual file permissions.
  if (error.message?.startsWith('请为飞书应用开通云文档导出权限，并授权该应用读取和导出此文档')) return 'legacy_access';
  return '';
}

export function createFeishuImportBatch() {
  const groups = new Map();
  const retryFiles = [];
  let blocked, wikiBlocked;
  return {
    groups, retryFiles,
    record(file, error) {
      if (!/\.url$/i.test(file.name)) return false;
      const code = feishuFailureCode(error);
      if (!code) return false;
      const reason = error.message || '飞书导入失败，请稍后重试';
      if (!groups.has(reason)) groups.set(reason, {reason, names: [], skipped: 0});
      const group = groups.get(reason);
      group.names.push(file.name);
      retryFiles.push(file);
      if (batchWideErrors.has(code)) blocked = group;
      if (code === 'feishu_wiki_scope') wikiBlocked = group;
      return true;
    },
    async skip(file) {
      if (!(blocked || wikiBlocked) || !/\.url$/i.test(file.name)) return false;
      let link;
      try { link = await readInternetShortcut(file); }
      catch { return false; }
      if (link.provider !== '飞书') return false;
      const route = /^\/(docx?|docs|sheets|base|wiki)\/[a-z0-9_-]{1,27}(?:\/|$)/i.exec(new URL(link.href).pathname);
      if (!route) return false;
      const group = blocked || (route[1].toLowerCase() === 'wiki' && wikiBlocked);
      if (!group) return false;
      group.names.push(file.name);
      retryFiles.push(file);
      group.skipped++;
      return true;
    },
  };
}

export function showFeishuImportReport({groups, summary, chooseOffice, retry}) {
  const count = groups.reduce((total, group) => total + group.names.length, 0);
  const title = `${count} 个飞书快捷方式未导入`;
  const {dialog, body, footer, closeBtn} = createSheetDialog(document, {
    kind: 'feishu-import', title, message: [summary, shortcutExplanation].filter(Boolean).join('\n'),
  });
  closeBtn.onclick = () => dialog.close();
  dialog.addEventListener('close', () => dialog.remove(), {once: true});
  for (const {reason, names, skipped} of groups) {
    const details = document.createElement('details');
    const label = document.createElement('summary');
    label.textContent = names.length + ' 个文件' + (skipped ? `（其中 ${skipped} 个已跳过）` : '') + ' · ' + reason;
    const list = document.createElement('ul');
    for (const name of names) {
      const item = document.createElement('li');
      item.textContent = name;
      list.append(item);
    }
    details.append(label, list);
    body.append(details);
  }
  const hint = document.createElement('p');
  hint.className = 'mac-sheet-message';
  hint.textContent = '直接上传原件无需飞书应用授权。' + officeDownload;
  body.append(hint);
  for (const [label, action, style] of [['重试未导入项', retry, 'ghost-button'], ['选择 Word 或 Excel 文件', chooseOffice, 'primary-button']]) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = style;
    button.textContent = label;
    button.onclick = () => {
      dialog.close();
      action();
    };
    footer.append(button);
  }
  document.body.append(dialog);
  dialog.showModal();
}

export async function openDocumentShortcut({attachment, title, read, download, update, current, autoImport, importFeishu, openImported}) {
  const {dialog, form, body, footer, closeBtn} = createSheetDialog(document, {kind:'shortcut', title});
  form.onsubmit = event => event.preventDefault();
  dialog.id = 'documentShortcutPreview';
  dialog.dataset.fileId = String(attachment.id);
  closeBtn.onclick = () => dialog.close();
  dialog.addEventListener('close', () => dialog.remove(), {once:true});
  body.setAttribute('role', 'status');
  body.textContent = '正在读取链接…';
  footer.innerHTML = '<button type="button" class="ghost-button" data-preview-download>下载原文件</button><button type="button" class="ghost-button" data-preview-update>上传更新</button>';
  footer.querySelector('[data-preview-download]').onclick = download;
  const updateButton = footer.querySelector('[data-preview-update]');
  updateButton.hidden = !attachment.access?.can_edit;
  updateButton.onclick = update;
  document.body.append(dialog);
  dialog.showModal();
  try {
    if (attachment.file_size > maxShortcutBytes) throw new Error('快捷方式过大，无法读取链接。');
    const {href, host, provider, type} = await readInternetShortcut(await read());
    if (!dialog.open || !current()) return;
    if (provider === '飞书') {
      if (!importFeishu) {
        body.textContent = '这是飞书快捷方式，请联系上传者导入内容后再打开。';
        return;
      }
      body.textContent = '导入后可在本系统打开和编辑，修改不会同步到飞书。';
      updateButton.title = '也可选择已导出的 DOCX 文档或 XLSX 表格';
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'primary-button';
      button.textContent = '导入并打开';
      footer.append(button);
      const startImport = async () => {
        if (button.disabled || !dialog.open || !current()) return;
        button.disabled = updateButton.disabled = true;
        body.textContent = '正在导入飞书' + type + '，完成后将在本系统打开…';
        try {
          const file = await importFeishu();
          if (!dialog.open || !current()) return;
          dialog.close();
          await openImported(file);
        } catch (error) {
          if (!dialog.open || !current()) return;
          const missingRoute = error.status === 404 && /^document route not found$/i.test(error.message?.trim());
          body.textContent = missingRoute ? feishuImportUpgradeMessage : error.message || '飞书文件导入失败，请重试。';
          if (feishuFailureCode(error) && !updateButton.hidden) {
            const hint = document.createElement('p');
            hint.className = 'mac-sheet-submessage';
            hint.textContent = shortcutExplanation + officeDownload + '然后点击「上传更新」替换此快捷方式。';
            body.append(hint);
          }
          button.disabled = updateButton.disabled = false;
          button.textContent = '重新导入';
        }
      };
      button.onclick = startImport;
      // A shared link can open this preview, but only the uploader's own action
      // may replace a shortcut with an editable copy.
      if (autoImport) await startImport();
      return;
    }
    if (feishuHost.test(new URL(href).hostname)) {
      throw new Error('请使用飞书 HTTPS 文档链接，并重新上传。');
    }
    const source = document.createElement('strong');
    source.textContent = (provider ? provider + type : '外部网页') + ' · ' + host;
    const field = document.createElement('input');
    field.className = 'mac-sheet-input mac-sheet-input--readonly';
    field.setAttribute('aria-label', '链接地址');
    field.readOnly = true;
    field.value = href;
    field.onclick = () => field.select();
    const note = document.createElement('p');
    note.className = 'mac-sheet-submessage';
    const format = type === '文档' ? 'Word（.docx）' : 'Excel（.xlsx）';
    note.textContent = provider
      ? '此快捷方式仅保存链接，访问权限由' + provider + '管理。'
        + (['文档','表格','多维表格'].includes(type) ? '如需在本平台编辑，请单独导出 ' + format + ' 文件后上传。' : '')
      : '即将在新标签页中访问外部网站，请先核对网址。';
    body.replaceChildren(source, field, note);
    const copy = document.createElement('button');
    copy.type = 'button';
    copy.className = 'ghost-button';
    copy.textContent = '复制链接';
    copy.onclick = async () => {
      try {
        await navigator.clipboard.writeText(href);
        copy.textContent = '已复制';
      } catch {
        field.select();
        note.textContent = '链接已选中，请手动复制。';
      }
    };
    const open = document.createElement('a');
    open.className = 'primary-button';
    open.href = href;
    open.target = '_blank';
    open.rel = 'noopener noreferrer';
    open.textContent = provider ? '在' + provider + '打开' : '打开网页';
    footer.append(copy, open);
  } catch (error) {
    if (dialog.open && current()) body.textContent = error.message || '读取快捷方式失败，请重试。';
  }
}
