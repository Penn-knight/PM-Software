import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { renderedImageSource } from '../startup-cache.js';
import { memberAvatarAttributes } from '../member-avatar.js';
import { groupStatusMeaning, taskGroupStatusOptions } from '../task-group-status.js';
import { workItemCreationDates, followCreationStart } from '../work-item-create-defaults.js';
const source = readFileSync(new URL('../app.js', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
function fn(name) {
  const match = new RegExp(`(?:async )?function ${name}\\(`).exec(source);
  assert.ok(match, name);
  return source.slice(match.index, source.indexOf('\nfunction ', match.index + match[0].length));
}
function setup(overrides = {}) {
  const input = {value:'新建任务',removeAttribute(){},setAttribute(){},focus(){}};
  const ctx = vm.createContext({
    state:{user:{id:7,display_name:'当前用户'},users:[{id:7,display_name:'当前用户'}],activeProjectId:3,taskCenterTaskListID:9,tasks:[],taskGroups:[
      {id:40,project_id:4,task_list_id:9,name:'待开始'},
      {id:30,project_id:3,task_list_id:8,name:'待开始'},
      {id:21,project_id:3,task_list_id:9,name:'进行中'},
      {id:22,project_id:3,task_list_id:9,name:'❓待开始'},
    ]},
    canProjectAction:()=>true,
    selectedTaskCreationList:()=>({id:9,project_id:3,parent_id:1}),
    workItemCreationDates:()=>workItemCreationDates(new Date('2026-09-06T16:00:00Z')), findUser:()=>null,
    globalAssigneeCandidatesForProject:()=>[{id:7}],
    configuredTaskOptions: key => [{value:key==='priority'?'P1':'new',label:key==='priority'?'高':'新建'}],
    groupStatusMeaning,taskGroupStatusOptions,
    taskPriorityOption:()=>({value:'P1',label:'高',tone:'p1',color:'#b49b26'}), taskUserDisplayName:()=> '当前用户',
    escapeHTML:String, escapeAttribute:String, renderedImageSource, memberAvatarAttributes, taskFieldDefinitions:{},
    taskQuickCreateOpen:true, taskQuickCreateSubmitting:false, taskQuickCreateDraft:null,
    elements:{taskQuickCreateRows:{hidden:false,innerHTML:''}}, $:()=> input,
    getTaskFieldOrder:()=>['title','status','priority','creator'],taskFieldVisibility:new Set(['title','status','priority','creator']),
    showAppToast(){},writeLog(){},renderTasks(){},saveWorkspaceBootstrapCache(){},revealTaskGroupForCurrentView(){},requestAnimationFrame(){},
    createProjectRequestContext:projectID=>({projectID,isCurrent:()=>true}),
    setTimeout,boardStatusRevision:{task:0},saveTaskCenterBootstrapCache(){},loadTaskBoard:async()=>{},loadTaskActivity:async()=>{},
    ...overrides,
  });
  for(const name of ['taskTableColumnOrder','memberInitial','taskTableMemberAvatar','renderTaskTableMemberIdentity','globalTaskAssigneeIdentityMarkup','defaultTaskCreationGroup','taskStatusOption','createTaskQuickCreateDraft','syncTaskQuickCreateTitle','taskDateSettingDraft','taskQuickCreateDateSettingsPayload','renderTaskQuickCreateField','renderTaskQuickCreateRow','closeTaskQuickCreateRow','submitTaskQuickCreate']) vm.runInContext(fn(name),ctx);
  vm.runInContext(fn('publishCreatedTask'),ctx);
  vm.runInContext(fn('defaultTaskAssigneeID'),ctx);
  ctx.taskQuickCreateDraft=ctx.createTaskQuickCreateDraft();
  return {ctx,input};
}

test('quick-create assignee uses the shared visible picker',()=>{
 const {ctx}=setup({findUser:()=>({id:7,display_name:'当前用户'})});
 ctx.taskQuickCreateDraft.assigneeID='7';
 const markup=ctx.renderTaskQuickCreateField('assignee');
 assert.match(markup,/data-global-assignee-trigger/);
 assert.match(markup,/data-assignee-scope="task-quick-create"/);
 assert.match(markup,/当前用户/);
 assert.doesNotMatch(markup,/<select/);
});
test('quick create shows automatic metadata and editable priority',()=>{
  const {ctx}=setup();
  assert.equal(ctx.taskQuickCreateDraft.status,'new');
  assert.ok(ctx.taskQuickCreateDraft.priority);
  assert.equal(ctx.taskQuickCreateDraft.assigneeID,'7');
  assert.equal(ctx.taskQuickCreateDraft.taskListID,9);
  assert.equal(ctx.taskQuickCreateDraft.taskGroupID,22,'creation selects the waiting group in the current project and child list');
  assert.equal(ctx.taskQuickCreateDraft.startDate,'2026-09-07');
  assert.equal(ctx.taskQuickCreateDraft.dueDate,'2026-09-14');
  assert.equal(ctx.taskQuickCreateDraft.dateSettings.start_date.start_at,'2026-09-07T00:00:00+08:00');
  assert.equal(ctx.taskQuickCreateDraft.dateSettings.due_date.end_at,'2026-09-14T23:59:59+08:00');
  assert.doesNotMatch(ctx.renderTaskQuickCreateField('assignee'),/task-quick-create-assignee-avatar-tag/);
  assert.match(ctx.renderTaskQuickCreateField('creator'),/当前用户/);
  assert.match(ctx.renderTaskQuickCreateField('creator'),/task-table-member-avatar/);
  ctx.state.user.avatar_url='/avatar/current.png';
  assert.match(ctx.renderTaskQuickCreateField('creator'),/<span class="task-table-member-avatar"\s+aria-hidden="true"><img src="\/avatar\/current.png"/);
  assert.match(ctx.renderTaskQuickCreateField('task-id'),/自动生成/);
  assert.match(ctx.renderTaskQuickCreateField('status'),/待开始/);
  assert.doesNotMatch(ctx.renderTaskQuickCreateField('status'),/❓|进行中/);
  assert.doesNotMatch(ctx.renderTaskQuickCreateField('status'),/<select|<input/);
  assert.match(ctx.renderTaskQuickCreateField('priority'),/data-task-quick-create-field="priority"/);
});
test('outside click saves selected fields in current list and displays returned server task',async()=>{
  let request;let rendered;
  const {ctx}=setup({api:async(url,options)=>{request={url,...options};return {task:{id:123,title:options.body.title,created_by:7,status:'new',...options.body}};},renderTasks:tasks=>{rendered=tasks;}});
  ctx.taskQuickCreateDraft.priority='P1';
  ctx.taskQuickCreateDraft.assigneeID='8';
  const start=source.indexOf('on(document, "click", async (event) => {\n  if (!taskQuickCreateOpen');
  let click; ctx.document={};ctx.on=(_root,_name,callback)=>{click=callback;};ctx.isTaskQuickCreateScrollbarEvent=()=>false;
  vm.runInContext(source.slice(start,source.indexOf('\n});',start)+4),ctx);
  await click({button:0,target:{closest:()=>null}});
  assert.equal(request.body.status,'new'); assert.equal(request.body.priority,'P1');
  assert.equal(request.body.assignee_id,8); assert.equal(request.body.task_list_id,9);
  assert.equal(request.body.task_group_id,22);
  assert.equal(request.body.module_id??0,0); assert.equal(request.body.version_id??0,0);
  assert.equal('id' in request.body,false); assert.equal('created_by' in request.body,false);
  assert.equal(ctx.taskQuickCreateOpen,false);
  assert.equal(rendered[0].id,123);
});

test('Shanghai creation dates cross year boundaries and move only an automatic due date',()=>{
  const dates=workItemCreationDates(new Date('2026-12-30T16:15:00Z'));
  assert.deepEqual(dates,{startDate:'2026-12-31',dueDate:'2027-01-07'});
  const automatic={defaultDueDate:dates.dueDate,end_at:''};
  const afternoon='2027-01-09T16:30:00+08:00';
  assert.equal(followCreationStart(automatic,afternoon.slice(0,10)),'2027-01-09');
  assert.equal(automatic.end_at,'2027-01-09T23:59:59+08:00');
  assert.ok(Date.parse(automatic.end_at)>Date.parse(afternoon));
  assert.equal(followCreationStart(automatic,''),dates.dueDate);
  for(const manualEnd of ['','2027-01-20T08:30:00+08:00']){
    const manual={end_at:manualEnd};
    assert.equal(followCreationStart(manual,'2027-01-15'),'');
    assert.equal(manual.end_at,manualEnd);
  }
});

test('assignment defaults honor permission and use the lowest eligible ID when the creator is unavailable',()=>{
  assert.equal(setup({canProjectAction:()=>false}).ctx.taskQuickCreateDraft.assigneeID,'');
  assert.equal(setup({globalAssigneeCandidatesForProject:()=>[{id:13},{id:9}]}).ctx.taskQuickCreateDraft.assigneeID,'9');
});
test('failed create keeps input and a visible retry error',async()=>{
  const {ctx,input}=setup({api:async()=>{throw new Error('服务暂时不可用');}});
  await ctx.submitTaskQuickCreate();
  assert.equal(ctx.taskQuickCreateOpen,true);assert.equal(ctx.taskQuickCreateDraft.title,input.value);
  assert.equal(ctx.taskQuickCreateSubmitting,false);
  assert.match(ctx.elements.taskQuickCreateRows.innerHTML,/role="alert"/);
  assert.match(ctx.elements.taskQuickCreateRows.innerHTML,/服务暂时不可用/);
});
test('background row render preserves typed title before replacing input',()=>{
  const {ctx,input}=setup();input.value='还没触发 change 的标题';
  ctx.renderTaskQuickCreateRow(['title','status']);
  assert.equal(ctx.taskQuickCreateDraft.title,input.value);
  assert.match(ctx.elements.taskQuickCreateRows.innerHTML,/还没触发 change 的标题/);
});
test('a confirmed task is available while secondary views are still loading',async()=>{
  const notices=[];
  let body;
  const {ctx}=setup({api:async(_url,options)=>{body=options.body;return {task:{id:123,title:'新建任务'}};},loadTaskBoard:()=>new Promise(()=>{}),showAppToast:message=>notices.push(message)});
  await ctx.submitTaskQuickCreate();
  assert.equal(body.assignee_id,7);
  assert.equal(body.task_list_id,9);
  assert.equal(body.start_date,'2026-09-07');
  assert.equal(body.due_date,'2026-09-14');
  assert.equal(body.date_settings.start_date.start_at,'2026-09-07T00:00:00+08:00');
  assert.equal('defaultDueDate' in body.date_settings.due_date, false);
  assert.equal(ctx.taskQuickCreateOpen,false);assert.equal(ctx.taskQuickCreateDraft,null);
  assert.equal(ctx.state.tasks[0].id,123); assert.ok(notices.some(message=>message.includes('已创建')));
});
test('repeated outside submission and Escape cannot discard an in-flight draft',async()=>{
  let resolve;let count=0;
  const pending=new Promise(done=>{resolve=done;});
  const {ctx}=setup({api:async()=>{count++;return pending;}});
  const first=ctx.submitTaskQuickCreate();
  assert.match(ctx.elements.taskQuickCreateRows.innerHTML,/aria-busy="true" inert/);
  await ctx.submitTaskQuickCreate();ctx.closeTaskQuickCreateRow();
  assert.equal(count,1);assert.equal(ctx.taskQuickCreateOpen,true);assert.ok(ctx.taskQuickCreateDraft);
  resolve({task:{id:123}});await first;
  assert.equal(ctx.taskQuickCreateOpen,false);
});
test('render failure after persistence still reports the server task as saved',async()=>{
  const notices=[];
  const {ctx}=setup({api:async()=>({task:{id:123}}),renderTasks:()=>{throw new Error('render failed');},showAppToast:message=>notices.push(message)});
  await ctx.submitTaskQuickCreate();
  assert.equal(ctx.taskQuickCreateDraft,null);
  assert.ok(notices.some(message=>message.includes('#123 已创建并保存')));
  assert.ok(notices.every(message=>!message.includes('创建任务失败')));
});
test('project switches never submit an old draft to the newly selected project',async()=>{
  let count=0;
  const {ctx}=setup({api:async()=>{count++;},createProjectRequestContext:()=>({isCurrent:()=>false})});
  ctx.state.activeProjectId=4;
  await ctx.submitTaskQuickCreate();
  assert.equal(count,0);assert.equal(ctx.taskQuickCreateOpen,true);
  assert.match(ctx.elements.taskQuickCreateRows.innerHTML,/项目已切换/);
});
test('revoking task creation pauses the active draft and restoring grants lets it be submitted once',async()=>{
  let allowed = true;
  const writes = [];
  const {ctx,input} = setup({
    api:async(path,{body})=>{writes.push({path,body});return {task:{id:123}};},
    canProjectAction:()=>allowed,
    document:{querySelector:()=>null,getElementById:()=>null},
    closeTaskCreateMenu(){},closeTaskGroupMenu(){},
  });
  vm.runInContext(fn('renderTaskCreationVisibility'),ctx);
  input.value='保留的标题';
  const draft = ctx.taskQuickCreateDraft;
  draft.priority='P1';
  allowed=false;
  ctx.renderTaskCreationVisibility();
  ctx.renderTaskQuickCreateRow(['title','priority']);
  assert.equal(ctx.taskQuickCreateDraft,draft);
  assert.match(ctx.elements.taskQuickCreateRows.innerHTML,/aria-busy="false" inert/);
  assert.match(ctx.elements.taskQuickCreateRows.innerHTML,/data-discard-task-draft/);
  await ctx.submitTaskQuickCreate();
  assert.equal(writes.length,0);
  allowed=true;
  ctx.renderTaskCreationVisibility();
  ctx.renderTaskQuickCreateRow(['title','priority']);
  assert.doesNotMatch(ctx.elements.taskQuickCreateRows.innerHTML,/ inert|data-discard-task-draft/);
  assert.match(ctx.elements.taskQuickCreateRows.innerHTML,/保留的标题/);
  assert.equal(writes.length,0);
  await ctx.submitTaskQuickCreate();
  assert.equal(writes.length,1);
  assert.equal(writes[0].body.title,'保留的标题');
  assert.equal(writes[0].body.priority,'P1');
});
test('selected dates are sent unchanged and invalid date ranges retain the draft',async()=>{
  let body;
  const {ctx}=setup({api:async(_url,options)=>{body=options.body;return {task:{id:123}};}});
  ctx.taskQuickCreateDraft.startDate='2026-09-09';ctx.taskQuickCreateDraft.dueDate='2026-09-08';
  await ctx.submitTaskQuickCreate();assert.equal(body,undefined);assert.equal(ctx.taskQuickCreateOpen,true);
  ctx.taskQuickCreateDraft.dueDate='2026-09-10';
  ctx.taskQuickCreateDraft.dateSettings.start_date.start_at='2026-09-09T00:00:00+08:00';
  ctx.taskQuickCreateDraft.dateSettings.due_date.end_at='2026-09-10T00:00:00+08:00';
  await ctx.submitTaskQuickCreate();
  assert.equal(body.start_date,'2026-09-09');assert.equal(body.due_date,'2026-09-10');
  assert.equal(body.date_settings.due_date.end_at,'2026-09-10T00:00:00+08:00');
});
