import {loadLibrary} from './attachment-document-preview.js?v=20261125-native';

const formulaSelector = 'span[data-word-formula]';
const options = {throwOnError: true, trust: false, maxSize: [40, 400], maxExpand: 500};
const maxSourceLength = 10000;
const placeholder = '添加 LaTeX 公式';

export function formulaNode(source) {
  const node = document.createElement('span');
  node.dataset.wordFormula = '';
  node.textContent = source;
  node.contentEditable = 'false';
  node.tabIndex = 0;
  node.setAttribute('aria-label', source ? '公式 ' + source : placeholder);
  return node;
}

export function cleanFormula(node) {
  if (!node.matches(formulaSelector)) return null;
  const source = node.textContent;
  return source.length <= maxSourceLength ? formulaNode(source) : null;
}

export async function renderFormula(source, parent) {
  const temml = await loadLibrary('temml', '/vendor/temml-0.14.0.min.js');
  temml.render(source, parent, options);
}

async function paintFormula(node) {
  const source = node.textContent, root = node.shadowRoot || node.attachShadow({mode:'open'});
  if (!source.trim()) { root.textContent = placeholder; return true; }
  const rendered = document.createElement('span');
  try {
    await renderFormula(source, rendered);
    if (source === node.textContent) root.replaceChildren(rendered);
    return true;
  } catch {
    if (source === node.textContent) root.textContent = source;
    return false;
  }
}

export function editFormula(anchor, changed, signal) {
  const workspace = anchor.closest('.word-workspace');
  if (!workspace || signal.aborted || workspace.querySelector('.word-formula-editor')) return;
  const panel = document.createElement('div');
  panel.className = 'word-formula-editor'; panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-label', '编辑公式');
  const input = document.createElement('textarea');
  input.setAttribute('aria-label','LaTeX 公式'); input.placeholder = '请输入公式';
  input.value = anchor.textContent; input.maxLength = maxSourceLength;
  const error = document.createElement('div');
  error.className = 'word-formula-error'; error.setAttribute('aria-live','polite'); error.hidden = true;
  const footer = document.createElement('div');
  footer.className = 'word-formula-hint'; footer.append('按 ESC 完成输入');
  const help = document.createElement('button'); help.type = 'button'; help.textContent = '查看帮助文档';
  const examples = document.createElement('pre'); examples.hidden = true;
  examples.textContent = '分数   \\frac{a}{b}\n根号   \\sqrt{x}\n上下标   x_{i}^{2}\n求和   \\sum_{i=1}^{n} i';
  help.setAttribute('aria-expanded','false');
  help.onclick = () => { examples.hidden = !examples.hidden; help.setAttribute('aria-expanded', String(!examples.hidden)); position(); };
  footer.append(help); panel.append(input,error,footer,examples); workspace.append(panel);
  const events = new AbortController();
  function close(returnFocus=false) {
    events.abort(); signal.removeEventListener('abort',onAbort);
    panel.remove(); if (returnFocus && anchor.isConnected) anchor.focus({preventScroll:true});
  }
  function position() {
    if (!anchor.isConnected) { close(); return; }
    const r = anchor.getBoundingClientRect();
    panel.style.left = Math.max(6, Math.min(r.left, innerWidth - panel.offsetWidth - 6)) + 'px';
    panel.style.top = Math.max(6, r.bottom + panel.offsetHeight + 6 < innerHeight ? r.bottom + 4 : r.top - panel.offsetHeight - 4) + 'px';
  }
  async function update(event) {
    if (!anchor.isConnected || !anchor.closest('.word-page')?.isContentEditable) { close(); return; }
    const value = input.value;
    if (value !== anchor.textContent) {
      anchor.textContent = value;
      anchor.setAttribute('aria-label', value ? '公式 ' + value : placeholder);
      changed({inputType:event?.inputType, target:anchor});
    }
    const valid = await paintFormula(anchor);
    if (value !== input.value || !panel.isConnected) return;
    error.hidden = valid; error.textContent = valid ? '' : '无法显示公式，请检查 LaTeX 语法。';
    input.setAttribute('aria-invalid',String(!valid)); position();
  }
  function onAbort() { close(); }
  signal.addEventListener('abort', onAbort, {once:true});
  input.oninput = update; update(); position(); input.focus({preventScroll:true});
  panel.onkeydown = event => {
    event.stopPropagation();
    if (event.key === 'Escape' && !event.isComposing) { event.preventDefault(); close(true); }
  };
  window.addEventListener('resize', position, {signal:events.signal});
  workspace.querySelector('.word-scroll')?.addEventListener('scroll', position, {signal:events.signal,passive:true});
  document.addEventListener('pointerdown', event => {
    if (!panel.contains(event.target) && !anchor.contains(event.target)) close();
  }, {signal:events.signal});
  panel.addEventListener('focusout', event => {
    if (event.relatedTarget && !panel.contains(event.relatedTarget)) close();
  }, {signal:events.signal});
}

export function mountWordFormulas({page, changed, signal}) {
  function paintWithin(node) {
    if (node.nodeType !== 1) return;
    if (node.matches(formulaSelector)) void paintFormula(node);
    else node.querySelectorAll(formulaSelector).forEach(paintFormula);
  }
  const observer = new MutationObserver(records => {
    for (const record of records) record.addedNodes.forEach(paintWithin);
  });
  observer.observe(page, {childList: true, subtree: true});
  signal.addEventListener('abort', () => observer.disconnect(), {once:true});
  function activate(event) {
    const node = event.target.closest(formulaSelector);
    if (!node || !page.isContentEditable) return;
    if (event.type === 'keydown' && !['Enter', ' '].includes(event.key)) return;
    event.preventDefault(); event.stopPropagation();
    editFormula(node, changed, signal);
  }
  page.addEventListener('click', activate, {signal});
  page.addEventListener('keydown', activate, {signal});
}
