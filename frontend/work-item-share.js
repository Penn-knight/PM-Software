import { flashButtonConfirmation } from './d3motion.js?v=2';

// Only a work-item identity belongs in a share URL, never auth or UI parameters.
export function workItemShareURL(href, kind, id) {
  if (!['task', 'bug'].includes(kind) || !Number.isSafeInteger(Number(id)) || Number(id) <= 0) return '';
  const url = new URL('/', href);
  url.searchParams.set(kind, String(Number(id)));
  return url.href;
}

export async function copyShareLink(input, clipboard = navigator.clipboard) {
  if (clipboard?.writeText) {
    try { await clipboard.writeText(input.value); return; }
    catch { /* HTTP deployments and denied clipboard access use selection copying. */ }
  }
  input.focus();
  input.select();
  if (!document.execCommand('copy')) throw new Error('自动复制失败，请选中链接手动复制后关闭。');
}

export function openWorkItemShare(label, url) {
  if (!url) return Promise.resolve(false);
  document.querySelector('[data-work-item-share]')?.close();
  const returnFocus = document.activeElement;
  const dialog = document.createElement('dialog');
  dialog.className = 'work-item-share-dialog';
  dialog.dataset.workItemShare = '';
  dialog.setAttribute('aria-labelledby', 'workItemShareHeading');
  // Underlying detail drawers also listen for Escape/Tab; the top modal owns them.
  dialog.addEventListener('keydown', event => event.stopPropagation());
  dialog.innerHTML = '<form><header><h2 id="workItemShareHeading"></h2></header><div class="work-item-share-body"><label for="workItemShareLink">分享链接</label><input id="workItemShareLink" readonly><p role="status" hidden></p></div><footer><button type="button" class="ghost-button" data-share-cancel>取消</button><button type="submit" class="primary-button" data-share-confirm>复制链接</button></footer></form>';
  dialog.querySelector('h2').textContent = `分享${label}`;
  const input = dialog.querySelector('input');
  input.value = url;
  const confirm = dialog.querySelector('[data-share-confirm]');
  const error = dialog.querySelector('[role="status"]');
  let copying = false;
  dialog.querySelector('[data-share-cancel]').onclick = () => { if (!copying) dialog.close(); };
  dialog.addEventListener('cancel', event => { if (copying) event.preventDefault(); });
  dialog.querySelector('form').onsubmit = async event => {
    event.preventDefault();
    if (copying) return;
    copying = true;
    confirm.disabled = true;
    error.hidden = true;
    try {
      await copyShareLink(input);
      flashButtonConfirmation(confirm, { doneLabel: '已复制 ✓', defaultLabel: '复制链接', holdMs: 600 });
      await new Promise(resolve => setTimeout(resolve, 440));
      if (dialog.open) dialog.close('copied');
    } catch (failure) {
      error.textContent = failure.message;
      error.hidden = false;
    } finally {
      copying = false;
      confirm.disabled = false;
    }
  };
  return new Promise(resolve => {
    dialog.addEventListener('close', () => {
      const copied = dialog.returnValue === 'copied';
      dialog.remove();
      if (returnFocus?.isConnected) returnFocus.focus();
      resolve(copied);
    }, {once: true});
    document.body.append(dialog);
    dialog.showModal();
    input.focus();
    input.select();
  });
}
