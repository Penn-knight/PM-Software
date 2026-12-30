import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {renderedImageSource} from '../startup-cache.js';
import {memberAvatarAttributes} from '../member-avatar.js';
import {reminderTimeState,serializeGlobalDateDraft} from '../global-date-panel.js';
import {followCreationStart} from '../work-item-create-defaults.js';
const source=readFileSync(new URL('../app.js',import.meta.url),'utf8').replaceAll('\r\n','\n');
const fn=name=>{const match=new RegExp(`(?:async )?function ${name}\\(`).exec(source);assert.ok(match,name);return source.slice(match.index,source.indexOf('\nfunction ',match.index+match[0].length));};

test('outside click does not discard a subtask date save that is in flight',async()=>{
 let resolve;
 const response=new Promise(done=>resolve=done);
 const anchor={isConnected:true,dataset:{dateEntityType:'task',dateEntityId:'20',dateFieldKey:'due_date'}};
 const session={root:{isConnected:true,contains:()=>false}};
 class Element { closest(){return null;} }
 let pointerdown;
 const bell={dataset:{remindAt:'2026-09-28T09:00:00+08:00'}};
 const ctx=vm.createContext({Element,document:{addEventListener:(_type,handler)=>{pointerdown=handler;},querySelectorAll:selector=>{assert.equal(selector,'[data-reminder-task-id="20"]');return [bell];}},reminderTimeState,state:{activeProjectId:3,projectContextRevision:0,taskDetail:{task:{id:19},subtasks:[{id:20,due_date:'2026-09-28'}]}},taskEditSession:session,taskGlobalDatePanel:{isOpen:()=>true},taskDetailSubtaskDatePanelSequence:0,dateSettingRequestSequence:0,dateSettingResourcePath:()=>'/date-setting',api:()=>response,writeLog(){},commitTaskEditSession(){ctx.taskEditSession=null;},completeTaskDetailSubtaskDateSave(_expected,saved){ctx.state.taskDetail.subtasks[0].due_date=saved.end_at.slice(0,10);}});
 ctx.canProjectAction=code=>code==='policy:deadline';
 ctx.createProjectRequestContext=()=>({projectID:3,isCurrent:()=>true});
 ctx.requestProjectPermissions=async()=>({effective_permissions:{'policy:deadline':true}});
 for(const name of ['verifyDeadlinePermission','saveDateSetting','taskDetailSubtaskDateSaveIsCurrent','persistTaskDetailSubtaskDate'])vm.runInContext(fn(name),ctx);
 const start=source.indexOf('document.addEventListener("pointerdown", (event) => {\n  const target = event.target instanceof Element ? event.target : null;\n  const session = taskEditSession;');
 assert.ok(start>=0);vm.runInContext(source.slice(start,source.indexOf('\n});',start)+4),ctx);
 const expected={projectID:3,projectRevision:0,parentTaskID:19,subtaskID:20,requestToken:1,editSession:session,anchor,currentRequest:()=>1,currentSession:()=>ctx.taskEditSession,currentSubtaskID:()=>20};
 const setting={entity_type:'task',entity_id:20,field_key:'due_date',version:1,end_at:'2026-09-28T00:00:00+08:00'};
 const saving=ctx.persistTaskDetailSubtaskDate(setting,{end_at:'2026-09-30T00:00:00+08:00'},expected);
 pointerdown({target:new Element()});
 assert.equal(ctx.taskEditSession,session,'an outside click must retain the session while its date panel is open');
 resolve({date_setting:{...setting,end_at:'2026-09-30T00:00:00+08:00',version:2}});
 await saving;
 assert.equal(ctx.state.taskDetail.subtasks[0].due_date,'2026-09-30');
 assert.equal(bell.dataset.remindAt,'');
 assert.equal(bell.dataset.reminderState,reminderTimeState(''));
});

