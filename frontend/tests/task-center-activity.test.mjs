import test from 'node:test';
import assert from 'node:assert/strict';
import {sortedActivityItems} from '../activity-feed.js';
import {taskCenterActivityDescription as describe, descriptionChangeMarkup} from '../task-activity-description.js';

test('description history shows immutable before/after snapshots and empty/history states', () => {
  const html = descriptionChangeMarkup({action:'description_changed', old_value:'旧描述\n第二行', new_value:'<div data-pm-rich-text="1"><p><strong>新描述</strong></p></div>'});
  assert.match(html, /修改前/);
  assert.match(html, /修改后/);
  assert.match(html, /旧描述/);
  assert.match(html, /第二行/);
  assert.match(html, /<strong>新描述<\/strong>/);
  assert.match(descriptionChangeMarkup({action:'description_changed',old_value:'内容',new_value:''}), /-空-/);
  assert.match(descriptionChangeMarkup({action:'description_changed',new_value:'新增'}), /未记录/);
  assert.match(descriptionChangeMarkup({action:'description_changed',old_value:'',new_value:'新增'}), /-空-/);
  assert.match(descriptionChangeMarkup({action:'description_changed'}), /历史记录未保存修改内容/);
  assert.equal(descriptionChangeMarkup({action:'updated'}), '');
});

test('work-item changes preserve both snapshots and distinguish clear, missing and generic historical values', () => {
  const log = {target_type:'bug', task:{title:'当前任务'}, bug:{title:'当前缺陷', priority:'P0', status:'new'}};
  const change = (action, values, refs) => describe({...log, action, ...values}, refs);
  assert.equal(change('updated', {old_value:'原名称', new_value:'新名称'}), '将标题从“原名称”改为“新名称”');
  assert.match(change('updated', {old_value:'原名称', new_value:'原名称'}), /历史记录未保存具体变更/);
  assert.equal(change('priority_changed', {old_value:'P3', new_value:'P1'}), '将优先级从“低”改为“高”');
  assert.equal(change('priority_changed', {old_value:'P2', new_value:''}), '清除了优先级（原为“中”）');
  assert.equal(change('priority_changed', {old_value:'P2'}), '修改了优先级（原为“中”，新值未记录）');
  assert.equal(change('priority_changed', {}), '修改了优先级（未记录具体变更）');
  assert.equal(change('status_changed', {old_value:'legacy-X', new_value:'closed'}), '将状态从“legacy-X”改为“已关闭”');
  assert.equal(change('status_changed', {new_value:'review'}, {statusLabel:() => '待联调'}), '将状态改为待联调（原值未记录）');
  assert.equal(change('priority_changed', {new_value:'P1'}, {priorityLabel:() => '重要'}), '将优先级改为重要（原值未记录）');
  assert.equal(change('status_changed', {old_value:'',new_value:'in_progress'}), '将状态改为进行中（原值未记录）');
  assert.equal(change('status_changed', {old_value:'new',new_value:''}), '修改了状态（原为“新建”，新值未记录）');
  assert.equal(change('status_changed', {old_value:'new',new_value:'new'}), '保存了状态（前后均为“新建”）');
  assert.equal(change('due_date_changed', {old_value:'',new_value:'2026-11-25'}), '将截止时间从“未设置”改为“2026-11-25”');
  assert.equal(change('group_status_changed', {old_value:'in_progress', new_value:'✅ 已关闭'}), '将状态从“进行中”改为“已关闭”');
  assert.equal(change('group_status_changed', {old_value:'group:8', new_value:'group:9'},
    {bug_groups:[{id:9, name:'✅ 已关闭'}]}), '将状态从“分组 #8”改为“已关闭”');
  assert.equal(change('attached', {}), null);
});

