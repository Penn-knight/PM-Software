// Unified macOS Flat Sheet dialogs replacing all native browser confirm()/prompt() popups.
import { flashButtonConfirmation } from './d3motion.js?v=2';

function canUseNativeDialog(doc = globalThis.document) {
  return Boolean(doc && typeof doc.createElement === 'function' && typeof doc.body?.append === 'function'
    && typeof doc.createElement('dialog')?.showModal === 'function');
}

export function createSheetDialog(doc, { kind = 'confirm', title = '', message = '', tone = 'default' }) {
  doc.querySelector('[data-mac-sheet-dialog]')?.close('cancel');
  const dialog = doc.createElement('dialog');
  dialog.className = `mac-sheet-dialog mac-sheet-dialog--${kind} mac-sheet-dialog--${tone}`;
  dialog.dataset.macSheetDialog = kind;
  dialog.setAttribute('aria-modal', 'true');
  const headingID = `macSheetTitle-${Math.random().toString(36).slice(2, 8)}`;
  dialog.setAttribute('aria-labelledby', headingID);
  // Stop keydown bubbling so underlying detail drawers don't react to Esc/Tab/Enter.
  dialog.addEventListener('keydown', event => event.stopPropagation());

  const form = doc.createElement('form');
  form.className = 'mac-sheet-form';
  form.noValidate = true;

  const header = doc.createElement('header');
  header.className = 'mac-sheet-header';
  const heading = doc.createElement('h2');
  heading.id = headingID;
  heading.textContent = title;
  const closeBtn = doc.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'mac-sheet-close';
  closeBtn.setAttribute('aria-label', '关闭');
  closeBtn.textContent = '×';
  header.append(heading, closeBtn);

  const body = doc.createElement('div');
  body.className = 'mac-sheet-body';
  if (message) {
    const lines = String(message).split('\n').filter(Boolean);
    lines.forEach((line, index) => {
      const p = doc.createElement('p');
      p.className = index === 0 ? 'mac-sheet-message' : 'mac-sheet-submessage';
      p.textContent = line;
      body.append(p);
    });
  }

  const footer = doc.createElement('footer');
  footer.className = 'mac-sheet-footer';

  form.append(header, body, footer);
  dialog.append(form);
  return { dialog, form, body, footer, closeBtn };
}

export function openMacConfirm({
  title = '确认操作',
  message = '',
  confirmText = '确认',
  cancelText = '取消',
  tone = 'default',
  signal,
  doc = globalThis.document,
} = {}) {
  if (signal?.aborted) return Promise.resolve(false);
  if (!canUseNativeDialog(doc)) {
    return Promise.resolve(typeof globalThis.confirm === 'function' ? Boolean(globalThis.confirm(message || title)) : false);
  }
  const returnFocus = doc.activeElement;
  const { dialog, form, footer, closeBtn } = createSheetDialog(doc, { kind: 'confirm', title, message, tone });

  const cancelBtn = doc.createElement('button');
  cancelBtn.type = 'button';
  cancelBtn.className = 'ghost-button mac-sheet-cancel';
  cancelBtn.textContent = cancelText;

  const confirmBtn = doc.createElement('button');
  confirmBtn.type = 'submit';
  confirmBtn.className = tone === 'danger' ? 'danger-button mac-sheet-confirm' : 'primary-button mac-sheet-confirm';
  confirmBtn.textContent = confirmText;

  footer.append(cancelBtn, confirmBtn);

  const cancel = () => dialog.close('cancel');
  closeBtn.onclick = cancel;
  cancelBtn.onclick = cancel;
  dialog.addEventListener('click', event => {
    if (event.target === dialog) cancel();
  });
  form.onsubmit = event => {
    event.preventDefault();
    dialog.close('confirm');
  };

  return new Promise(resolve => {
    dialog.addEventListener('close', () => {
      signal?.removeEventListener('abort', cancel);
      const confirmed = !signal?.aborted && dialog.returnValue === 'confirm';
      dialog.remove();
      if (returnFocus?.isConnected) returnFocus.focus({ preventScroll: true });
      resolve(confirmed);
    }, { once: true });
    signal?.addEventListener('abort', cancel, { once: true });
    doc.body.append(dialog);
    dialog.showModal();
    (tone === 'danger' ? cancelBtn : confirmBtn).focus({ preventScroll: true });
  });
}