test('assigned user remains visible even when not offered as a new assignee',()=>{
 const ctx=vm.createContext({state:{users:[{id:1,display_name:'惠光奇',avatar_url:'/avatar.png'}],user:null},taskDetailSelectableUsers:()=>[],taskDetailValue:String,escapeAttribute:String,escapeHTML:String,memberInitial:name=>name.slice(0,1),renderedImageSource,memberAvatarAttributes});
 for(const name of ['projectIdentityUsers','findUser','renderTaskDetailSubtaskAssignee'])vm.runInContext(fn(name),ctx);
 const assigned=ctx.renderTaskDetailSubtaskAssignee({assignee_id:1});
 assert.match(assigned,/惠光奇/);
 assert.match(assigned,/src="\/avatar.png"/);
 assert.match(ctx.renderTaskDetailSubtaskAssignee({assignee_id:0}),/aria-label="-空-"/);
 assert.match(ctx.renderTaskDetailSubtaskAssignee({assignee_id:99}),/aria-label="用户 #99"/);
});

test('ordinary task title has no child indentation spacer',()=>{
 const ctx=vm.createContext({taskTitleInlineEdit:null,escapeAttribute:String,escapeHTML:String,workItemCountsMarkup:()=>'',canProjectAction:()=>true});
 vm.runInContext(fn('renderTaskTitleCell'),ctx);
 const html=ctx.renderTaskTitleCell({id:19,title:'登陆异常'});
 assert.doesNotMatch(html,/task-tree-toggle-spacer/);
 assert.match(html,/task-tree-root-title/);
});

test('saved subtask date updates both the list and drawer without changing its parent',()=>{
 let rows;
 const ctx=vm.createContext({state:{tasks:[{id:19,due_date:'2026-09-28'},{id:20,due_date:'2026-09-29'}],taskDetail:{subtasks:[{id:20,due_date:'2026-09-29'}]}},taskDetailSubtaskDateSaveIsCurrent:()=>true,taskDateLegacyValue:(_key,saved)=>saved.end_at?.slice(0,10)||'',mergeTaskCenterTask:(task,update)=>task.id===update.id?{...task,...update}:task,saveTaskCenterBootstrapCache(){},endTaskDetailSubtaskEditSession(){},resetTaskDetailSubtaskEditDraft(){},renderTaskDetailDrawer(){},renderTasks:tasks=>{rows=tasks;}});
 vm.runInContext(fn('completeTaskDetailSubtaskDateSave'),ctx);
 for(const date of ['2026-09-30T00:00:00+08:00','']){
  ctx.completeTaskDetailSubtaskDateSave({subtaskID:20},{end_at:date});
  assert.equal(rows?.[1].due_date,date.slice(0,10));
  assert.equal(ctx.state.taskDetail.subtasks[0].due_date,date.slice(0,10));
  assert.equal(rows?.[0].due_date,'2026-09-28');
 }
});

