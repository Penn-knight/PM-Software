import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {serializeGlobalDateDraft} from '../global-date-panel.js';
function dateContext(values) {
 return vm.createContext({
  state:{},configuredProjectPolicy:()=>true,canProjectAction:()=>true,serializeGlobalDateDraft,
  requestProjectPermissions:async()=>({effective_permissions:{'policy:deadline':true}}),
  ...values,
 });
}
const source=readFileSync(new URL('../app.js',import.meta.url),'utf8');
const fn=name=>{const match=new RegExp(`(?:async )?function ${name}\\(`).exec(source);assert.ok(match,name);return source.slice(match.index,source.indexOf('\nfunction ',match.index+match[0].length));};

test('bug list date cells use the shared date trigger instead of native date editing',()=>{
 const ctx=dateContext({emptyDateIcon:()=>"<svg></svg>"});
 for (const name of ['deadlineAttributes','renderBugFixedFieldCell']) vm.runInContext(fn(name),ctx);
 for(const [key,field] of [['start-at','start_date'],['due-at','due_date']]){
  const html=ctx.renderBugFixedFieldCell(key,{[key]:'-'},{id:100001});
  assert.match(html,/data-global-date-trigger/);
  assert.match(html,new RegExp(`data-date-field-key="${field}"`));
  assert.match(html,/data-date-entity-type="bug"/);
  assert.doesNotMatch(html,/data-bug-inline-field/);
 }
});

for(const field of ['due_date','closed_at']) for(const scope of ['bug-table','bug-detail']) test(`${scope} ${field} saves time, reminder and clearing through the task date adapter`,async()=>{
 let panel,stored={entity_type:'bug',entity_id:100001,field_key:field,version:0,start_at:null,end_at:null,remind_at:null};
 const calls=[];
 const trigger={isConnected:true,dataset:{dateScope:scope,dateEntityType:'bug',dateEntityId:'100001',dateFieldKey:field}};
 const bug={id:100001,project_id:3,created_by:7,[field]:''};
 const ctx=dateContext({state:{activeProjectId:3,projectContextRevision:1,bugs:[bug],bugDetail:{bug:{...bug}}},bugDatePanelSequence:0,bugMutationContextEpoch:1,bugDetailSessionVersion:1,bugDetailEditingField:'',bugDetailPendingCommits:new Set(),dateSettingRequestSequence:0,createProjectRequestContext:()=>({projectID:3,isCurrent:()=>true}),bugDetailCloseIsLocked:()=>false,resolveConnectedTaskDateTrigger:()=>trigger,sharedTaskDatePanel:()=>({open:options=>{panel=options;}}),commitBugDetailEditor:async()=>true,enqueueBugMutation:(_id,write)=>write(),commitBugListWrite:rows=>{ctx.state.bugs=rows;},renderBugs(){},renderBugDetailDrawer(){},saveWorkspaceBootstrapCache(){},taskDateLegacyValue:(_field,next)=>next.end_at?.slice(0,10)||'',api:async(path,options)=>{calls.push({path,options});if(options){stored={...stored,...options.body,version:stored.version+1};}return {date_setting: !options && !path.endsWith("/"+field) ? {...stored,field_key:"start_date",start_at:null,end_at:null,version:0} : {...stored}};}});
 ctx.state.user={id:7,company_role:'member'};
 for(const name of ['canEditWorkItemDates','dateSettingResourcePath','loadDateSetting','verifyDeadlinePermission','saveDateSetting','trackBugDetailPendingCommit','mergeBugDateSetting','openBugDatePanel'])vm.runInContext(fn(name),ctx);
 assert.equal(await ctx.openBugDatePanel(trigger),true);
 assert.equal(panel.primaryDateField,'endDate');
 const saving=panel.onSave({end_at:'2099-09-20T18:30:00+08:00',remind_at:'2099-09-20T18:00:00+08:00'});
 if(scope==='bug-detail'){
  const record=[...ctx.bugDetailPendingCommits][0];
  assert.equal(record.bugID,100001);assert.equal(record.sessionVersion,1);
  assert.ok(record.promise);
 }
 await saving;
 assert.equal(calls.find(call=>call.options?.method==="PUT").path,`/api/v1/date-settings/bug/100001/${field}`);
 assert.equal(calls.find(call=>call.options?.method==="PUT").options.method,'PUT');
 assert.equal(stored.end_at,'2099-09-20T18:30:00+08:00');
 assert.equal(ctx.state.bugs[0][field],field==='closed_at'?'2099-09-20T18:30:00+08:00':'2099-09-20');
 assert.equal(ctx.state.bugDetail.bug[field],field==='closed_at'?'2099-09-20T18:30:00+08:00':'2099-09-20');
 await ctx.openBugDatePanel(trigger);
 assert.equal(panel.value.remind_at,'2099-09-20T18:00:00+08:00');
 assert.equal(panel.value.version,1);
 await panel.onSave({start_at:'',end_at:'',remind_at:''});
 assert.equal(stored.end_at,null);
 assert.equal(stored.remind_at,null);
 assert.equal(ctx.state.bugs[0][field],'');
 assert.equal(ctx.bugDetailPendingCommits.size,0);
 await ctx.openBugDatePanel(trigger);
 ctx.bugMutationContextEpoch++;
 const beforeStaleSave=calls.length;
 await assert.rejects(panel.onSave({end_at:'2099-09-21T00:00:00+08:00'}),/已失效/);
 assert.equal(calls.length,beforeStaleSave,'a closed or switched project cannot write through an old panel');
});