test('reference labels resolve each saved ID independently and never use another project', () => {
  const refs = {users:[{id:1,display_name:'小周'}], versions:[{id:6,name:'其他项目',project_id:9},{id:7,name:'1.2',project_id:1}]};
  const change = (action, values) => describe({target_type:'bug',project_id:1,action,...values},refs);
  assert.equal(change('assignee_changed', {old_value:'1', new_value:'8', new_value_label:'未知成员'}), '将负责人从“小周”改为“成员 #8”');
  assert.equal(change('assignee_changed', {old_value:'1', old_value_label:'历史姓名', new_value:'0'}), '将负责人从“历史姓名”改为“未分配”');
  assert.equal(change('assignee_changed', {old_value:'',new_value:'1'}), '将负责人从“未分配”改为“小周”');
  assert.equal(change('assignee_changed', {new_value:'1'}), '将负责人改为小周（原值未记录）');
  assert.equal(change('assignee_changed', {old_value:'1',old_value_label:'同名成员',new_value:'2',new_value_label:'同名成员'}),
    '将负责人从“同名成员 #1”改为“同名成员 #2”');
  assert.equal(change('followers_changed', {old_value:'[1,9]', new_value:'[]'}), '清除了关注人（原为“小周、成员 #9”）');
  assert.equal(change('followers_changed', {old_value:'[1,9]', old_value_label:'小周', new_value:'[1]'}), '将关注人从“小周、成员 #9”改为“小周”');
  assert.equal(change('found_version_changed', {old_value:'6', new_value:'7'}), '将发现版本从“版本 #6”改为“1.2”');
  assert.equal(change('related_test_case_changed', {old_value:'9', new_value:'0'}), '清除了关联用例（原为“用例 #9”）');
});

test('custom, defect and task fields expose enum, list, rich text and unset values', () => {
  const change = (action, from, to) => describe({action, old_value:from, new_value:to});
  assert.equal(change('custom_field_changed', '{"name":"覆盖范围","value":["A","B"]}', '{"name":"覆盖范围","value":null}'),
    '清除了覆盖范围（原为“A、B”）');
  assert.equal(change('custom_field_changed', '{"name":"数量","value":0}', '{"name":"数量","value":2}'), '将数量从“0”改为“2”');
  assert.equal(change('reproducible_changed', 'false', 'true'), '将是否必现从“否”改为“是”');
  assert.equal(change('type_changed','functional','performance'), '将类型从“功能”改为“性能”');
  assert.equal(change('severity_changed','minor','critical'), '将严重程度从“轻微”改为“严重”');
  assert.equal(change('platforms_changed','["PC"]','["PC","iOS"]'), '将出现平台从“PC”改为“PC、iOS”');
  assert.equal(change('reproduce_steps_changed','打开设置','<div data-pm-rich-text="1"><p>打开列表</p></div>'),
    '将复现步骤从“打开设置”改为“打开列表”');
});

test('date history shows the changed endpoints and reminder in Shanghai time, including removals', () => {
  const before = {field:'due_date',start_at:'2026-11-01T08:30:00+08:00',end_at:'2026-11-01T10:00:00+08:00',remind_at:'2026-11-01T09:45:00+08:00'};
  const after = {...before,end_at:'2026-11-01T05:30:00Z',remind_at:''};
  const dateChange = (prev,next) => describe({action:'date_setting_changed',old_value:JSON.stringify(prev),new_value:JSON.stringify(next)});
  assert.equal(dateChange(before,after), '将截止时间从“2026-11-01 10:00”改为“2026-11-01 13:30”，清除了提醒时间（原为“2026-11-01 09:45”）');
  assert.equal(dateChange(before,{...before,remind_at:''}), '清除了截止时间的提醒时间（原为“2026-11-01 09:45”）');
  assert.equal(dateChange({...before,field:'start_date'}, {...before,field:'start_date',start_at:'2026-11-01T01:40:37Z'}),
    '将开始时间从“2026-11-01 08:30”改为“2026-11-01 09:40:37”');
  const bothChanged = {...before, start_at:'2026-11-02T08:30:00+08:00', end_at:'2026-11-03T10:15:00+08:00'};
  assert.equal(dateChange(before, bothChanged), '将截止时间从“2026-11-01 10:00”改为“2026-11-03 10:15”');
  assert.equal(dateChange({...before,field:'start_date'}, {...bothChanged,field:'start_date'}),
    '将开始时间从“2026-11-01 08:30”改为“2026-11-02 08:30”');
  assert.equal(dateChange(before, {...before,start_at:bothChanged.start_at}), '保存了截止时间设置（截止时间与提醒时间均未变）');
  assert.equal(dateChange({}, {field:'closed_at',start_at:bothChanged.start_at}), '保存了关闭时间设置（未记录具体变更）');
  const legacyEmpty = {field:'', start_at:'', end_at:'', remind_at:''};
  assert.equal(dateChange(legacyEmpty, {...before,remind_at:''}), '将截止时间改为2026-11-01 10:00（原值未记录）');
  assert.equal(dateChange(legacyEmpty, {field:'due_date', end_at:'', remind_at:''}), '保存了截止时间（未设置，原值未记录）');
  const custom = {action:'date_setting_changed', old_value:JSON.stringify({...before,field:'custom:deadline'}),
    new_value:JSON.stringify({...bothChanged,field:'custom:deadline'})};
  assert.equal(describe(custom,{customFieldLabel:key => key === 'custom:deadline' && '交付日期'}),
    '将交付日期从“2026-11-01 10:00”改为“2026-11-03 10:15”');
  assert.match(describe(custom), /custom:deadline从“2026-11-01 10:00”改为“2026-11-03 10:15”/);
  assert.equal(describe({action:'due_date_changed',old_value:'2026-11-25',new_value:''}), '清除了截止时间（原为“2026-11-25”）');
});

