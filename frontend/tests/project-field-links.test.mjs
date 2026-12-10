import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {activeFieldOptions, fieldColor, fieldColors} from '../field-option-config.js';
const source=readFileSync(new URL('../app.js',import.meta.url),'utf8');
const fn=name=>{const match=new RegExp(`(?:async )?function ${name}\\(`).exec(source);assert.ok(match,name);return source.slice(match.index,source.indexOf('\nfunction ',match.index+match[0].length));};
const definitions=[{id:'release',title:'版本',type:'single-select',options:['082.23465','082.23475'],bugCenterAttached:true}];

test('system version dropdown uses the existing project custom version options',()=>{
 const ctx=vm.createContext({taskCustomFieldPendingUpdates:new Map(),configuredSystemField:()=>null,state:{versions:[]},taskCreatedFields:definitions,systemFieldOverride:()=>null});
 for(const name of ['linkedBugVersionFields','bugVersionSelectOptions'])vm.runInContext(fn(name),ctx);
 assert.deepEqual(Array.from(ctx.bugVersionSelectOptions({}),item=>item.name),['-空-','082.23465','082.23475']);
 ctx.taskCreatedFields=[];
 assert.deepEqual(Array.from(ctx.bugVersionSelectOptions({}),item=>item.name),['-空-']);
});

test('linked version column keeps its position and visibility without a duplicate column',()=>{
 const ctx=vm.createContext({taskCustomFieldPendingUpdates:new Map(),configuredSystemField:()=>null,taskCreatedFields:definitions,bugColumnDefinitions:{number:{},version:{}},bugDefaultColumnKeys:['number','version'],bugColumnOrder:['number','custom:release','version'],bugColumnVisibility:new Set(['number','custom:release']),elements:{bugTable:{}},$:()=>null,taskCustomFieldKey:field=>`custom:${field.id}`,syncBugColumnMenuFromHeaders(){}});
 for(const name of ['linkedBugVersionFields','registerAttachedBugCustomFields'])vm.runInContext(fn(name),ctx);
 ctx.registerAttachedBugCustomFields();
 assert.equal(ctx.bugColumnDefinitions['custom:release'],undefined);
 assert.deepEqual([...ctx.bugColumnOrder],['number','version']);
 assert.equal(ctx.bugColumnVisibility.has('version'),true);
});

test('version editing opens the linked custom definition instead of a disconnected editor',async()=>{
 let opened;
 const updates=[];
 const renders=[];
 const ctx=vm.createContext({
  state:{activeProjectId:3,projectContextRevision:1,versions:[],tasks:[],bugs:[]},
  taskCustomFieldPendingUpdates:new Map(),taskCustomFieldRegistryRequestSequence:0,
  taskCustomFieldTarget:'task',taskCreatedFields:structuredClone(definitions),
  taskFieldDefinitions:{status:{label:'状态'}},bugColumnDefinitions:{version:{label:'版本'}},
  configuredSystemField:()=>null,systemFieldOverride:()=>null,systemFieldOverrides:{},
  canManageFields:()=>true,activeFieldOptions,fieldColor,fieldColors,fieldColorPicker:{},
  taskFieldDeleteIconMarkup:()=>'',saveSystemFieldLabels(){},
  loadProjectSystemFieldConfigurations:()=>assert.fail('a linked custom version must not load a disconnected system editor'),
  openFieldCreatePopover:options=>{opened=options;},
  updateProjectTaskCustomFieldDefinition:async(id,draft,context)=>{
   updates.push({id,draft,context});
   const updated={...ctx.taskCreatedFields.find(field=>field.id===id),...draft};
   ctx.taskCreatedFields=ctx.taskCreatedFields.map(field=>field.id===id?updated:field);
   return updated;
  },
  registerAttachedTaskCustomFields(){},registerAttachedBugCustomFields(){},saveTaskCustomFields(){},
  applySystemFieldLabels(){},syncConfiguredFieldFormOptions(){},renderTaskFieldConfiguration(){},syncBugColumnMenuFromHeaders(){},
  renderTasks:()=>renders.push('task'),renderBugs:()=>renders.push('bug'),
 });
 for(const name of ['createProjectRequestContext','fieldLayoutSystemKey','linkedBugVersionFields','customFieldOptionColor','saveCustomFieldAppearance','projectFieldNameConflict','bugVersionSelectOptions','editFieldFromLayout'])vm.runInContext(fn(name),ctx);
 await ctx.editFieldFromLayout('bug','version','trigger',{label:'Disconnected version',type:'text',options:[]});
 assert.equal(ctx.taskCustomFieldTarget,'bug');
 assert.equal(opened.anchor,'trigger');
 assert.equal(opened.initial.title,'版本');
 assert.equal(opened.initial.type,'single-select');
 assert.deepEqual([...opened.initial.options],definitions[0].options);
 assert.equal(opened.lockedType,true);
 assert.equal(opened.lockedTitle,true);
 assert.deepEqual(Array.from(opened.initial.metadata,option=>option.color),[fieldColor('red'),fieldColor('green')]);
 const draft={title:'版本',type:'single-select',options:['082.23465','082.23485'],metadata:[{color:'red'},{color:'blue'}]};
 assert.equal(await opened.save(draft),'version');
 assert.equal(updates.length,1);
 assert.equal(updates[0].id,'release','the version editor must save the existing linked custom field');
 assert.equal(updates[0].draft,draft);
 assert.equal(updates[0].context.projectID,3);
 assert.equal(updates[0].context.revision,1);
 assert.deepEqual(Array.from(ctx.bugVersionSelectOptions({}),item=>item.name),['-空-','082.23465','082.23485']);
 for(const target of ['task','bug'])assert.deepEqual([...ctx.systemFieldOverrides[`3/${target}/custom:release`].colors],[fieldColor('red'),fieldColor('blue')]);
 assert.deepEqual(renders,['task','bug']);
 ctx.state.activeProjectId=4;
 await assert.rejects(opened.save(draft),/项目或权限已变更/);
 assert.equal(updates.length,1,'a stale project editor must not write the linked version definition');
});

