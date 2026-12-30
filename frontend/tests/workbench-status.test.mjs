import test from 'node:test';
import assert from 'node:assert/strict';
import { completedStatus, workbenchStatusLabel, workItemsWithStatus } from '../workbench-status.js';
import { todoItems } from '../dashboard-todo.js';
import { configuredReportSections, projectReportCSV } from '../project-report.js';

test('only old defaults for the same status code are translated', () => {
  for (const [code, old, current] of [
    ['new','新建','待开始'], ['todo','待处理','待开始'], ['fixed','已修复','已解决'],
    ['in_progress','处理中','进行中'], ['deferred','已延期','延期中'], ['verified','已验证','已验收'],
  ]) {
    for (const name of [old, code, undefined]) assert.equal(workbenchStatusLabel(code, name), current);
    assert.equal(workbenchStatusLabel(code, '项目自定义'), '项目自定义');
  }
  assert.equal(workbenchStatusLabel('custom', '新建'), '新建');
  assert.equal(workbenchStatusLabel('group:90'), '未分组');
  assert.equal(workbenchStatusLabel('group:90', '已修复'), '已修复');
});

test('group matching uses the project, list and group together and never mutates the source row', () => {
  const task = Object.freeze({project_id:1,task_list_id:2,task_group_id:3,status:'closed'});
  const groups = [
    {project_id:2,task_list_id:2,id:3,name:'已关闭'},
    {project_id:1,task_list_id:3,id:3,name:'已完成'},
    {project_id:1,task_list_id:2,id:3,name:'🕑 等待排期'},
  ];
  const rows = workItemsWithStatus([task, {...task,task_group_id:4,status:'new'}],groups,'task',
    (kind, status, row) => kind === 'task' && status === 'new' && row.project_id === 1 ? '已建档' : '');
  assert.deepEqual(rows.map(row => [row.status,row.statusLabel]), [['group:3','等待排期'],['new','已建档']]);
  assert.equal(task.status,'closed');
});

test('todo rows use current group completion, include verification and deduplicate by entity type', () => {
  const item = {project_id:9,id:1,status:'new'};
  const bug = {...item,bug_list_id:2,bug_group_id:3,status:'verified',title:'最新标题'};
  const rows = todoItems({
    tasks:[item,{...item,id:2,task_list_id:2,task_group_id:3}],
    task_groups:[{project_id:9,id:3,task_list_id:2,name:'已关闭'}],
    bugs:[bug,{...item,id:2,status:'done'}],
    verify_bugs:[{...bug,title:'旧标题'}, {...item,id:3,status:'fixed'}],
    bug_groups:[{project_id:9,id:3,bug_list_id:2,name:'已解决'}],
    test_cases:[{...item,status:'pending_review'}, {...item,id:2,status:'approved'}],
  });
  assert.deepEqual(rows.map(row=>[row.kind,row.id,row.status]), [
    ['task',1,'new'], ['bug',1,'fixed'], ['test_case',1,'pending_review'], ['bug',3,'fixed'],
  ]);
  assert.equal(rows[1].title,'最新标题');
  assert.equal(rows[3].statusLabel,'已解决');
  assert.equal(completedStatus('task','cancelled'),true);
  assert.equal(completedStatus('bug','verified'),true);
  assert.equal(completedStatus('bug','fixed'),false);
});

test('report bars and CSV keep group names, counts and non-status fields while normalizing legacy labels', () => {
  const sections = [
    {key:'task_status', items:[{key:'new',label:'新建',count:1,percent:100}]},
    {key:'bug_status', items:[{key:'fixed',label:'已修复',count:2,percent:40},
      {key:'group:8',label:'待复核',count:3,percent:60}]},
    {key:'test_result',items:[{key:'fixed',label:'原始值',count:1}]},
  ];
  for (const resolved_fields of [false, true]) {
    const data = configuredReportSections({sections, resolved_fields});
    assert.deepEqual(data.flatMap(s=>s.items.map(i=>i.label)),['待开始','已解决','待复核','原始值']);
    const csv = projectReportCSV([],data);
    assert.match(csv,/"已解决","2","40%"/);
    assert.match(csv,/"待复核","3","60%"/);
    assert.doesNotMatch(csv,/新建|已修复/);
  }
  assert.equal(sections[1].items[0].label, '已修复');
});