test('description history sanitizes rich text and escapes plain text', () => {
  const html = descriptionChangeMarkup({action:'description_changed',old_value:'<img src=x onerror=alert(1)>',new_value:'<div data-pm-rich-text="1"><script>alert(1)</script><p onclick="alert(1)">安全内容</p><a href="javascript:alert(1)">链接</a></div>'});
  assert.match(html, /&lt;img/);
  assert.match(html, /安全内容/);
  assert.doesNotMatch(html, /<script|<img|onclick=|href="javascript:/);
});

test('comment edits and removals show immutable saved bodies, with long changes in a disclosure', () => {
  assert.equal(describe({action:'comment_updated',old_value:'待修复',new_value:'已修复'}), '编辑了评论，将“待修复”改为“已修复”');
  assert.equal(describe({action:'comment_updated',new_value:'已修复'}), '编辑了评论，新正文为“已修复”（原值未记录）');
  assert.equal(describe({action:'comment_deleted',old_value:'曾有复现'}), '删除了评论：“曾有复现”');
  assert.equal(descriptionChangeMarkup({action:'comment_deleted',old_value:'曾有复现'}), '');
  const log = {action:'comment_updated',old_value:'旧内容\n第二行',new_value:'<div data-pm-rich-text="1"><p><b>新内容</b></p><script>danger()</script></div>'};
  assert.equal(describe(log), '编辑了评论');
  const markup = descriptionChangeMarkup(log);
  assert.match(markup, /<details><summary>查看修改前后的评论/);
  assert.match(markup, /修改前[\s\S]*旧内容[\s\S]*修改后[\s\S]*新内容/);
  assert.doesNotMatch(markup, /<script|danger\(\)/);
  const deleted = descriptionChangeMarkup({...log,action:'comment_deleted',new_value:''});
  assert.match(deleted, /被删除的评论[\s\S]*第二行/);
  assert.doesNotMatch(deleted, /修改后/);
});

test('task history includes management changes and isolates the selected project', () => {
  const logs=['task','task_list','task_group','task_field','task_view','bug'].flatMap((target_type,i)=>[1,2].map(project_id=>({id:i+1,target_type,project_id,created_at:'2026-10-29T10:00:00Z'})));
  const selected=sortedActivityItems(logs,'task',1);
  assert.equal(selected.length,5);
  assert(selected.every(log=>log.project_id===1));
  assert.deepEqual(selected.map(log=>log.target_type),['task_view','task_field','task_group','task_list','task']);
});
test('task activity uses readable, historical labels for all new change types', () => {
  assert.equal(describe({target_type:'task_group',action:'updated',old_value:'联调',new_value:'发布'}),'将分组“联调”重命名为“发布”');
  assert.equal(describe({target_type:'task_list',action:'deleted',old_value:'清单A'}),'删除了任务清单：清单A');
  assert.equal(describe({action:'group_status_changed',new_value:'✅ 已解决'}),'将状态改为已解决（原值未记录）');
  assert.equal(describe({action:'custom_field_changed',new_value:'{"name":"版本","value":["1.0","2.0"]}'}),'修改了版本：1.0、2.0（原值未记录）');
  assert.equal(describe({action:'followers_changed',new_value:'[2]',new_value_label:'Alice'}),'修改了关注人：Alice（原值未记录）');
  assert.equal(describe({action:'due_date_changed',new_value:''}),'保存了截止时间（未设置，原值未记录）');
  assert.equal(describe({action:'comment_deleted'}),'删除了评论（原正文未记录）');
  assert.match(describe({action:'date_setting_changed',new_value:'{"field":"due_date","end_at":"2026-11-01T00:00:00+08:00","remind_at":"2026-11-01T10:00:00+08:00"}'}),/截止时间.*2026-11-01.*设置了提醒/);
});
