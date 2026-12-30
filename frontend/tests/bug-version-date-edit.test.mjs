import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import { defaultBugVersionID, setBugCreationOptions } from '../work-item-create-defaults.js';
const source=readFileSync(new URL('../app.js',import.meta.url),'utf8');
const fn=name=>{const start=source.indexOf(`function ${name}(`);assert.ok(start>=0,name);return source.slice(start,source.indexOf('\nfunction ',start+10));};
test('new defects only default to an available version matching the chosen list',()=>{
 const option=(id,name,status)=>({value:String(id),textContent:name,dataset:{versionStatus:status}});
 const options=[option(12,'v3','planning'),option(22,'v4','active'),option(9,'v3','active'),option(33,'V3版本','archived'),{...option(99,'v3','active'),disabled:true}];
 assert.equal(defaultBugVersionID(options,'V3版本'),'9');
 assert.equal(defaultBugVersionID(options,'其他清单'),'0');
 assert.equal(defaultBugVersionID(options,''),'0');
 assert.equal(defaultBugVersionID([options[3]],'v3'),'0');
});
test('disabled defect options fall back to enabled choices and unrelated platforms stay clear',()=>{
 const control=(preferred,fallback)=>({value:'',options:[{value:preferred,disabled:true},{value:fallback}]});
 const platforms=[{value:'Android',disabled:true},{value:'自定义平台'}];
 const form={elements:{type:control('功能','其他'),priority:control('P2','P3'),severity:control('major','minor'),is_reproducible:control('true','false')},querySelectorAll:()=>platforms};
 setBugCreationOptions(form);
 assert.deepEqual(Object.values(form.elements).map(select=>select.value),['其他','P3','minor','false']);
 assert.deepEqual(platforms.map(input=>input.checked),[false,false]);
});
test('empty start and due dates provide shared date controls and retain legacy PATCH conversion',()=>{
 const ctx=vm.createContext({configuredSystemField:()=>null,linkedBugVersionFields:()=>[], projectFieldNameConflict:()=>false, emptyDateIcon:()=>'<span class="empty-date-icon"></span>' });
 for(const name of ['deadlineAttributes','renderBugFixedFieldCell','bugInlineUpdateBody','bugTableInlineFieldValue'])vm.runInContext(fn(name),ctx);
 for(const [key,field] of [['start-at','start_date'],['due-at','due_date']]){
  assert.match(ctx.renderBugFixedFieldCell(key,{[key]:'-'},{id:2}),new RegExp(`data-date-field-key="${field}"`));
  assert.equal(ctx.bugTableInlineFieldValue({[field]:'2026-09-09'},key),'2026-09-09');
  assert.equal(ctx.bugInlineUpdateBody({},key,{value:'2026-09-09'})[field],'2026-09-09');
 }
});
test('demo-only projects offer only the empty option without hiding real versions named v0.1',()=>{
 const demo={project_id:1,id:1,name:'v0.1',description:'本地阶段 1'};
 const ctx=vm.createContext({configuredSystemField:()=>null,linkedBugVersionFields:()=>[],state:{versions:[demo]},systemFieldOverride:()=>null});
 vm.runInContext(fn('bugVersionSelectOptions'),ctx);
 assert.deepEqual(Array.from(ctx.bugVersionSelectOptions({}),v=>v.name),['-空-']);
 assert.equal(ctx.bugVersionSelectOptions({},[{...demo,description:'正式版本'}])[1].id,1);
 ctx.linkedBugVersionFields=()=>[{options:['v0.1']}];
 assert.equal(ctx.bugVersionSelectOptions({})[1].id,1);
});
test('version options merge configured labels with real project version IDs',()=>{
 const ctx=vm.createContext({configuredSystemField:()=>null,linkedBugVersionFields:()=>[], projectFieldNameConflict:()=>false, state:{versions:[{id:8,name:'082.24345'}]},systemFieldOverride:()=>({options:['082.24345','082.24356']})});
 vm.runInContext(fn('bugVersionSelectOptions'),ctx);
 const values=ctx.bugVersionSelectOptions({});
 assert.equal(values.filter(x=>x.name==='082.24345').length,1);
 assert.equal(values.find(x=>x.name==='082.24345').id,8);
 assert.equal(values.find(x=>x.name==='082.24356').id,'configured:082.24356');
});