export function openMacPrompt({
  title = '请输入',
  message = '',
  label = '',
  defaultValue = '',
  inputType = 'text',
  placeholder = '',
  confirmText = '确定',
  cancelText = '取消',
  validate = null,
  doc = globalThis.document,
} = {}) {
  if (!canUseNativeDialog(doc)) {
    return Promise.resolve(typeof globalThis.prompt === 'function' ? globalThis.prompt(message || title, defaultValue) : null);
  }
  const returnFocus = doc.activeElement;
  const { dialog, form, body, footer, closeBtn } = createSheetDialog(doc, { kind: 'prompt', title, message, tone: 'default' });

  const field = doc.createElement('div');
  field.className = 'mac-sheet-field';
  const fieldID=dialog.getAttribute('aria-labelledby')+'-input';
  if (label) {
    const lbl = doc.createElement('label');
    lbl.className = 'mac-sheet-field-label';
    lbl.htmlFor=fieldID;
    lbl.textContent = label;
    field.append(lbl);
  }
  const input = doc.createElement('input');
  input.type = inputType;
  input.id=fieldID;
  input.className = 'mac-sheet-input';
  input.value = String(defaultValue ?? '');
  if (placeholder) input.placeholder = placeholder;
  field.append(input);

  const errorEl = doc.createElement('p');
  errorEl.className = 'mac-sheet-error';
  errorEl.setAttribute('role', 'alert');
  errorEl.hidden = true;
  field.append(errorEl);
  body.append(field);

  const cancelBtn = doc.createElement('button');
  cancelBtn.type = 'button';
  cancelBtn.className = 'ghost-button mac-sheet-cancel';
  cancelBtn.textContent = cancelText;

  const confirmBtn = doc.createElement('button');
  confirmBtn.type = 'submit';
  confirmBtn.className = 'primary-button mac-sheet-confirm';
  confirmBtn.textContent = confirmText;

  footer.append(cancelBtn, confirmBtn);

  let submittedValue = null;
  const cancel = () => dialog.close('cancel');
  closeBtn.onclick = cancel;
  cancelBtn.onclick = cancel;
  dialog.addEventListener('click', event => {
    if (event.target === dialog) cancel();
  });
  input.addEventListener('input', () => {
    if (!errorEl.hidden) errorEl.hidden = true;
  });
  form.onsubmit = event => {
    event.preventDefault();
    const raw = input.value;
    if (typeof validate === 'function') {
      const err = validate(raw);
      if (err) {
        errorEl.textContent = String(err);
        errorEl.hidden = false;
        input.focus();
        return;
      }
    }
    submittedValue = raw;
    dialog.close('confirm');
  };

  return new Promise(resolve => {
    dialog.addEventListener('close', () => {
      const confirmed = dialog.returnValue === 'confirm';
      dialog.remove();
      if (returnFocus?.isConnected) returnFocus.focus({ preventScroll: true });
      resolve(confirmed ? submittedValue : null);
    }, { once: true });
    doc.body.append(dialog);
    dialog.showModal();
    input.focus();
    input.select();
  });
}

export function openMacCopyLink({
  title = '复制链接',
  message = '',
  url = '',
  confirmText = '复制链接',
  cancelText = '关闭',
  doc = globalThis.document,
} = {}) {
  if (!url) return Promise.resolve(false);
  if (!canUseNativeDialog(doc)) {
    if (typeof globalThis.prompt === 'function') globalThis.prompt(message || title, url);
    return Promise.resolve(false);
  }
  const returnFocus = doc.activeElement;
  const { dialog, form, body, footer, closeBtn } = createSheetDialog(doc, { kind: 'copy', title, message, tone: 'default' });

  const field = doc.createElement('div');
  field.className = 'mac-sheet-field';
  const input = doc.createElement('input');
  input.type = 'text';
  input.readOnly = true;
  input.className = 'mac-sheet-input mac-sheet-input--readonly';
  input.value = String(url);
  field.append(input);

  const statusEl = doc.createElement('p');
  statusEl.className = 'mac-sheet-status';
  statusEl.setAttribute('role', 'status');
  statusEl.hidden = true;
  field.append(statusEl);
  body.append(field);

  const cancelBtn = doc.createElement('button');
  cancelBtn.type = 'button';
  cancelBtn.className = 'ghost-button mac-sheet-cancel';
  cancelBtn.textContent = cancelText;

  const confirmBtn = doc.createElement('button');
  confirmBtn.type = 'submit';
  confirmBtn.className = 'primary-button mac-sheet-confirm';
  confirmBtn.textContent = confirmText;

  footer.append(cancelBtn, confirmBtn);

  const cancel = () => dialog.close('cancel');
  closeBtn.onclick = cancel;
  cancelBtn.onclick = cancel;
  dialog.addEventListener('click', event => {
    if (event.target === dialog) cancel();
  });
  form.onsubmit = async event => {
    event.preventDefault();
    confirmBtn.disabled = true;
    statusEl.hidden = true;
    const finishCopied = async () => {
      flashButtonConfirmation(confirmBtn, { doneLabel: '已复制 ✓', defaultLabel: confirmText, holdMs: 600 });
      if (confirmBtn.classList && doc.defaultView) {
        await new Promise(resolve => setTimeout(resolve, 440));
      }
      if (dialog.open) dialog.close('copied');
    };
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(input.value);
      } else {
        input.focus();
        input.select();
        if (!doc.execCommand('copy')) throw new Error('自动复制失败，请选中链接按 Ctrl+C 复制');
      }
      await finishCopied();
    } catch {
      input.focus();
      input.select();
      let copied = false;
      try { copied = Boolean(doc.execCommand('copy')); } catch { copied = false; }
      if (copied) {
        await finishCopied();
      } else {
        statusEl.textContent = '请按 Ctrl+C / ⌘C 复制上方链接';
        statusEl.hidden = false;
      }
    } finally {
      confirmBtn.disabled = false;
    }
  };

  return new Promise(resolve => {
    dialog.addEventListener('close', () => {
      const copied = dialog.returnValue === 'copied';
      dialog.remove();
      if (returnFocus?.isConnected) returnFocus.focus({ preventScroll: true });
      resolve(copied);
    }, { once: true });
    doc.body.append(dialog);
    dialog.showModal();
    input.focus();
    input.select();
  });
}
