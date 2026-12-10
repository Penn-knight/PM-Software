import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = file => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
const css = read('styles-field-layout-picker.css');
const picker = read('field-layout-picker.js');
const creator = read('field-create-popover.js');
function rule(selector, stylesheet = css) {
  const start = stylesheet.indexOf(`${selector} {`);
  assert.ok(start >= 0, `missing rule: ${selector}`);
  return stylesheet.slice(start, stylesheet.indexOf('}', start) + 1);
}

test('field layout uses the shared modal header, close control, typography and footer', () => {
  assert.match(picker, /<header class="modal-head"><h3 id="fieldLayoutTitle"/);
  assert.match(picker, /class="modal-close" data-close[^>]*aria-label="关闭字段配置"/);
  assert.match(picker, /<footer class="modal-foot"><button[^>]*class="modal-btn-cancel"[^>]*>取消<\/button><button[^>]*class="modal-btn-save"/);
  assert.match(picker, /class="modal-btn-cancel" data-close>取消/);
  const sharedEdges = rule('.field-layout-dialog > .modal-head, .field-layout-dialog > .modal-foot');
  assert.match(sharedEdges, /flex-shrink:0/);
  assert.match(sharedEdges, /font-family:var\(--font\); font-size:14px; line-height:1\.5/);
  assert.match(rule('body.ui-a-theme .modal-head', read('styles-ui-system.css')), /padding: 20px 22px 16px/);
  assert.match(rule('body.ui-a-theme .modal-foot', read('styles-ui-system.css')), /background: #F8FAFD/);
});

test('field manager keeps actions at the right and only the content scrolls', () => {
  assert.match(rule('.field-manager-table th:last-child'), /width:96px/);
  assert.match(rule('.field-manager-table th:nth-child(3)'), /width:calc\(39% - 96px\)/);
  assert.match(rule('.field-manager-table-wrap'), /overflow:auto; min-height:0/);
  assert.match(rule('body.ui-a-theme .field-manager-table th'), /position:sticky; top:0/);
  assert.match(rule('body.ui-a-theme .field-manager-actions button'), /align-items:center; justify-content:center/);
  assert.match(rule('body.ui-a-theme .field-manager-actions svg'), /width:15px; height:15px/);
});

test('new field UI preserves the approved simple form without old tabs or removed actions', () => {
  assert.doesNotMatch(read('index.html'), /id="taskCustomFieldModal"|task-custom-field-modal-tabs/);
  assert.doesNotMatch(creator, /name="description"|确定并应用到|task-custom-field-modal-tabs/);
  assert.match(creator, /<button type="button" class="modal-btn-cancel" data-cancel>取消<\/button><button type="submit" class="modal-btn-save" data-create-only>创建字段<\/button>/);
  assert.match(creator, /querySelector\('\[data-create-only\]'\)\.textContent = '保存字段'/);
  assert.doesNotMatch(picker, /data-field-action="(?:apply|copy)"|返回字段选择/);
  assert.match(rule('.field-layout-selected .field-layout-drag'), /font-weight:400/);
  assert.match(rule('.field-layout-selected li.is-drop-after::after'), /height:2px; background:var\(--ui-brand\)/);
});
