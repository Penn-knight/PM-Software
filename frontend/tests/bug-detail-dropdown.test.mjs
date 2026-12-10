import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const source = fs.readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const start = source.indexOf('function startBugDetailEditor(field) {');
const end = source.indexOf('\nfunction ', start + 1);
test('detail select opens once on first click and ignores superseded activation', () => {
  const frames = [];
  let opened = 0;
  const context = vm.createContext({
    state: {bugDetail:{bug:{id:1}}}, bugDetailFieldIsReadOnly:()=>false,
    bugDetailSavingFields:new Set(), bugDetailEditorVersion:0,
    bugDetailEditingField:'', bugDetailEditorOwnership:null, bugDetailSessionVersion:1,
    renderBugDetailDrawer:()=>{}, requestAnimationFrame:fn=>frames.push(fn),
    elements:{bugDetailDrawer:{querySelector:()=>({closest:()=>({querySelector:()=>({click:()=>opened++})})})}},
  });
  vm.runInContext(source.slice(start,end), context);
  assert.equal(context.startBugDetailEditor('status'),true);
  frames.shift()();
  assert.equal(opened,1);
  context.startBugDetailEditor('type');
  context.startBugDetailEditor('priority');
  frames.shift()();
  assert.equal(opened,1);
  frames.shift()();
  assert.equal(opened,2);
  context.bugDetailSavingFields.add('status');
  assert.equal(context.startBugDetailEditor('status'),false);
});