test('defect date reminders navigate to the matching defect detail',async()=>{
 let opened,view;
 const context={projectID:3,isCurrent:()=>true};
 const ctx=dateContext({switchActiveProject:async()=>context,setView:value=>{view=value;},loadWorkItemDetail:async(type,id,received)=>{assert.equal(type,'bug');assert.equal(id,100001);assert.equal(received,context);return {bug:{id,project_id:3}};},openBugDetailDrawer:detail=>{opened=detail;}});
 vm.runInContext(fn('navigateDateReminder'),ctx);
 ctx.state={user:{id:7}};
 await ctx.navigateDateReminder({entity_type:'bug',entity_id:100001,project_id:3});
 assert.equal(view,'bugs');assert.equal(opened.bug.id,100001);
});

for (const field of ['start_date','due_date']) test(`${field} loads both endpoints, preserves unchanged dates and allows reversed ranges`,async()=>{
 let panel;const writes=[];
 const settings={start_date:{field_key:'start_date',start_at:'2026-09-08T00:00:00+08:00',end_at:null,version:2},due_date:{field_key:'due_date',start_at:null,end_at:'2026-09-30T00:00:00+08:00',version:3}};
 const bug={id:1,project_id:3,created_by:7,start_date:'2026-09-08',due_date:'2026-09-30'};
 const trigger={dataset:{dateEntityId:'1',dateFieldKey:field,dateScope:'bug-table'}};
 const ctx=dateContext({state:{bugs:[bug],projectContextRevision:1},bugDatePanelSequence:0,bugMutationContextEpoch:1,bugDetailSessionVersion:1,createProjectRequestContext:()=>({projectID:3,isCurrent:()=>true}),loadDateSetting:async(_t,_id,key)=>({...settings[key]}),resolveConnectedTaskDateTrigger:()=>trigger,sharedTaskDatePanel:()=>({open:options=>panel=options}),enqueueBugMutation:(_id,write)=>write(),mergeBugDateSetting(){},saveDateSetting:async draft=>{writes.push({...draft});return {...draft,version:draft.version+1};}});
 ctx.state.user={id:7,company_role:'member'};
 ctx.state.activeProjectId=3;
 vm.runInContext(fn('canEditWorkItemDates'),ctx);
 vm.runInContext(fn('openBugDatePanel'),ctx);
 await ctx.openBugDatePanel(trigger);
 assert.equal(panel.value.start_at,settings.start_date.start_at);
 assert.equal(panel.value.end_at,settings.due_date.end_at);
 const valid={start_at:'2026-09-10T00:00:00+08:00',end_at:settings.due_date.end_at};
 if(field==='due_date') valid.start_at=settings.start_date.start_at;
 await panel.onSave(valid);
 assert.equal(writes.length,1);assert.equal(writes[0].field_key,field);
 const count=writes.length;
 await panel.onSave({start_at:'2026-10-20T00:00:00+08:00',end_at:'2026-09-30T00:00:00+08:00'});
 assert.ok(writes.length > count);
 await panel.onSave({start_at:'2026-10-20T00:00:00+08:00',end_at:'2026-10-21T00:00:00+08:00'});
 assert.ok(writes.some(write=>write.end_at==='2026-10-21T00:00:00+08:00'));
 await panel.onSave({start_at:'2026-10-20T00:00:00+08:00',end_at:'2026-10-20T00:00:00+08:00'});
});

