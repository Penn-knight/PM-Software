import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const source=readFileSync(new URL('../app.js',import.meta.url),'utf8');
const fn=name=>{const start=source.indexOf(`function ${name}(`);assert.ok(start>=0,name);return source.slice(start,source.indexOf('\nfunction ',start+10));};

test('registry reload retains interleaved custom position and hidden state',()=>{
 const ctx=vm.createContext({canReorderFields:()=>true,linkedBugVersionFields:()=>[], projectFieldNameConflict:()=>false, taskCreatedFields:[{id:'version',title:'版本',bugCenterAttached:true}],bugColumnDefinitions:{number:{label:'编号'},name:{label:'名称'}},bugDefaultColumnKeys:['number','name'],bugColumnOrder:['name','custom:version','number'],bugColumnVisibility:new Set(['name','number']),taskCustomFieldKey:f=>`custom:${f.id}`,elements:{bugTable:{}},$:()=>null,syncBugColumnMenuFromHeaders(){}});
 vm.runInContext(fn('registerAttachedBugCustomFields'),ctx);ctx.registerAttachedBugCustomFields();
 assert.deepEqual([...ctx.bugColumnOrder],['name','custom:version','number']);assert.equal(ctx.bugColumnVisibility.has('custom:version'),false);
 ctx.taskCreatedFields=[];ctx.registerAttachedBugCustomFields();
 assert.deepEqual([...ctx.bugColumnOrder],['name','custom:version','number']);
 ctx.taskCreatedFields=[{id:'version',title:'版本',bugCenterAttached:true}];ctx.registerAttachedBugCustomFields();
 assert.equal(ctx.bugColumnVisibility.has('custom:version'),false);
});

test('rebuilding field headers never reveals the hidden system version column',()=>{
 const headerRow={innerHTML:''};
 const ctx=vm.createContext({canReorderFields:()=>true,linkedBugVersionFields:()=>[], projectFieldNameConflict:()=>false, taskCreatedFields:[],bugColumnDefinitions:{name:{label:'名称'},version:{label:'版本'}},bugDefaultColumnKeys:['name','version'],bugColumnOrder:['name','version'],bugColumnVisibility:new Set(['name']),elements:{bugTable:{}},$:()=>headerRow,escapeAttribute:x=>x,escapeHTML:x=>x,syncBugColumnMenuFromHeaders(){}});
 vm.runInContext(fn('registerAttachedBugCustomFields'),ctx);ctx.registerAttachedBugCustomFields();
 assert.match(headerRow.innerHTML,/<th\b[^>]*data-bug-column-key="version"[^>]*\bhidden\b/);
});

test('version visibility is persisted before any potentially failing DOM refresh',()=>{
 const start=source.indexOf('on(elements.bugColumnMenu, "click"');
 const handler=source.slice(start,source.indexOf('\non(elements.bugColumnMenu, "pointerdown"',start));
 assert.ok(handler.indexOf('saveBugFieldConfiguration()')<handler.indexOf('initializeGlobalColumnResizers('),'save must precede resizer/render work');
});

test('login restoration hides version in the existing DOM without waiting for data requests',()=>{
 const versionHeader={dataset:{bugColumnKey:'version'},hidden:false};
 const ctx=vm.createContext({canReorderFields:()=>true,linkedBugVersionFields:()=>[], projectFieldNameConflict:()=>false, state:{user:{id:7},activeProjectId:9},localStorage:{getItem:()=>JSON.stringify({order:['version','name'],visibleKeys:['name']})},bugColumnDefinitions:{name:{},version:{}},bugDefaultColumnKeys:['name','version'],bugColumnOrder:[],bugColumnVisibility:new Set(),bugDeletedColumns:new Set(),elements:{bugTable:{}},$$:()=>[versionHeader],syncBugColumnMenuFromHeaders(){}});
 for(const name of ['bugFieldConfigurationStorageKey','normalizeBugFieldConfiguration','applyBugColumnVisibility','loadBugFieldConfiguration'])vm.runInContext(fn(name),ctx);
 ctx.loadBugFieldConfiguration();
 assert.equal(versionHeader.hidden,true);
 assert.deepEqual([...ctx.bugColumnOrder],['version','name']);
});

