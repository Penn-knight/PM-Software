import test from 'node:test';
import assert from 'node:assert/strict';
import {dashboardModel,chinaDay,computeReleaseHealth,renderWorkDeadlineCells} from '../project-dashboard.js';
test('snapshot totals and dated history use real records, closed states and China dates',()=>{
 const data={tasks:[{id:1,status:'new',due_date:'2026-10-20'},{id:2,status:'done',due_date:'2026-10-19'}],bugs:[{id:3,status:'closed',created_at:'2026-10-20T18:00:00Z'},{id:4,status:'in_progress',priority:'P0'}],test_cases:[{status:'pending_review'}],activity_logs:[{target_type:'bug',target_id:3,action:'status_changed',old_value:'fixed',new_value:'verified',created_at:'2026-10-21T01:00:00Z'},{target_type:'bug',target_id:3,action:'status_changed',old_value:'verified',new_value:'closed',created_at:'2026-10-21T02:00:00Z'}]};
 const m=dashboardModel(data,'2026-10-20','2026-10-21','2026-10-21');
 assert.deepEqual(m.metrics.map(([label]) => label), ['风险事项','未完成任务','未关闭缺陷','待评审用例']);
 assert.equal(m.metrics[0][1],m.risks);
 assert.deepEqual(m.metrics.map(x=>x[1].length),[1,1,1,1]);
 assert.deepEqual(m.days.map(x=>[x.created,x.closed]),[[0,0],[1,1]]);
 assert.equal(chinaDay('2026-10-20T18:00:00Z'),'2026-10-21');
 assert.deepEqual(m.risks.map(row => row.id), [1]);
 assert.equal(dashboardModel({},'2026-10-21','2026-10-21').tasks.length,0);
});

test('task progress, drilldown rows, risks and release totals follow the same project list groups', () => {
 const task = {project_id:1, task_list_id:3, due_date:'2026-12-14'};
 const bug = {project_id:1, bug_list_id:4, due_date:'2026-12-14'};
 const data = {
  tasks:[{...task,id:1,status:'new',task_group_id:11}, {...task,id:2,status:'closed',task_group_id:12}],
  bugs:[{...bug,id:3,status:'new',bug_group_id:11,severity:'blocker'}, {...bug,id:4,status:'verified',bug_group_id:12}],
  task_groups:[{...task,id:12,name:'研发联调'}, {...task,id:11,name:'✅ 已关闭'}],
  bug_groups:[{...bug,id:11,name:'已完成'}, {...bug,id:12,name:'已解决'}],
 };
 const model = dashboardModel(data,'2026-12-15','2026-12-15','2026-12-15');
 assert.deepEqual(model.taskProgress.map(([label,rows]) => [label, rows[0].id]), [['研发联调',2],['已关闭',1]]);
 assert.deepEqual(model.metrics.map(([,rows]) => rows.map(row => row.id)), [[2,4],[2],[4],[]]);
 assert.deepEqual(model.risks.map(row => [row.status,row.statusLabel]), [['group:12','研发联调'],['fixed','已解决']]);
 const health = computeReleaseHealth(model);
 assert.equal(health.openBlockers.length,0);
 assert.equal(health.taskRate,50);
 assert.deepEqual(health.overdueItems.map(row => row.id), [2,4]);
 assert.equal(data.tasks[0].status,'new');
});

test('ungrouped dashboard items use current labels and project configuration', () => {
 const data = {tasks:[{status:'new'}, {status:'in_progress'}], bugs:[{status:'fixed'}]};
 const model = dashboardModel(data,'2026-12-15','2026-12-15','2026-12-15',
  (kind,status) => kind === 'task' && status === 'in_progress' ? '开发中' : '');
 assert.deepEqual(model.tasks.map(row => row.statusLabel), ['待开始','开发中']);
 assert.equal(model.bugs[0].statusLabel, '已解决');
});