test('shared task and defect date permissions allow only administrators, project owners, creators and assignees',()=>{
 const ctx=dateContext({});
 vm.runInContext(fn('canEditWorkItemDates'),ctx);
 const item={id:1,project_id:3,created_by:7,assignee_id:9};
 const cases=[
  ['enterprise administrator',{id:8,company_role:'admin'},[],[],true],
  ['super administrator',{id:8,company_role:'super_admin'},[],[],true],
  ['project owner',{id:8,company_role:'member'},[{id:3,owner_id:8}],[],true],
  ['owner membership',{id:8,company_role:'member'},[],[{project_id:3,user_id:8,role:'owner'}],true],
  ['creator',{id:7,company_role:'member'},[],[],true],
  ['assignee',{id:9,company_role:'member'},[],[],true],
  ['ordinary member',{id:8,company_role:'member'},[],[{project_id:3,user_id:8,role:'member'}],false],
  ['owner of another project',{id:8,company_role:'member'},[{id:4,owner_id:8}],[{project_id:4,user_id:8,role:'owner'}],false],
  ['signed out',null,[],[],false],
 ];
 for(const [name,user,projects,members,allowed] of cases){
  assert.equal(ctx.canEditWorkItemDates(item,{activeProjectId:3,user,projects,members}),allowed,name);
 }
 assert.equal(ctx.canEditWorkItemDates(item,{activeProjectId:4,user:{id:8,company_role:'admin'}}),false,'a stale control from another project is denied');
});

for(const field of ['start_date','due_date']) for(const scope of ['bug-table','bug-detail']) test(`${scope} ${field} denies unauthorized edits before opening, loading or saving`,async()=>{
 const bug={id:1,project_id:3,created_by:7,assignee_id:9,start_date:'2026-09-08',due_date:'2026-09-30'};
 const trigger={dataset:{dateEntityId:'1',dateFieldKey:field,dateScope:scope}};
 const calls=[];
 const messages=[];
 let panel;
 const ctx=dateContext({
  state:{activeProjectId:3,user:{id:8,company_role:'member'},bugs:[bug],bugDetail:{bug:{...bug}},projects:[{id:3,owner_id:10}],members:[{project_id:3,user_id:8,role:'member'}]},
  bugDetailCloseIsLocked:()=>false,
  showAppToast:(message,error)=>messages.push({message,error}),
  createProjectRequestContext:()=>{calls.push('context');return {projectID:3,isCurrent:()=>true};},
  sharedTaskDatePanel:()=>({open:options=>{calls.push('open');panel=options;}}),
  loadDateSetting:async()=>{calls.push('load');return {};},
  saveDateSetting:async()=>{calls.push('save');return {};},
  enqueueBugMutation:(_id,write)=>{calls.push('mutation');return write();},
 });
 vm.runInContext(fn('canEditWorkItemDates'),ctx);
 vm.runInContext(fn('openBugDatePanel'),ctx);
 assert.equal(await ctx.openBugDatePanel(trigger),false);
 assert.equal(panel,undefined,'a denied date control must not expose a save callback');
 assert.deepEqual(calls,[],'permission denial must happen before requests and mutations');
 assert.equal(messages.length,1);
 assert.match(messages[0].message,/仅企业管理员、项目拥有者、创建者和负责人/);
 assert.equal(messages[0].error,true);
 assert.equal(bug.start_date,'2026-09-08');
 assert.equal(bug.due_date,'2026-09-30');
});