test('task preferences retain deferred custom keys across normalization',()=>{
 const ctx=vm.createContext({canReorderFields:()=>true,linkedBugVersionFields:()=>[], projectFieldNameConflict:()=>false, taskDefaultFieldOrder:()=>['name','priority'],taskFieldDefinitions:{name:{},priority:{}}});
 vm.runInContext(fn('normalizeTaskFieldOrder'),ctx);
 assert.deepEqual([...ctx.normalizeTaskFieldOrder(['priority','custom:version','name'])],['priority','custom:version','name']);
});

test('quota recovery discards only rebuildable snapshots and saves latest preference',()=>{
 const data=new Map([['workspace-bootstrap:1:3:v4','cached rows'],['token','keep'],['bug-fields','old'],['task-custom-field-preferences:1:3','keep']]);
 let full=true;
 const ctx=vm.createContext({canReorderFields:()=>true,linkedBugVersionFields:()=>[], projectFieldNameConflict:()=>false, localStorage:{get length(){return data.size;},key:i=>[...data.keys()][i],removeItem:k=>{data.delete(k);full=false;},setItem:(k,v)=>{if(full)throw Object.assign(new Error('full'),{name:'QuotaExceededError'});data.set(k,v);}},document:{getElementById:()=>null}});
 vm.runInContext(fn('persistFieldLayout'),ctx);
 assert.equal(ctx.persistFieldLayout('bug-fields','latest'),true);
 assert.equal(data.get('bug-fields'),'latest');assert.equal(data.get('token'),'keep');assert.equal(data.get('task-custom-field-preferences:1:3'),'keep');
});

test('bug last operation survives a fresh login context, delayed registry, and account/project switches',()=>{
 const data=new Map();
 const createContext=()=>{
  const ctx=vm.createContext({canReorderFields:()=>true,linkedBugVersionFields:()=>[], projectFieldNameConflict:()=>false, state:{user:{id:7},activeProjectId:9},localStorage:{getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v)},document:{getElementById:()=>null},bugColumnDefinitions:{number:{},name:{}},bugDefaultColumnKeys:['number','name'],bugColumnOrder:[],bugColumnVisibility:new Set(),bugDeletedColumns:new Set()});
  for(const name of ['persistFieldLayout','bugFieldConfigurationStorageKey','normalizeBugFieldConfiguration','normalizeBugColumnOrder','saveBugFieldConfiguration','loadBugFieldConfiguration'])vm.runInContext(fn(name),ctx);
  return ctx;
 };
 const first=createContext();
 first.bugColumnOrder=['number','custom:version','name'];first.bugColumnVisibility.add('number');first.saveBugFieldConfiguration();
 first.bugColumnOrder=['name','custom:version','number'];first.bugColumnVisibility.clear();first.bugColumnVisibility.add('name');first.saveBugFieldConfiguration();
 const second=createContext();second.loadBugFieldConfiguration();
 assert.deepEqual([...second.bugColumnOrder],['name','custom:version','number']);assert.deepEqual([...second.bugColumnVisibility],['name']);
 second.bugColumnDefinitions['custom:version']={};second.loadBugFieldConfiguration();
 assert.deepEqual([...second.bugColumnOrder],['name','custom:version','number']);assert.equal(second.bugColumnVisibility.has('custom:version'),false);
 second.state.user.id=8;second.loadBugFieldConfiguration();assert.equal(second.bugColumnVisibility.has('number'),true);
 second.state.user.id=7;second.state.activeProjectId=10;second.loadBugFieldConfiguration();assert.equal(second.bugColumnVisibility.has('number'),true);
 second.state.activeProjectId=9;second.loadBugFieldConfiguration();assert.deepEqual([...second.bugColumnVisibility],['name']);
 second.bugColumnVisibility.clear();second.saveBugFieldConfiguration();second.loadBugFieldConfiguration();assert.equal(second.bugColumnVisibility.size,0);
});