test('risk list requires a deadline for unassigned and urgent work items', () => {
 const items = [
  {id:1, status:'new', assignee_id:0, due_date:''},
  {id:2, status:'new', priority:'P0', assignee_id:2, due_date:null},
  {id:3, status:'new', assignee_id:0, due_date:'2026-11-20'},
  {id:4, status:'new', priority:'P0', assignee_id:2, due_date:'2026-11-21'},
  {id:5, status:'new', assignee_id:2, due_date:'2026-11-18'},
 ];
 for (const key of ['tasks', 'bugs']) {
  const model = dashboardModel({[key]:items}, '2026-11-19', '2026-11-19', '2026-11-19');
  assert.deepEqual(model.risks.map(row => row.id), [5, 3, 4]);
  assert.equal(model[key].length, items.length);
 }
});

test('risk list sorts by workflow status from 待开始 downward, preferring tasks over bugs within the same status', () => {
 const data = {
  tasks: [
   {id: 101, status: 'fixed', assignee_id: 2, due_date: '2026-12-16'},
   {id: 102, status: 'in_progress', assignee_id: 2, due_date: '2026-12-22'},
   {id: 103, status: 'new', assignee_id: 2, due_date: '2026-12-22'},
   {id: 104, status: 'deferred', assignee_id: 2, due_date: '2026-12-10'},
   {id: 105, status: 'new', assignee_id: 2, due_date: '2026-12-20'},
  ],
  bugs: [
   {id: 201, status: 'in_progress', assignee_id: 2, due_date: '2026-12-15'},
   {id: 202, status: 'new', assignee_id: 2, due_date: '2026-12-12'},
   {id: 203, status: 'fixed', assignee_id: 2, due_date: '2026-12-11'},
   {id: 204, status: 'new', assignee_id: 2, due_date: '2026-12-18'},
  ],
 };
 const model = dashboardModel(data, '2026-12-01', '2026-12-28', '2026-12-28');
 assert.deepEqual(
  model.risks.map(row => [row.statusLabel, row.kind, row.id]),
  [
   ['待开始', 'task', 105],
   ['待开始', 'task', 103],
   ['待开始', 'bug', 202],
   ['待开始', 'bug', 204],
   ['进行中', 'task', 102],
   ['进行中', 'bug', 201],
   ['已解决', 'task', 101],
   ['已解决', 'bug', 203],
   ['延期中', 'task', 104],
  ],
 );
});

test('risk rows end with the deadline even for urgent or unassigned items', () => {
 const item = {due_date:'2026-11-18', priority:'P0', assignee_id:0};
 assert.equal(renderWorkDeadlineCells(item, true, false), '<td class="instrument-danger">2026-11-18</td>');
 assert.equal(renderWorkDeadlineCells(item, false, false), '<td class="">2026-11-18</td>');
 assert.equal(renderWorkDeadlineCells({}, false, false), '<td class="">—</td>');
});

