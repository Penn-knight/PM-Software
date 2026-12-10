import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {listWorkflows, renderListWorkflows, renderWorkflowPreview, workflowBlockedEdges} from '../list-workflow.js';

const taskLists = [{id:2, project_id:7, name:'计划'}];
const taskGroups = [{id:11,project_id:7,task_list_id:2,name:'待开始'}, {id:12,project_id:7,task_list_id:2,name:'进行中'}];

for (const target of ['task', 'bug']) {
  test(`${target} workflow follows each list's live groups, without icons or legacy fallback`, () => {
    const lists = [{ id: 1, project_id: 7, name: '父清单' }, { id: 2, project_id: 7, name: '版本' }, { id: 3, project_id: 7, name: '另一个清单' }, { id: 4, project_id: 8, name: '其它项目' }];
    const groups = ['❓待开始', '🥇进行中', '✅已解决', '⏰延期中', '📴已关闭'].map((name, index) => ({ id: index + 10, project_id: 7, [`${target}_list_id`]: 2, name }));
    groups.push({ id: 20, project_id: 7, [`${target}_list_id`]: 3, name: '联调' }, { id: 30, project_id: 8, [`${target}_list_id`]: 4, name: '新建' });
    const result = listWorkflows(7, target, lists, groups);
    assert.deepEqual(result.map(list => list.options.map(option => option.label)), [['待开始', '进行中', '已解决', '延期中', '已关闭'], ['联调']]);
    groups[0].name = '等待排期';
    assert.equal(listWorkflows(7, target, lists, groups)[0].options[0].label, '等待排期');
    assert.deepEqual(listWorkflows(7, target, lists, []), []);
    const html = renderListWorkflows(result, value => String(value).replaceAll('<', '&lt;'));
    assert.equal((html.match(/checked disabled/g) || []).length, 26);
    assert.doesNotMatch(html, /<h3|已修复|重新激活/);
    assert.match(renderListWorkflows([{name:'<名称>',options:[]}], value => value.replaceAll('<','&lt;')), /&lt;名称>/);
  });
}

const source = fs.readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const load = source.slice(source.indexOf('async function ensureWorkflowLoaded('), source.indexOf('\nfunction setTab('));
test('a late workflow response cannot overwrite the newly selected target', async () => {
  const {context, state, elements} = editorHarness();
  const pending = [];
  context.api = url => new Promise(resolve => pending.push({url, resolve}));
  const old = context.load();
  state.workflowTarget = 'bug';
  const fresh = context.load();
  assert.equal(pending.length, 2);
  pending[1].resolve({bug_lists:[{id:2,project_id:7,name:'缺陷清单'}],
    bug_groups:[{id:1,project_id:7,bug_list_id:2,name:'待开始'}], workflow:{version:1,blocked:[]},can_manage:false});
  await fresh;
  const html = elements.workflowMatrix.innerHTML;
  assert.equal(elements.workflowMessage.textContent, '');
  pending[0].resolve({task_lists:[], task_groups:[], workflow:{version:1,blocked:[]},can_manage:false});
  await old;
  assert.equal(elements.workflowMatrix.innerHTML, html);
  assert.match(html, /缺陷清单/);
  assert.ok(pending.every(item => !item.url.includes('field-configurations')));
});


test('editable matrices preserve blocked edges, lock only the diagonal and serialize unchecked transitions', () => {
  const workflows = [{name:'计划',options:[{id:11,label:'待开始'},{id:12,label:'进行中'}]}];
  const html = renderListWorkflows(workflows, String, {canManage:true,blocked:[{from:11,to:12}]});
  assert.equal((html.match(/disabled/g)||[]).length, 2);
  assert.equal((html.match(/checked/g)||[]).length, 3);
  assert.match(html, /data-workflow-from="11" data-workflow-to="12"   aria-label/);
  assert.deepEqual(workflowBlockedEdges([
    {checked:false,dataset:{workflowFrom:'11',workflowTo:'12'}},
    {checked:true,dataset:{workflowFrom:'12',workflowTo:'11'}},
    {checked:false,dataset:{workflowFrom:'11',workflowTo:'11'}},
  ]), [{from:11,to:12}]);
});

