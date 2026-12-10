import { workItemSortFields, workItemSortChoices, sortWorkItems, renderWorkItemSortMenu } from '../work-item-toolbar-sort.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { bugGroupOption } from '../bug-list-workspace.js';

const source = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
function declaration(name) {
  const start = source.indexOf(`function ${name}(`);
  assert(start >= 0, `${name} must exist`);
  return source.slice(start, source.indexOf('\n}', start) + 2);
}
const definitionStart = source.indexOf('const bugCenterFilterFieldDefinitions');
const definitionEnd = source.indexOf('\n});', definitionStart) + 4;
const functions = ['bugCenterFilterFieldLabel', 'bugToolbarItems', 'bugToolbarStatusLookup', 'bugToolbarFieldOptions',
  'bugCenterFilterValueOptions', 'filterBugsByCenterConditions', 'sortBugsByCenterMode', 'groupBugsByCenterMode'];
const create = new Function('sortWorkItems', 'centerSortFields', 'state', 'configuredSystemField', 'taskCenterFilterMembers', 'bugGroupOption', 'label',
  'bugColumnDefinitions', 'taskPriorityOptions', 'bugTableSeverityOptions', 'bugTableStatusOptions', 'taskCenterFilterOperators',
  `const bugDeletedColumns = new Set(); ${source.slice(definitionStart, definitionEnd)}\n${functions.map(declaration).join('\n')}\nreturn {${functions.join(',')}};`);

function fixture() {
  const state = { activeProjectId: 1, bugCenterListID: 0,
    bugLists: [{ id: 10, name: '客户端' }, { id: 20, name: '服务端' }],
    bugGroups: [{ id: 11, project_id: 1, bug_list_id: 10, name: '待开始' },
      { id: 12, project_id: 1, bug_list_id: 10, name: '修复确认' },
      { id: 21, project_id: 1, bug_list_id: 20, name: '修复确认' },
      { id: 31, project_id: 2, bug_list_id: 30, name: '其他项目' }],
    bugs: [
      { id: 1, project_id: 1, bug_list_id: 10, bug_group_id: 11, status: 'new', priority: 'P1', severity: 'major', assignee_id: 7 },
      { id: 2, project_id: 1, bug_list_id: 10, bug_group_id: 12, status: 'group:12', priority: 'P2', severity: 'minor', assignee_id: 8 },
      { id: 3, project_id: 1, bug_list_id: 20, bug_group_id: 21, status: 'group:21', priority: 'custom-priority', severity: 'custom-severity', assignee_id: 0 },
      { id: 4, project_id: 1, bug_list_id: 0, bug_group_id: 0, status: 'assigned', priority: 'retired-priority', severity: 'major', assignee_id: 7 },
    ],
  };
  const configurations = {
    priority: { options: [
      { id: 'P1', label: '优先处理', active: true, position: 0 }, { id: 'P2', label: '正常', active: true, position: 1 },
      { id: 'custom-priority', label: '排期内', active: true, position: 2 },
      { id: 'retired-priority', label: '旧级别', active: false, position: 3 },
      { id: 'unused-retired', label: '已弃用', active: false, position: 4 },
    ] },
    severity: { options: [{ id: 'major', label: '常规问题', active: true }, { id: 'minor', label: '轻微', active: true },
      { id: 'custom-severity', label: '业务阻塞', active: true }] },
    status: { options: ['new', 'assigned', 'in_progress', 'fixed', 'verified', 'closed'].map(id => ({ id, label: `配置:${id}`, active: true })) },
  };
  const definitions = { assignee: { label: '处理人' }, creator: { label: '创建人' }, status: { label: '状态' },
    priority: { label: '优先级' }, severity: { label: '影响程度' } };
  const helpers = create(sortWorkItems, () => workItemSortFields('bug', {definitions, groups: state.bugGroups}), state, (target, key) => configurations[key], () => [{ value: '7', label: '成员甲' }, { value: '8', label: '成员乙' }],
    bugGroupOption, value => ({ new: '新建', assigned: '已指派', in_progress: '进行中', fixed: '已修复', verified: '已验证', closed: '已关闭' }[value] || value),
    definitions, ['P0', 'P1', 'P2', 'P3', 'P4'].map(value => ({ value, label: value })),
    ['blocker', 'critical', 'major', 'minor', 'suggestion'], ['new', 'assigned', 'in_progress', 'fixed', 'ready_for_test', 'verified', 'closed'],
    { contains: '包含', 'does-not-contain': '不包含', 'is-empty': '为空', 'is-not-empty': '不为空' });
  return { state, configurations, definitions, ...helpers };
}

test('filter choices use current project values and labels, retaining only observed retired values', () => {
  const f = fixture();
  const values = f.bugCenterFilterValueOptions({ field: 'priority' });
  assert.deepEqual(values.map(option => option.value), ['P1', 'P2', 'custom-priority', 'retired-priority']);
  assert.equal(values[0].label, '优先处理');
  assert.equal(f.bugCenterFilterFieldLabel('severity'), '影响程度');
  assert.deepEqual(f.filterBugsByCenterConditions(f.state.bugs, [{ field: 'priority', operator: 'contains', value: 'P1' }]).map(bug => bug.id), [1]);
  assert.equal(f.bugCenterFilterValueOptions({ field: 'severity' }).find(option => option.value === 'custom-severity').label, '业务阻塞');
});

