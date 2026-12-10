import {createSheetDialog} from './mac-dialog.js?v=2';

const limit = 1000;

export function promptVersionName(fileTitle, number, signal) {
  if (signal.aborted) return Promise.resolve(null);
  const time = new Date().toTimeString().slice(0, 5);
  const previousFocus = document.activeElement;
  const {dialog, form, body, footer, closeBtn} = createSheetDialog(document, {
    kind: 'sheet-version',
    title: `保存 今天 ${time} 的文档版本`
  });
  const fieldID = dialog.getAttribute('aria-labelledby') + '-name';
  const label = document.createElement('label');
  label.className = 'mac-sheet-field-label';
  label.htmlFor = fieldID;
  label.textContent = '版本名称';
  const field = document.createElement('div');
  field.className = 'sheet-version-name';
  const input = document.createElement('input');
  input.id = fieldID;
  input.className = 'mac-sheet-input';
  input.type = 'text';
  input.value = `${fileTitle} 第 ${number} 版`;
  const counter = document.createElement('span');
  counter.id = fieldID + '-count';
  input.setAttribute('aria-describedby', counter.id);
  field.append(input, counter);
  body.append(label, field);

  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.className = 'ghost-button mac-sheet-cancel';
  cancel.textContent = '取消';
  const confirm = document.createElement('button');
  confirm.type = 'submit';
  confirm.className = 'primary-button mac-sheet-confirm';
  confirm.textContent = '确定';
  footer.append(cancel, confirm);

  function update(event) {
    const characters = Array.from(input.value);
    let length = characters.length;
    if (!event?.isComposing && length > limit) {
      input.value = characters.slice(0, limit).join('');
      length = limit;
    }
    counter.textContent = length + '/' + limit;
    confirm.disabled = !input.value.trim() || length > limit;
  }
  input.addEventListener('input', update);
  input.addEventListener('compositionend', update);
  update();
  const dismiss = () => dialog.close();
  cancel.onclick = closeBtn.onclick = dismiss;
  form.addEventListener('submit', event => {
    event.preventDefault();
    if (!confirm.disabled) dialog.close('confirm');
  });
  return new Promise(resolve => {
    dialog.addEventListener('close', () => {
      signal.removeEventListener('abort', dismiss);
      dialog.remove();
      if (previousFocus?.isConnected) previousFocus.focus({preventScroll: true});
      resolve(dialog.returnValue === 'confirm' ? input.value.trim() : null);
    }, {once: true});
    signal.addEventListener('abort', dismiss, {once: true});
    document.body.append(dialog);
    dialog.showModal();
    input.focus();
    input.select();
  });
}