// Exercise the actual page controller without opening a server or browser.
function editorHarness() {
  class Element {
    children=[]; inputs=[];
    set innerHTML(value) { this.html=value; this.children=[]; }
    get innerHTML() { return this.html; }
    append(...items) { this.children.push(...items); }
    querySelectorAll() { return this.inputs; }
  }
  const elements={workflowMatrix:new Element(),workflowMessage:new Element()};
  const state={workflowTarget:'task',activeView:'settings',activeProjectId:7,user:{id:1},token:'first-session',
    taskLists:[],taskGroups:[],bugLists:[],bugGroups:[]};
  const calls=[];
  const timers = new Map();
  let now = 10_000, nextTimer = 1, workflowVisible = true;
  let saved={version:1,blocked:[]};
  let error;
  const context={state,requestCoordinator:{revision:0},createProjectRequestContext:()=>({projectID:7,isCurrent:()=>true}),document:{getElementById:id=>elements[id],createElement:()=>new Element(),querySelector:()=>workflowVisible},
    listWorkflows, renderListWorkflows, renderWorkflowPreview, workflowBlockedEdges, escapeHTML:String, sessionClaims:()=>({}),
    Date: {now: () => now},
    setTimeout: (callback, delay) => { const id = nextTimer++; timers.set(id, {due: now + delay, callback}); return id; },
    clearTimeout: id => timers.delete(id),
    api:async(url,options)=>{
      calls.push({url,options});
      if(options) { if(error) throw error; saved={version:saved.version+1,blocked:options.body.blocked}; return {workflow:saved}; }
      assert.equal(url, '/api/v1/projects/7/group-workflow/task?include=matrix');
      return {workflow:saved,can_manage:true,task_lists:taskLists,task_groups:taskGroups};
    }};
  vm.createContext(context); vm.runInContext(load+'\nthis.load=ensureWorkflowLoaded;',context);
  return {context,elements,state,calls,timers,fail:value=>{error=value;}, buttons:()=>elements.workflowMatrix.children[0].children,
    setVisible: value => { workflowVisible = value; },
    advance: async delay => {
      now += delay;
      for (const [id, timer] of timers) if (timer.due <= now) { timers.delete(id); timer.callback(); }
      await new Promise(resolve => setImmediate(resolve));
    },
  };
}

test('owner can cancel drafts, save rules, and background reload never discards dirty edits', async()=>{
  const h=editorHarness(); await h.context.load();
  assert.equal(h.elements.workflowMessage.textContent, '');
  h.elements.workflowMatrix.inputs=[{checked:false,dataset:{workflowFrom:'11',workflowTo:'12'}}];
  h.elements.workflowMatrix.onchange();
  await h.context.load(); assert.equal(h.calls.length,1);
  h.buttons()[1].onclick(); assert.equal(h.state.workflowEditor.dirty,false);
  assert.equal(h.calls.length,1); // cancel does not persist anything
  h.elements.workflowMatrix.onchange(); await h.buttons()[0].onclick();
  assert.equal(h.calls[1].options.method,'PATCH');
  assert.equal(h.calls[1].url,'/api/v1/projects/7/group-workflow/task');
  assert.equal(h.calls[1].options.body.expected_version,1);
  assert.deepEqual(h.calls[1].options.body.blocked,[{from:11,to:12}]);
  assert.equal(h.state.workflowEditor.workflow.version,2);
  assert.equal(h.elements.workflowMatrix.inert,false);
  assert.equal(h.state.workflowEditor.dirty,false);
  assert.match(h.elements.workflowMessage.textContent,/已保存/);
});

test('save failures retain edits and re-enable the controls; conflicts reload on cancel',async()=>{
  const h=editorHarness(); await h.context.load();
  h.elements.workflowMatrix.inputs=[{checked:false,dataset:{workflowFrom:'11',workflowTo:'12'}}];
  h.elements.workflowMatrix.onchange();
  h.fail(Object.assign(new Error('conflict'),{status:409}));
  await h.buttons()[0].onclick();
  assert.equal(h.state.workflowEditor.dirty,true);
  assert.equal(h.elements.workflowMatrix.inert,false);
  assert.match(h.elements.workflowMessage.textContent,/其他人更新/);
  h.buttons()[1].onclick();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(h.calls.length,3);
  assert.equal(h.state.workflowEditor.dirty,false);
});

