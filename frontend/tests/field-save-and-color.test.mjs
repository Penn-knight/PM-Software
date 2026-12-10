import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {fieldColor,severityPriority} from '../field-option-config.js';
import {compactDropdownAccessibleName,compactDropdownOptions} from '../compact-dropdown.js';
const source=readFileSync(new URL('../app.js',import.meta.url),'utf8');
const dropdown=readFileSync(new URL('../compact-dropdown.js',import.meta.url),'utf8');
const fn=name=>{const start=source.indexOf(`function ${name}(`);assert.ok(start>=0,name);return source.slice(start,source.indexOf('\nfunction ',start+10));};
for(const fieldKey of ['type','severity','priority','status','reproducible','version','start-at','due-at'])test(`${fieldKey} changed selection is saved on outside click, never discarded`,()=>{
 const saved=[];const input={value:'changed',options:[{value:'old',defaultSelected:true}],closest:()=>null};
 const ctx=vm.createContext({});vm.runInContext(fn('handleBugTableInlineOutsidePointerdown'),ctx);
 ctx.handleBugTableInlineOutsidePointerdown({target:{}},{rows:{querySelector:()=>input},edit:{bugID:2,fieldKey},documentRef:{getElementById:()=>null},save:x=>saved.push(x.value),cancel:()=>saved.push('cancel')});
 assert.deepEqual(saved,['changed']);
});
test('configured options use their background and white text while priorities share the project palette',()=>{
 const ctx=vm.createContext({configuredSystemField:()=>({options:[{id:'P2',active:true,position:0,label:'中',color:'yellow'}]}),fieldColor,severityPriority,escapeAttribute:x=>x,escapeHTML:x=>x});
 for(const name of ['configuredSystemOptionColor','configuredSelectOptions']) vm.runInContext(fn(name),ctx);
 assert.match(ctx.configuredSelectOptions('bug','severity','P2'),/background-color:#b49737;color:#fff/);
 const priority=ctx.configuredSelectOptions('bug','priority','P2');
 assert.match(priority,/background-color:var\(--ui-priority-medium\);color:#fff/);
 assert.match(priority,/value="P2" selected/);
});
test('standard severity badges and menus share their priority colors even with older project settings',()=>{
 const levels=['blocker','critical','major','minor','suggestion'];
 const options=ids=>ids.map((id,position)=>({id,label:id,active:true,position,color:'purple'}));
 const ctx=vm.createContext({
  configuredSystemField:(_target,key)=>({options:options(key==='severity'?levels:levels.map((_,i)=>'P'+i))}),
  fieldColor,severityPriority,escapeAttribute:x=>x,escapeHTML:x=>x,
 });
 for(const name of ['configuredSystemOptionColor','configuredSelectOptions','configuredFieldBadge']) vm.runInContext(fn(name),ctx);
 levels.forEach((level,i)=>{
  const priority='P'+i;
  const token=ctx.configuredSystemOptionColor('priority',{id:priority});
  assert.equal(ctx.configuredSystemOptionColor('severity',{id:level,color:'purple'}),token);
  for(const [field,id] of [['severity',level],['priority',priority]]) {
   const badge=ctx.configuredFieldBadge('bug',field,id);
   assert.ok(badge.includes('priority-p'+i) && badge.includes('--field-color:'+token));
   const selected=ctx.configuredSelectOptions('bug',field,id).match(/<option [^>]* selected[^>]*>/)[0];
   assert.ok(selected.includes('background-color:'+token));
  }
 });
 assert.equal(ctx.configuredSystemOptionColor('severity',{id:'custom',color:'purple'}),fieldColor('purple'));
});
test('compact dropdown copies configured backgrounds rather than colored text',()=>{
 const node=()=>({attributes:{},dataset:{},children:[],
   style:{setProperty(name,value,priority){assert.ok(name==='background-color'||name==='--field-color');if(name==='background-color'){this.backgroundColor=value;this.priority=priority;}else{this.fieldColor=value;}},removeProperty(name){if(name==='--field-color')delete this.fieldColor;}},
   setAttribute(key,value){this.attributes[key]=value;},removeAttribute(key){delete this.attributes[key];},
   append(...items){this.children.push(...items);},replaceChildren(){this.children=[];},
 });
 const options=[
   {value:'',textContent:'-空-',style:{backgroundColor:''}},
   {value:'custom',textContent:'选项',style:{backgroundColor:'#b49737',color:'#000'}},
   {value:'P2',textContent:'中',style:{backgroundColor:'var(--ui-priority-medium)'}},
 ];
 const select={options,selectedOptions:[options[1]],multiple:false,dataset:{},getAttribute:()=>'',matches:()=>false};
 const menu={...node(),hidden:true},triggerLabel=node();
 const context=vm.createContext({select,menu,trigger:node(),triggerLabel,ownerDocument:{createElement:node},compactDropdownAccessibleName,compactDropdownOptions});
 const labelStart=dropdown.indexOf('function selectedLabel(');
 const renderStart=dropdown.indexOf('    const render = () => {');
 const renderEnd=dropdown.indexOf('    const close =',renderStart);
 assert.ok(labelStart>=0&&renderStart>=0&&renderEnd>renderStart);
 vm.runInContext(dropdown.slice(labelStart,dropdown.indexOf('\nfunction ',labelStart+1)),context);
 vm.runInContext(dropdown.slice(renderStart,renderEnd).replace('const render','var render'),context);
 context.render();
 assert.equal(triggerLabel.style.backgroundColor,'#b49737');assert.equal(triggerLabel.style.color,'#fff');
 const labels=menu.children.map(option=>option.children[0]);
 assert.equal(labels[0].style.color,'');
 assert.equal(labels[1].style.backgroundColor,'#b49737');assert.equal(labels[1].style.color,'#fff');
 assert.equal(labels[1].style.fieldColor,'#b49737');assert.equal(labels[1].style.priority,'');
 assert.equal(labels[2].style.backgroundColor,'var(--ui-priority-medium)');assert.equal(labels[2].style.fieldColor,'var(--ui-priority-medium)');assert.equal(labels[2].style.priority,'');
 select.selectedOptions=[options[2]];context.render();
 assert.equal(triggerLabel.style.backgroundColor,'var(--ui-priority-medium)');
 select.selectedOptions=[options[0]];context.render();
 assert.equal(triggerLabel.style.backgroundColor,'');assert.equal(triggerLabel.style.color,'');
});
