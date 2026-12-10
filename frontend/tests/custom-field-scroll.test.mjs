import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const css=readFileSync(new URL('../styles-ui-system.css',import.meta.url),'utf8');
const section=css.slice(css.indexOf('/* Field library: scroll only the rows')); 
test('field library bounds dialog to viewport without moving header and footer',()=>{
  assert.match(section,/max-height:\s*min\(720px, calc\(100dvh - 32px\)\)/);
  assert.match(section,/\.task-custom-field-modal-head,[\s\S]*?\.task-custom-field-modal-foot\s*\{\s*flex:\s*0 0 auto/);
});
test('only field rows scroll while tabs, status and search stay outside scroll region',()=>{
  assert.match(section,/#taskCustomFieldCreatedPanel:not\(\[hidden\]\)/);
  assert.match(section,/#taskCustomFieldSystemPanel:not\(\[hidden\]\)/);
  assert.match(section,/\.task-custom-field-created-list\s*\{[^}]*overflow-y:\s*auto;[^}]*scrollbar-gutter:\s*stable;/);
  assert.match(section,/\.task-custom-field-modal-body\s*\{[^}]*min-height:\s*0;[^}]*overflow:\s*hidden;/);
});