for(const existing of [true,false])test(`configured version resolves a durable project ID (${existing?'reuse':'create'})`,async()=>{
 const calls=[];
 const ctx=vm.createContext({configuredSystemField:()=>null,linkedBugVersionFields:()=>[], projectFieldNameConflict:()=>false, state:{versions:[]},bugVersionSelectOptions:()=>[{id:'configured:082.24356',name:'082.24356'}],api:async(url,options)=>{calls.push({url,options});return options?{version:{id:42,name:'082.24356'}}:{versions:existing?[{id:42,name:'082.24356'}]:[]};}});
 vm.runInContext('async '+fn('resolveBugVersionSelection'),ctx);
 assert.equal(await ctx.resolveBugVersionSelection('configured:082.24356',3,()=>true),42);
 assert.equal(calls.length,existing?1:2);
 assert.equal(ctx.state.versions[0].id,42);
 if(!existing)assert.equal(calls[1].options.body.name,'082.24356');
});

test('project switch prevents creating or applying a configured version',async()=>{
 const ctx=vm.createContext({configuredSystemField:()=>null,linkedBugVersionFields:()=>[], projectFieldNameConflict:()=>false, state:{versions:[]},bugVersionSelectOptions:()=>[{id:'configured:v1'}],api:async()=>({versions:[]})});
 vm.runInContext('async '+fn('resolveBugVersionSelection'),ctx);
 await assert.rejects(ctx.resolveBugVersionSelection('configured:v1',3,()=>false),/项目已切换/);
 assert.equal(ctx.state.versions.length,0);
});


test('deleted version options are not resurrected by project records or saved custom values',()=>{
 const ctx=vm.createContext({state:{versions:[{id:1,name:'old-a'},{id:2,name:'old-b'},{id:3,name:'1.7.2.0'}]},linkedBugVersionFields:()=>[{id:'release',options:['1.7.2.0']}],configuredSystemField:()=>null,systemFieldOverride:()=>({options:['old-a','old-b']})});
 vm.runInContext(fn('bugVersionSelectOptions'),ctx);
 const current=ctx.bugVersionSelectOptions({found_version_id:3,custom_fields:{release:'old-a'}});
 assert.deepEqual(Array.from(current,x=>x.name),['-空-','1.7.2.0']);assert.equal(current[1].id,3);
 const historical=ctx.bugVersionSelectOptions({found_version_id:1});
 assert.equal(historical.find(x=>x.id===1).disabled,true);assert.equal(historical.find(x=>x.id===1).hidden,true);
});

test('server version configuration wins over stale local and project options after refresh',()=>{
 const ctx=vm.createContext({state:{versions:[{id:1,name:'old'},{id:2,name:'new'}]},linkedBugVersionFields:()=>[],configuredSystemField:()=>({options:[{label:'old',active:false},{label:'new',active:true}]}),activeFieldOptions:c=>c.options.filter(x=>x.active),systemFieldOverride:()=>({options:['old']})});
 vm.runInContext(fn('bugVersionSelectOptions'),ctx);
 assert.deepEqual(Array.from(ctx.bugVersionSelectOptions({}),x=>x.name),['-空-','new']);
});

test('empty configured list stays empty instead of falling back to project history',()=>{
 const ctx=vm.createContext({state:{versions:[{id:1,name:'old'}]},linkedBugVersionFields:()=>[],configuredSystemField:()=>null,systemFieldOverride:()=>({options:[]})});
 vm.runInContext(fn('bugVersionSelectOptions'),ctx);
 assert.deepEqual(Array.from(ctx.bugVersionSelectOptions({}),x=>x.name),['-空-']);
});
