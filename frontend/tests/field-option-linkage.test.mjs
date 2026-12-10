import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {activeFieldOptions, buildFieldOptions, fieldColor} from '../field-option-config.js';

const source = readFileSync(new URL('../app.js',import.meta.url),'utf8');
function functionSource(name) {
  const asyncStart = source.indexOf(`async function ${name}(`);
  const start = asyncStart >= 0 ? asyncStart : source.indexOf(`function ${name}(`);
  assert.ok(start >= 0, name);
  const following = source.slice(start + 1).search(/\n(?:async )?function /);
  return source.slice(start, following < 0 ? undefined : start + 1 + following);
}

async function setup({failure, switchAfterSave=false}={}) {
  const events = [];
  const old = {version:3,options:[{id:'功能',label:'功能',color:'blue',position:0,active:true}]};
  const cache = new Map([['7/bug/type',old]]);
  const access = {current:true, allowed:true};
  let popover;
  const context = vm.createContext({
    linkedBugVersionFields:()=>[], projectFieldNameConflict:()=>false,
    canManageFields:()=>access.allowed, taskCustomFieldTarget:'bug', taskCreatedFields:[],
    createProjectRequestContext:()=>({projectID:7,isCurrent:()=>access.current}),
    loadProjectSystemFieldConfigurations:async()=>{}, configuredSystemField:()=>old, systemFieldOverride:()=>null,
    openFieldCreatePopover:options=>{popover=options;return null;},
    fieldColorPicker:{},fieldColors:{},taskFieldDeleteIconMarkup:()=>'',
    projectSystemFieldConfigs:cache,systemFieldOverrides:{},state:{bugs:[],tasks:[]},
    activeFieldOptions,buildFieldOptions,fieldColor,
    api:async(path,options)=>{
      events.push({path,options});
      if(switchAfterSave) access.current=false;
      if(failure)throw failure;
      return {field_configuration:{...old,version:4,options:options.body.options}};
    },
    rememberCurrentFieldConfigurations:()=>events.push('remember-latest'),
    saveSystemFieldLabels:()=>events.push('persist-labels'),
    registerAttachedTaskCustomFields:()=>events.push('task-registry'),
    registerAttachedBugCustomFields:()=>events.push('bug-registry'),
    saveTaskCustomFields:()=>events.push('persist-fields'),
    applySystemFieldLabels:()=>events.push('headers'),
    syncConfiguredFieldFormOptions:()=>events.push('forms'),
    renderTaskFieldConfiguration:()=>events.push('task-field-menu'),
    syncBugColumnMenuFromHeaders:()=>events.push('field-menu'),
    renderBugs:()=>events.push('bug-list'),renderTasks:()=>events.push('task-list'),
  });
  for(const name of ['fieldLayoutSystemKey','editFieldFromLayout']) vm.runInContext(functionSource(name),context);
  await context.editFieldFromLayout('bug','type',{}, {label:'类型',type:'single-select',options:[]});
  assert.ok(popover, 'the field manager must open the current popover directly');
  const draft={title:'缺陷分类',type:'single-select',options:['功能测试'],metadata:[{...old.options[0],color:'teal'}]};
  return {save:()=>popover.save(draft),events,context,cache,old,popover,access};
}

test('current system editor preserves real IDs and synchronizes all linked views before resolving',async()=>{
  const subject=await setup();
  assert.equal(subject.popover.lockedType,true);
  assert.equal(subject.popover.initial.metadata[0].id,'功能');
  assert.equal(await subject.save(),'type');
  const request=subject.events[0];
  assert.equal(request.path,'/api/v1/projects/7/field-configurations/bug/type');
  assert.equal(request.options.method,'PATCH');
  assert.equal(request.options.body.expected_version,3);
  assert.equal(request.options.body.options[0].id,'功能');
  assert.equal(subject.cache.get('7/bug/type').options[0].color,'teal');
  assert.equal(subject.cache.get('7/bug/type').options[0].label,'功能测试');
  assert.equal(subject.context.systemFieldOverrides['7/bug/type'].label,'缺陷分类');
  assert.deepEqual(subject.events.slice(1),['persist-labels','task-registry','bug-registry','persist-fields','headers','forms','task-field-menu','field-menu','task-list','bug-list']);
});

test('failed save preserves original configuration and propagates feedback to the current popover',async()=>{
  const subject=await setup({failure:new Error('无法连接')});
  await assert.rejects(subject.save(),/无法连接/);
  assert.equal(subject.cache.get('7/bug/type'),subject.old);
  assert.equal(subject.events.length,1);
  assert.equal(Object.keys(subject.context.systemFieldOverrides).length,0);
});

test('late response cannot update labels or rows in a different project',async()=>{
  const subject=await setup({switchAfterSave:true});
  await assert.rejects(subject.save(),/项目或权限已变更/);
  assert.equal(subject.events.length,1);
  assert.equal(subject.cache.get('7/bug/type'),subject.old);
  assert.equal(Object.keys(subject.context.systemFieldOverrides).length,0);
});

test('version conflict remembers the current configuration and blocks stale retries until reopened',async()=>{
  const latest={version:5,options:[{id:'功能',label:'其他人的修改',color:'green',position:0,active:true}]};
  const failure=Object.assign(new Error('version conflict'),{data:{field_configuration:latest}});
  const subject=await setup({failure});
  await assert.rejects(subject.save(),/字段已被其他人修改，请取消后重新编辑/);
  assert.equal(subject.cache.get('7/bug/type').version,5);
  assert.equal(subject.cache.get('7/bug/type').options[0].label,'其他人的修改');
  assert.equal(subject.popover.initial.options[0],'功能', 'a failed request must not replace the open draft');
  await assert.rejects(subject.save(),/字段已被其他人修改，请取消后重新编辑/);
  assert.equal(subject.events.filter(event=>event.path).length,1, 'retry must not submit stale expected_version');
  assert.ok(subject.events.includes('remember-latest'));
  assert.ok(!subject.events.includes('persist-labels'));
});

for(const permission of ['current','allowed']) test(`save rechecks ${permission} before making a mutation request`,async()=>{
  const subject=await setup();subject.access[permission]=false;
  await assert.rejects(subject.save(),/项目或权限已变更/);
  assert.equal(subject.events.length,0);
  assert.equal(subject.cache.get('7/bug/type'),subject.old);
});

test('a conflict response arriving after a project switch cannot replace that project cache',async()=>{
  const latest={version:8,options:[]};
  const subject=await setup({switchAfterSave:true,failure:Object.assign(new Error('conflict'),{data:{field_configuration:latest}})});
  await assert.rejects(subject.save(),/conflict/);
  assert.equal(subject.cache.get('7/bug/type'),subject.old);
  assert.equal(subject.events.length,1);
});
