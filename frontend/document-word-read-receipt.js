export function createReadReceipt() {
  const receiptID = [...crypto.getRandomValues(new Uint8Array(16))].map(byte => byte.toString(16).padStart(2, '0')).join('');
  return {type:'信息收集', mode:'read', title:'标为已读', receiptID};
}

export function renderReadReceipt(block) {
  const mark = document.createElement('button');
  mark.type = 'button';
  mark.dataset.markRead = '';
  mark.textContent = '标为已读';
  const status = document.createElement('div');
  status.className = 'word-mark-read-status';
  status.setAttribute('role', 'status');
  status.textContent = '暂无人参与';
  block.classList.add('word-mark-read');
  block.replaceChildren(mark, status);
}

export function mountReadReceipts({page, teamContext, signal}) {
  const seen = new WeakSet();
  const updateID = new WeakMap();
  async function update(block, mark) {
    const {request, projectID, documentID, commitDocument} = teamContext;
    if (!request || !projectID || !documentID) return;
    const id = (updateID.get(block) || 0) + 1;
    updateID.set(block, id);
    const button = block.querySelector('[data-mark-read]');
    const status = block.querySelector('.word-mark-read-status');
    const payload = JSON.parse(block.dataset.wordTeam);
    const current = () => !signal.aborted && page.contains(block) && updateID.get(block) === id;
    const url = '/api/v1/projects/'+projectID+'/documents/'+documentID+'/read-receipts/'+encodeURIComponent(payload.receiptID);
    if (mark) button.disabled = true;
    try {
      if (mark && commitDocument && !(await commitDocument())) throw new Error('请先保存文档，再登记已读。');
      if (!current()) return;
      const state = await request(url, {method:mark?'PUT':'GET', cache:'no-store', signal});
      if (!current()) return;
      button.disabled = state.mine;
      button.textContent = state.mine ? '已标为已读' : '标为已读';
      status.replaceChildren();
      if (!state.participants.length) {
        status.textContent = '暂无人参与';
      } else {
        const details = document.createElement('details');
        const summary = document.createElement('summary');
        summary.textContent = state.participants.length+' 人参与';
        details.append(summary);
        for (const person of state.participants) {
          const name = document.createElement('span');
          name.textContent = person.name;
          details.append(name);
        }
        status.append(details);
      }
    } catch (error) {
      if (!current()) return;
      button.disabled = false;
      // Newly inserted blocks become visible to other users with the next saved revision.
      if (!mark && error.status === 404 && page.isContentEditable) return;
      status.textContent = error.message || '读取失败';
      const retry = document.createElement('button');
      retry.type = 'button';
      retry.textContent = '重试';
      retry.onclick = () => update(block, mark);
      status.append(retry);
    }
  }
  function attach(block) {
    if (seen.has(block)) return;
    seen.add(block);
    block.querySelector('[data-mark-read]').onclick = () => update(block, true);
    void update(block, false);
  }
  function find(root) {
    if (root.nodeType !== 1) return;
    if (root.matches('.word-mark-read')) attach(root);
    for (const block of root.querySelectorAll('.word-mark-read')) attach(block);
  }
  const observer = new MutationObserver(records => {
    for (const record of records) for (const node of record.addedNodes) find(node);
  });
  observer.observe(page, {subtree:true, childList:true});
  signal.addEventListener('abort', () => observer.disconnect(), {once:true});
  find(page);
}