test('reads in flight are shared, reissued after a write, and isolated across account changes', async () => {
  const h = editorHarness();
  const pending = [];
  h.context.api = url => new Promise(resolve => pending.push({url, resolve}));
  function finish(start, label) {
    pending[start].resolve({task_lists: [{id: 2, project_id: 7, name: label}],task_groups:taskGroups,
      workflow: {version: 1, blocked: []}, can_manage: false});
  }
  h.state.token = 'first-session';
  h.state.user = {id: 1};
  const first = h.context.load();
  const repeated = h.context.load();
  assert.equal(pending.length, 1);
  h.state.workflowReadRevision = 1;
  finish(0, '过时的清单');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(pending.length, 2);
  h.state.user = {id: 2};
  h.state.token = 'second-session';
  const current = h.context.load();
  finish(2, '当前账号的清单');
  await current;
  finish(1, '前一账号的清单');
  await Promise.all([first, repeated]);
  assert.match(h.elements.workflowMatrix.innerHTML, /当前账号的清单/);
  assert.doesNotMatch(h.elements.workflowMatrix.innerHTML, /过时的清单|前一账号的清单/);
  await h.context.load();
  assert.equal(pending.length, 3);
});

test('unrelated request invalidation does not clear the matrix or reread rules', async () => {
  const h = editorHarness();
  await h.context.load();
  const editor = h.state.workflowEditor;
  const html = h.elements.workflowMatrix.innerHTML;
  h.context.requestCoordinator.revision++;
  await h.context.load();
  assert.equal(h.calls.length, 1);
  assert.equal(h.state.workflowEditor, editor);
  assert.equal(h.elements.workflowMatrix.innerHTML, html);
});

test('legacy rules-only servers read the two matrix inputs and keep server permissions', async () => {
  const h = editorHarness();
  const paths = [];
  h.context.api = async url => {
    paths.push(url);
    if (url.endsWith('task-lists')) return {task_lists: taskLists};
    if (url.endsWith('task-groups')) return {task_groups: taskGroups};
    return {workflow:{version:7, blocked:[{from:11, to:12}]}, can_manage:false};
  };
  await h.context.load();
  assert.deepEqual(paths, ['/api/v1/projects/7/group-workflow/task?include=matrix', '/api/v1/projects/7/task-lists', '/api/v1/projects/7/task-groups']);
  const html = h.elements.workflowMatrix.innerHTML;
  assert.match(html, /计划流转矩阵/);
  assert.match(html, /data-workflow-from="11" data-workflow-to="12"\s+disabled/);
  assert.equal(h.elements.workflowMatrix.children.length, 0, 'read-only matrix has no save actions');
});

test('warm visits coalesce a single visible-tab refresh and reflect revoked editing rights even with a draft', async () => {
  const h = editorHarness();
  await h.context.load();
  assert.equal(h.timers.size, 0);
  await h.context.load();
  await h.context.load();
  assert.equal(h.timers.size, 1);
  h.elements.workflowMatrix.onchange();
  const api = h.context.api;
  h.context.api = async url => {
    const response = await api(url);
    return {...response, can_manage: false};
  };
  await h.advance(14_999);
  assert.equal(h.calls.length, 1);
  assert.equal(h.state.workflowEditor.dirty, true);
  await h.advance(1);
  assert.equal(h.calls.length, 2);
  assert.equal(h.state.workflowEditor.dirty, false);
  assert.equal((h.elements.workflowMatrix.innerHTML.match(/disabled/g) || []).length, 4);
  await h.advance(60_000);
  assert.equal(h.calls.length, 2);
  assert.equal(h.timers.size, 0);
});

test('leaving settings or moving to a different settings tab cancels the trailing read', async () => {
  const h = editorHarness();
  await h.context.load();
  await h.context.load();
  h.setVisible(false);
  await h.advance(15_000);
  assert.equal(h.calls.length, 1);
  h.setVisible(true);
  await h.context.load();
  await h.context.load();
  h.state.activeView = 'dashboard';
  await h.advance(15_000);
  assert.equal(h.calls.length, 2);
});
