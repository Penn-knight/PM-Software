import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {fieldTypeLabels,fieldOptionTypes,fieldTypeIcon} from '../field-types.js';
import {fieldColors,fieldColor} from '../field-option-config.js';

const source = ['field-option-rows.js','field-create-popover.js'].map(file =>
  fs.readFileSync(new URL(`../${file}`,import.meta.url),'utf8').replace(/^import .*;\r?\n/gm,'').replaceAll('export function ','function '),
).join('\n');

// A small DOM surface for the actual popover and option-row modules; no server or browser is needed.
function setup({save=async()=> 'custom:release', lockedType=false, fixedOptions=false}={}) {
  let documentRef;
  const node = (tag='div') => ({
    tag, children:[], attributes:{}, events:new Map(), style:{}, className:'', hidden:false, disabled:false,
    classList:{add(){}}, offsetWidth:360,offsetHeight:32,
    append(...children){this.children.push(...children);}, replaceChildren(...children){this.children=children;},
    setAttribute(key,value){this.attributes[key]=value;}, getAttribute(key){return this.attributes[key]??null;},
    addEventListener(type,callback){this.events.set(type,callback);}, removeEventListener(type){this.events.delete(type);},
    remove(){this.removed=true;}, before(){}, insertAdjacentHTML(){},
    focus(){documentRef.activeElement=this;}, getClientRects(){return this.hidden?[]:[{}];},
    getBoundingClientRect(){return {top:0,height:32,right:500,bottom:100};},
    descendants(){return this.children.flatMap(child=>[child,...child.descendants()]);},
    querySelectorAll(selector){return this.descendants().filter(child=>selector.startsWith('.')
      ?child.className.split(' ').includes(selector.slice(1))
      :selector.startsWith('[')?Object.hasOwn(child.attributes,selector.slice(1,-1)):child.tag===selector);},
    querySelector(selector){return this.querySelectorAll(selector)[0]??null;},
  });
  const overlay=node(),form=node('form'),status=node('p'),rows=node(),options=node('section'),typeMenu=node(),typeToggle=node('button');
  const title=node('input'),type=node('select'),add=node('button'),cancel=node('button'),submit=node('button');
  type.options=Object.keys(fieldTypeLabels).map(value=>({value}));
  const controls=[title,type,typeToggle,add,cancel,submit];
  Object.defineProperty(form,'elements',{get:()=>Object.assign([...controls,...rows.descendants().filter(child=>['input','button'].includes(child.tag))],{title,type})});
  const selectors=new Map([
    ['[role=status]',status],['.field-create-options',options],['.task-custom-field-options',rows],
    ['.field-create-type-menu',typeMenu],['[data-type-toggle]',typeToggle],['.field-create-limit',node()],
    ['#fieldCreateTypeValue',node()],['[data-add-option]',add],['footer',node('footer')],
    ['[data-cancel]',cancel],['[data-create-only]',submit],
  ]);
  form.querySelector=selector=>selectors.get(selector)??null;
  overlay.querySelector=selector=>selector==='form'?form:null;
  const documentListeners=new Map(),windowListeners=new Map();
  documentRef={
    body:{append(){}},createElement:tag=>tag==='div'&&!overlay.created?(overlay.created=true,overlay):node(tag),querySelector:()=>null,
    addEventListener:(type,callback)=>documentListeners.set(type,callback),removeEventListener:type=>documentListeners.delete(type),
  };
  const context=vm.createContext({
    document:documentRef,window:{addEventListener:(type,callback)=>windowListeners.set(type,callback),removeEventListener:type=>windowListeners.delete(type)},
    innerWidth:1200,innerHeight:900,fieldTypeLabels,fieldOptionTypes,fieldTypeIcon,
    FormData:class {constructor(form){this.form=form;}get(key){return this.form.elements[key].value;}},
  });
  vm.runInContext(source,context);
  const initial={title:'版本',type:'single-select',options:['A','B','C'],metadata:[{id:'a',color:'red'},{id:'b',color:'green'},{id:'c',color:'blue'}]};
  const result=context.openFieldCreatePopover({initial,lockedType,fixedOptions,save,
    optionEditor:{colorPicker:{close(){},open(){}},colors:fieldColors,colorValue:fieldColor,deleteIcon:''},
  });
  const event=overrides=>({preventDefault(){},stopPropagation(){},...overrides});
  return {rows,form,overlay,status,typeToggle,initial,result,documentListeners,windowListeners,
    labels:()=>rows.children.map(row=>row.children[2].value),
    key:(index,key)=>rows.children[index].children[0].events.get('keydown')(event({key})),
    drop:(from,to,clientY=31)=>{
      const dataTransfer={setData(){},setDragImage(){}};
      if(from!==null) rows.children[from].children[0].events.get('dragstart')(event({dataTransfer}));
      rows.children[to].events.get('drop')(event({dataTransfer,clientY}));
    },
    submit:()=>form.events.get('submit')(event()),
    close:()=>overlay.events.get('click')(event({target:overlay})),
  };
}