test('task and bug drilldowns retain their alerts without duplicating the overdue warning', () => {
 const row = {due_date:'2026-11-18', assignee_id:2};
 const overdue = renderWorkDeadlineCells(row, true);
 assert.match(overdue, /class="instrument-danger">2026-11-18<\/td><td>—<\/td>/);
 const combined = renderWorkDeadlineCells({...row, priority:'P0', assignee_id:0}, true);
 assert.match(combined, /is-urgent">紧急/);
 assert.match(combined, /is-muted">未分配/);
 assert.doesNotMatch(combined, /已逾期|is-danger/);
 assert.doesNotMatch(renderWorkDeadlineCells(row, false), /instrument-danger/);
});

test('daily index deduplicates closures per day and preserves China timezone boundaries',()=>{
 const event=(day,id,extra={})=>({target_type:'bug',target_id:id,action:'status_changed',old_value:'in_progress',new_value:'closed',created_at:day,...extra});
 const data={bugs:[{id:1,created_at:'2026-10-20T15:59:59Z'},{id:2,created_at:'2026-10-20T16:00:00Z'},{id:3,created_at:'invalid'}],activity_logs:[
  event('2026-10-20T16:00:00Z',1),event('2026-10-20T18:00:00Z',1),
  event('2026-10-21T18:00:00Z',1),event('2026-10-20T18:00:00Z',2,{old_value:'verified'}),
  event('invalid',3),event('2026-10-20T18:00:00Z',4,{target_type:'task'}),
 ]};
 assert.deepEqual(dashboardModel(data,'2026-10-20','2026-10-22').days,[
  {date:'2026-10-20',created:1,closed:0},{date:'2026-10-21',created:1,closed:1},{date:'2026-10-22',created:0,closed:1},
 ]);
 assert.equal(dashboardModel(data,'2026-01-01','2028-01-01').days.length,366);
 assert.deepEqual(dashboardModel(data,'2026-10-22','2026-10-20').days,[]);
});

test('closure trend includes list group transitions and counts a defect only once per day',()=>{
 const change=(id,old_value,new_value)=>({target_type:'bug',target_id:id,action:'group_status_changed',old_value,new_value,created_at:'2026-11-19T08:00:00Z'});
 const activity_logs=[change(1,'fixed','✅ 已关闭'),change(1,'verified','已关闭'),change(2,'in_progress','已完成'),change(3,'new','已验收'),change(4,'new','已解决'),change(5,'closed','已验收')];
 activity_logs.push(change(6,'✅ 已验收','已关闭'),change(7,'已完成','已验收'),change(8,'done','已关闭'));
 assert.equal(dashboardModel({activity_logs},'2026-11-19','2026-11-19').days[0].closed,3);
});

test('case summary has seven fixed groups without counting execution copies in the total',()=>{
 const test_cases=[
  {id:1,status:'in_library'}, {id:2,status:'pending_review'}, {id:3,status:'rejected'},
  {id:4,status:'deprecated'},
  {id:5,source_case_id:1,status:'execution_pending'},
  {id:6,source_case_id:1,status:'execution_completed',execution_result:'passed'},
  {id:7,source_case_id:1,status:'execution_completed',execution_result:'failed'},
 ];
 const model=dashboardModel({test_cases},'2026-10-28','2026-10-28');
 assert.deepEqual(model.caseGroups.map(([label,rows])=>[label,rows.map(row=>row.id)]),[
  ['全部',[1,2,3]],['待评审',[2]],['未通过',[3]],['待执行',[5]],['通过',[6]],['失败',[7]],['已完成',[6,7]],
 ]);
 assert.deepEqual(dashboardModel({},'2026-10-28','2026-10-28').caseGroups.map(([,rows])=>rows.length),[0,0,0,0,0,0,0]);
});

test('task completion rate distinguishes an empty project from zero and full completion', () => {
 for (const [statuses, expected] of [[[], null], [['new'], 0], [['new', 'done'], 50], [['done'], 100]]) {
  const tasks = statuses.map(status => ({status}));
  const model = dashboardModel({tasks}, '2026-11-26', '2026-11-26');
  assert.equal(computeReleaseHealth(model).taskRate, expected);
 }
});

test('computeReleaseHealth evaluates blocked, risk, and ready states per version',()=>{
 const data={
  tasks:[{id:1,status:'done'},{id:2,status:'in_progress',due_date:'2026-11-30'}],
  bugs:[
   {id:10,status:'in_progress',severity:'blocker',found_version_id:1},
   {id:11,status:'in_progress',severity:'critical',found_version_id:2},
   {id:12,status:'closed',severity:'blocker',found_version_id:3},
  ],
  test_cases:[
   {id:20,source_case_id:1,status:'execution_completed',execution_result:'passed'},
   {id:21,source_case_id:2,status:'execution_completed',execution_result:'passed'},
  ],
 };
 const model=dashboardModel(data,'2026-11-20','2026-11-24','2026-11-24');
 assert.equal(computeReleaseHealth(model,'1').readiness.code,'blocked');
 assert.equal(computeReleaseHealth(model,'2').readiness.code,'risk');
 assert.equal(computeReleaseHealth(model,'3').readiness.code,'ready');
 assert.equal(computeReleaseHealth(model,'3').taskRate,50);
 assert.equal(computeReleaseHealth(model,'3').passRate,100);
});