test('failed browser storage reports unsaved layout without pretending success',()=>{
 const status={hidden:true,textContent:''};
 const ctx=vm.createContext({canReorderFields:()=>true,linkedBugVersionFields:()=>[], projectFieldNameConflict:()=>false, document:{getElementById:()=>status},localStorage:{setItem(){throw new Error('denied');}}});
 vm.runInContext(fn('persistFieldLayout'),ctx);
 assert.equal(ctx.persistFieldLayout('fields','latest'),false);assert.equal(status.hidden,false);assert.match(status.textContent,/尚未保存/);
});

test('task reorder while a custom registry is pending retains its saved position',()=>{
 const ctx=vm.createContext({canReorderFields:()=>true,linkedBugVersionFields:()=>[], projectFieldNameConflict:()=>false, taskFieldDefinitions:{name:{},priority:{}},taskDefaultFieldOrder:()=>['name','priority'],taskFieldOrder:['name','custom:version','priority'],saveTaskFieldConfiguration(){},renderTaskFieldConfiguration(){},renderTasks(){},state:{tasks:[]}});
 // applyTaskFieldOrder is followed by top-level initialization; isolate the function only.
 vm.runInContext(fn('normalizeTaskFieldOrder')+'\n'+fn('applyTaskFieldOrder').split('\nrenderTaskFieldConfiguration();')[0],ctx);
 ctx.applyTaskFieldOrder(['priority','name']);
 assert.deepEqual([...ctx.taskFieldOrder],['priority','name','custom:version']);
});

function taskLayoutFixture(configuration) {
 const version=Number(source.match(/const\s+taskFieldConfigurationVersion\s*=\s*(\d+)/)?.[1]);
 assert.ok(version>0);
 const key='task-center-field-configuration:7';
 const data=new Map([[key,JSON.stringify(configuration(version))]]),writes=[];
 const ctx=vm.createContext({
  state:{user:{id:7}},taskFieldConfigurationVersion:version,
  taskFieldDefinitions:{title:{},status:{},priority:{}},
  taskDefaultFieldVisibility:['title','status','priority'],taskFieldVisibility:new Set(),taskFieldOrder:[],
  localStorage:{getItem:key=>data.get(key)??null,setItem:(key,value)=>{writes.push([key,value]);data.set(key,value);}},
  document:{getElementById:()=>null},renderTaskFieldConfiguration(){},
 });
 for(const name of ['taskFieldConfigurationStorageKey','taskFieldVisibilityStorageKey','taskDefaultFieldOrder','normalizeTaskFieldOrder','normalizeTaskFieldConfigurationVersion','persistFieldLayout','saveTaskFieldConfiguration','loadTaskFieldConfiguration'])vm.runInContext(fn(name),ctx);
 return {ctx,writes,data,key,version};
}

test('future task layout without the newly mandatory title is read without downgrading stored preferences',()=>{
 const fixture=taskLayoutFixture(version=>({version:version+1,visibleKeys:['status','custom:future'],order:['status','custom:future'],futureOption:{keep:true}}));
 const before=fixture.data.get(fixture.key);
 fixture.ctx.loadTaskFieldConfiguration();
 assert.deepEqual([...fixture.ctx.taskFieldVisibility],['title','status','custom:future']);
 assert.equal(fixture.writes.length,0,'render-time title compatibility must not persist an older schema over a future one');
 assert.equal(fixture.data.get(fixture.key),before,'unknown future properties and custom fields must survive byte-for-byte');
 fixture.ctx.loadTaskFieldConfiguration();
 assert.equal(fixture.writes.length,0,'repeated hydration must remain read-only for a future schema');
});

test('current task layout still persists mandatory title and priority compatibility exactly once',()=>{
 const fixture=taskLayoutFixture(version=>({version,visibleKeys:['status'],order:['status']}));
 fixture.ctx.loadTaskFieldConfiguration();
 assert.equal(fixture.writes.length,1);
 const saved=JSON.parse(fixture.data.get(fixture.key));
 assert.equal(saved.version,fixture.version);
 assert.deepEqual(saved.visibleKeys,['title','status','priority']);
 fixture.ctx.loadTaskFieldConfiguration();
 assert.equal(fixture.writes.length,1,'compatible current layout must not be rewritten at every refresh');
});