test('actual option drag and keyboard movement preserve IDs, colors and option labels together',async()=>{
  let submitted;
  const subject=setup({save:async draft=>{submitted=draft;return 'custom:release';}});
  subject.drop(0,2);
  assert.deepEqual(subject.labels(),['B','C','A']);
  assert.equal(subject.rows.children[2].children[1].style.background,fieldColor('red'));
  subject.key(2,'ArrowUp');subject.key(1,'ArrowUp');
  assert.deepEqual(subject.labels(),['A','B','C']);
  subject.key(0,'ArrowUp');subject.key(2,'ArrowDown');subject.drop(1,1);subject.drop(null,0);
  assert.deepEqual(subject.labels(),['A','B','C'],'edge moves, same-row drops and foreign drops must be no-ops');
  subject.drop(0,2);
  await subject.submit();
  assert.deepEqual(Array.from(submitted.metadata,option=>option.id),['b','c','a']);
  assert.deepEqual(Array.from(submitted.metadata,option=>option.color),['green','blue','red']);
  assert.deepEqual(Array.from(submitted.options),['B','C','A']);
  assert.deepEqual(subject.initial.options,['A','B','C'],'reordering must not mutate the source configuration');
  assert.equal((await subject.result).key,'custom:release');
  assert.equal(subject.overlay.removed,true);
  assert.equal(subject.documentListeners.size,0);assert.equal(subject.windowListeners.size,0);
});

test('failed saves keep the new editor open, restore controls, retain draft and allow retry',async()=>{
  let attempts=0;
  const subject=setup({lockedType:true,fixedOptions:true,save:async()=>{if(++attempts===1)throw new Error('无法连接');return 'custom:release';}});
  subject.key(0,'ArrowDown');
  await subject.submit();
  assert.equal(subject.overlay.removed,undefined);
  assert.deepEqual(subject.labels(),['B','A','C']);
  assert.equal(subject.status.textContent,'无法连接');assert.equal(subject.status.hidden,false);
  assert.equal(subject.form.getAttribute('aria-busy'),'false');
  assert.equal(subject.form.elements.title.disabled,false);
  assert.equal(subject.typeToggle.disabled,true,'the locked system type must remain locked after a failure');
  assert.ok(subject.rows.children.every(row=>row.children[3].disabled),'fixed boolean choices cannot be removed after a failure');
  await subject.submit();
  assert.equal(attempts,2);assert.equal((await subject.result).key,'custom:release');
});

test('saving cannot be duplicated or dismissed until the pending request resolves',async()=>{
  let finish,attempts=0;
  const subject=setup({save:()=>{attempts++;return new Promise(resolve=>{finish=resolve;});}});
  const pending=subject.submit();
  await subject.submit();subject.close();
  assert.equal(attempts,1);assert.equal(subject.overlay.removed,undefined);
  assert.equal(subject.form.getAttribute('aria-busy'),'true');
  finish('custom:release');await pending;
  assert.equal((await subject.result).key,'custom:release');
});
