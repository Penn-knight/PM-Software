import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const source = fs.readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const editorSource = source.match(/^function startBugDetailEditor\([\s\S]*?^\}/m)?.[0];
assert.ok(editorSource, 'startBugDetailEditor must be present in app.js');

function detailFixture() {
  const frames = [];
  const opened = [];
  const transitions = [];
  const context = vm.createContext({
    state: {bugDetail: {bug: {id: 1}}}, bugDetailFieldIsReadOnly: () => false,
    bugDetailSavingFields: new Set(), bugDetailEditorVersion: 0,
    bugDetailEditingField: '', bugDetailEditorOwnership: null, bugDetailSessionVersion: 1,
    openWorkItemStatusEditor(...args) {
      transitions.push(args);
      return true;
    },
    renderBugDetailDrawer: () => {}, requestAnimationFrame: fn => frames.push(fn),
    elements: {bugDetailDrawer: {querySelector: () => ({
      closest: () => ({querySelector: () => ({click: () => opened.push(context.bugDetailEditingField)})}),
    })}},
  });
  vm.runInContext(editorSource, context);
  return {context, frames, opened, transitions};
}

test('detail select opens once on first click and ignores superseded activation', () => {
  const {context, frames, opened} = detailFixture();
  assert.equal(context.startBugDetailEditor('severity'), true);
  frames.shift()();
  assert.deepEqual(opened, ['severity']);
  context.startBugDetailEditor('type');
  context.startBugDetailEditor('priority');
  frames.shift()();
  assert.deepEqual(opened, ['severity']);
  frames.shift()();
  assert.deepEqual(opened, ['severity', 'priority']);
  assert.equal(frames.length, 0);
});

test('detail status opens once at the clicked anchor and supersedes a pending dropdown', () => {
  const {context, frames, opened, transitions} = detailFixture();
  const anchor = {dataset: {bugDetailEdit: 'status'}};
  context.startBugDetailEditor('type');
  assert.equal(context.startBugDetailEditor('status', anchor), true);
  assert.deepEqual(transitions, [['bug', context.state.bugDetail.bug, anchor]]);
  frames.shift()();
  assert.deepEqual(opened, []);
  assert.equal(frames.length, 0);
  context.bugDetailSavingFields.add('status');
  assert.equal(context.startBugDetailEditor('status', anchor), false);
  assert.equal(transitions.length, 1);
});