test('status choices follow the selected list and distinguish same-name groups across lists', () => {
  const f = fixture();
  let options = f.bugCenterFilterValueOptions({ field: 'status' });
  assert.equal(options.find(option => option.value === 'group:12').label, '客户端 / 修复确认');
  assert.equal(options.find(option => option.value === 'group:21').label, '服务端 / 修复确认');
  assert(!options.some(option => option.value === 'group:31'));
  assert(options.some(option => option.value === 'assigned'), 'ungrouped historical bugs retain configured choices');
  assert(!options.some(option => ['active', 'resolved'].includes(option.value)));
  f.state.bugCenterListID = 10;
  options = f.bugCenterFilterValueOptions({ field: 'status' });
  assert.deepEqual(options.map(option => [option.value, option.label]), [['group:11', '待开始'], ['group:12', '修复确认']]);
  assert.deepEqual(f.filterBugsByCenterConditions(f.state.bugs, [{ field: 'status', operator: 'contains', value: 'group:12' }]).map(bug => bug.id), [2]);
});

test('ungrouped status fallback does not conflate a list group with the same semantic status', () => {
  const f = fixture();
  f.state.bugs.push({ id: 5, project_id: 1, bug_list_id: 0, bug_group_id: 0, status: 'new' });
  assert.deepEqual(f.filterBugsByCenterConditions(f.state.bugs, [{ field: 'status', operator: 'contains', value: 'new' }]).map(bug => bug.id), [5]);
  assert.deepEqual(f.filterBugsByCenterConditions(f.state.bugs, [{ field: 'status', operator: 'contains', value: 'group:11' }]).map(bug => bug.id), [1]);
});

test('filtering many bugs in a single group resolves its option once per pass', () => {
  const f = fixture();
  const group = f.state.bugGroups.find(item => item.id === 12);
  const original = group.name;
  let reads = 0;
  Object.defineProperty(group, 'name', {enumerable: true, get() { reads++; return original; }});
  const sample = f.state.bugs.find(item => item.bug_group_id === 12);
  f.state.bugs = Array.from({length: 300}, (_, i) => ({...sample, id: i+1}));
  const result = f.filterBugsByCenterConditions(f.state.bugs, [{field:'status', operator:'contains', value:'group:12'}]);
  assert.deepEqual(result, f.state.bugs);
  assert.equal(reads, 1);
});

test('unknown fields, unavailable values and obsolete operators do not empty the list', () => {
  const f = fixture();
  for (const condition of [
    { field: 'module', operator: 'contains', value: '1' },
    { field: 'priority', operator: 'contains', value: 'high' },
    { field: 'priority', operator: 'obsolete', value: 'P1' },
    { field: 'status', operator: 'contains', value: 'group:999' },
    { field: 'priority', operator: 'contains', value: '' },
  ]) assert.deepEqual(f.filterBugsByCenterConditions(f.state.bugs, [condition]), f.state.bugs);
  assert.deepEqual(f.filterBugsByCenterConditions(f.state.bugs, [{ field: 'assignee', operator: 'is-empty' }]).map(bug => bug.id), [3]);
  assert.deepEqual(f.filterBugsByCenterConditions(f.state.bugs, [{ field: 'priority', operator: 'does-not-contain', value: 'P1' }]).map(bug => bug.id), [2, 3, 4]);
});

test('group headings use configured labels and preserve identity when names match', () => {
  const f = fixture();
  const statuses = f.groupBugsByCenterMode(f.state.bugs, 'status');
  assert.deepEqual(statuses.map(group => group.label), ['客户端 / 待开始', '客户端 / 修复确认', '服务端 / 修复确认', '配置:assigned']);
  assert.deepEqual(f.groupBugsByCenterMode(f.state.bugs, 'priority').map(group => group.label), ['优先处理', '正常', '排期内', '旧级别']);
  assert.deepEqual(f.groupBugsByCenterMode(f.state.bugs, 'severity').map(group => group.label), ['常规问题', '轻微', '业务阻塞']);
  const people = f.groupBugsByCenterMode(f.state.bugs, 'assignee', { userName: id => id ? '同名成员' : '' });
  assert.deepEqual(people.map(group => group.bugs.map(bug => bug.id)), [[1, 4], [2], [3]]);
  assert.deepEqual(f.groupBugsByCenterMode(f.state.bugs, 'module'), [{ label: '', bugs: f.state.bugs }]);
  assert.deepEqual(f.groupBugsByCenterMode(f.state.bugs, 'custom-group'), [{ label: '', bugs: f.state.bugs }]);
});

test('start and due date sorting are stable, missing dates last, and source order is retained by default', () => {
  const f = fixture();
  const bugs = [{ id: 1, start_date: '2026-10-01', due_date: '2026-10-03' },
    { id: 2, start_date: '2026-10-02', due_date: '2026-10-03' }, { id: 3, start_date: '', due_date: '' }];
  assert.deepEqual(f.sortBugsByCenterMode(bugs, 'start-at').map(bug => bug.id), [2, 1, 3]);
  assert.deepEqual(f.sortBugsByCenterMode(bugs, 'due-at').map(bug => bug.id), [1, 2, 3]);
  assert.strictEqual(f.sortBugsByCenterMode(bugs, 'manual'), bugs);
  assert.deepEqual(bugs.map(bug => bug.id), [1, 2, 3]);
  const toolbar = html.slice(html.indexOf('id="bugSortMenuButton"'), html.indexOf('id="bugColumnMenuButton"'));
  assert(toolbar.includes('默认顺序'));
  assert(!toolbar.includes('拖拽自定义'));
  assert(!toolbar.includes('data-bug-group-mode="module"'));
  for (const mode of ['start-at', 'due-at', 'created-at']) {
    assert(workItemSortChoices(workItemSortFields('bug')).some(choice => choice.mode === `${mode}:desc`));
  }
});