test('new task forms keep the selected deadline when editing the start date', async () => {
 for (const scope of ['quick-create','task-form']) {
  const start='2026-09-02T00:00:00+08:00', end='2026-09-10T23:59:59+08:00';
  const settings={start_date:{start_at:start},due_date:{end_at:end,defaultDueDate:'2026-09-10',remind_at:'2026-09-09T09:00:00+08:00'}};
  const trigger={dataset:{dateScope:scope,dateFieldKey:'start_date'}};
  const dueButton={dataset:{}};
  const taskForm={elements:{start_date:{},due_date:{}},querySelector:()=>dueButton};
  const quick={dateSettings:settings};
  let opened;
  const ctx=vm.createContext({
   state:{dateAccessRevision:0},elements:{taskForm},taskQuickCreateDraft:quick,taskCreateDateSettings:settings,
   followCreationStart,sharedTaskDatePanel:()=>({open:options=>{opened=options;}}),
   getTaskFieldOrder:()=>[],renderTaskQuickCreateRow:()=>{},
  });
  for (const name of ['taskDateLegacyValue','saveTaskCreationRange','openTaskDatePanel']) vm.runInContext(fn(name),ctx);
  await ctx.openTaskDatePanel(trigger);
  assert.equal(opened.value.end_at,end);
  const selected='2026-09-21T18:00:00+08:00';
  await opened.onSave({start_at:'2026-09-14T09:00:00+08:00',end_at:selected,remind_at:''},{endSelected:true});
  assert.equal(settings.due_date.end_at,selected);
  assert.equal(settings.due_date.defaultDueDate,undefined);
  assert.equal(settings.due_date.remind_at,'2026-09-09T09:00:00+08:00');
  if(scope==='quick-create') {
   assert.equal(quick.startDate,'2026-09-14');
   assert.equal(quick.dueDate,'2026-09-21');
  } else {
   assert.equal(taskForm.elements.start_date.value,'2026-09-14');
   assert.equal(taskForm.elements.due_date.value,'2026-09-21');
   assert.equal(dueButton.dataset.deadlineDate,'2026-09-21');
   assert.equal(dueButton.textContent,'2026-09-21');
  }
  await ctx.openTaskDatePanel(trigger);
  assert.equal(opened.value.end_at,selected);
  await opened.onSave({...opened.value,start_at:'2026-09-15T09:00:00+08:00'},{endSelected:false});
  assert.equal(settings.due_date.end_at,selected);
 }
});

test('opening either built-in task date prefills both stored endpoints', async () => {
 for (const fieldKey of ['start_date', 'due_date']) {
  let opened;
  const persisted = [];
  const merged = [];
  const trigger = {isConnected:true,dataset:{dateEntityId:'42',dateFieldKey:fieldKey}};
  const ctx = vm.createContext({
   serializeGlobalDateDraft, configuredProjectPolicy:()=>true,
   state:{tasks:[{id:42,project_id:1,created_by:7,start_date:'2026-09-07',due_date:'2026-09-16'}],activeProjectId:1,user:{id:7,company_role:'member'}},
   taskDetailCurrentRequest:0,taskEditSession:null,
   resolveConnectedTaskDateTrigger:value=>value,
   loadDateSetting:async (_type,_id,key)=>({field_key:key,start_at:key==='start_date'?'2026-09-07T09:00:00+08:00':null,end_at:key==='due_date'?'2026-09-16T18:00:00+08:00':null,version:1}),
   sharedTaskDatePanel:()=>({open:value=>{opened=value;}}),
   saveDateSetting:async value=>{persisted.push(value);return value;},
   mergeTaskDateSetting:(_id,key,value)=>merged.push({key,value}),
  });
  vm.runInContext(fn('canEditWorkItemDates'),ctx);
  vm.runInContext(fn('openTaskDatePanel'),ctx);
  await ctx.openTaskDatePanel(trigger);
  assert.equal(opened.value.start_at,'2026-09-07T09:00:00+08:00');
  assert.equal(opened.value.end_at,'2026-09-16T18:00:00+08:00');
  assert.equal(opened.primaryDateField,fieldKey==='start_date'?'startDate':'endDate');
  await opened.onSave({start_at:'2026-09-10T00:00:00+08:00',end_at:'2026-09-30T00:00:00+08:00',remind_at:''});
  assert.equal(persisted.length,2);
  assert.deepEqual(persisted.map(value=>value.field_key).sort(),['due_date','start_date']);
  for(const value of persisted){
   assert.equal(value.start_at,'2026-09-10T00:00:00+08:00');
   assert.equal(value.end_at,'2026-09-30T00:00:00+08:00');
  }
  assert.equal(merged.length,2);
  await ctx.openTaskDatePanel(trigger);
  persisted.length = 0;
  const changed = fieldKey === 'start_date' ? {start_at:'2026-09-08T00:00:00+08:00'} : {end_at:'2026-09-17T00:00:00+08:00'};
  await opened.onSave({...serializeGlobalDateDraft(opened.value), ...changed});
  assert.deepEqual(persisted.map(value => value.field_key), [fieldKey]);
 }
});