test('duplicate names are rejected across system and custom fields on create and rename',()=>{
 const ctx=vm.createContext({taskCustomFieldPendingUpdates:new Map(),configuredSystemField:()=>null,taskCreatedFields:[...definitions,{id:'a',title:' 客户编号 ',type:'text'}],taskFieldDefinitions:{status:{label:'状态'}},bugColumnDefinitions:{version:{label:'版本'}},taskCustomFieldTarget:'bug'});
 vm.runInContext(fn('projectFieldNameConflict'),ctx);
 for(const title of [' 状态 ','任务标题','任务 ID'])assert.match(ctx.projectFieldNameConflict(title),/系统保留名称/,title);
 for(const title of ['版本','客户编号'])assert.match(ctx.projectFieldNameConflict(title),/已有同名自定义字段/,title);
 assert.match(ctx.projectFieldNameConflict('客户编号','release'),/已有同名自定义字段/);
 assert.equal(ctx.projectFieldNameConflict('版本','release'),'');
 assert.equal(ctx.projectFieldNameConflict('发布批次'),'');
 ctx.taskCreatedFields.push({id:'english',title:'Build Code'});
 assert.match(ctx.projectFieldNameConflict(' build code '),/已有同名自定义字段/);
});

test('saved legacy version visibility survives reload without duplicate columns',()=>{
 const saved={order:['number','custom:release','version'],visibleKeys:['number','custom:release'],deletedKeys:['version']};
 const ctx=vm.createContext({taskCustomFieldPendingUpdates:new Map(),configuredSystemField:()=>null,taskCreatedFields:definitions,state:{user:{id:7},activeProjectId:3},localStorage:{getItem:()=>JSON.stringify(saved)},bugColumnDefinitions:{number:{},version:{}},bugDefaultColumnKeys:['number','version'],bugColumnOrder:[],bugColumnVisibility:new Set(),bugDeletedColumns:new Set(),saveBugFieldConfiguration(){saved.deletedKeys=[...ctx.bugDeletedColumns];}});
 for(const name of ['linkedBugVersionFields','bugFieldConfigurationStorageKey','normalizeBugFieldConfiguration','loadBugFieldConfiguration'])vm.runInContext(fn(name),ctx);
 for(let reload=0;reload<2;reload++){
  ctx.loadBugFieldConfiguration();
  assert.deepEqual([...ctx.bugColumnOrder],['number','version']);
  assert.equal(ctx.bugColumnVisibility.has('version'),true);
  assert.equal(ctx.bugDeletedColumns.has('version'),false);
 }
});

test('version editor uses numeric version IDs even with a generic field override',()=>{
 const ctx=vm.createContext({taskCustomFieldPendingUpdates:new Map(),configuredSystemField:()=>null,taskCreatedFields:definitions,state:{versions:[]},escapeAttribute:String,escapeHTML:String,bugVersionColor:()=>'',bugTableInlineFieldValue:()=>0,configuredSelectOptions:()=>'<option>stale override</option>',systemFieldOverride:()=>null});
 for(const name of ['linkedBugVersionFields','bugVersionSelectOptions','renderBugTableInlineEditor'])vm.runInContext(fn(name),ctx);
 const html=ctx.renderBugTableInlineEditor({id:1},'version');
 assert.match(html,/configured:082\.23465/);
 assert.doesNotMatch(html,/stale override/);
});
