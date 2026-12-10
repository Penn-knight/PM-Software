import test from 'node:test';
import assert from 'node:assert/strict';
const picker = await import('../field-color-picker.js').catch(()=>({}));
const {fieldColors,buildFieldOptions} = await import('../field-option-config.js');

class Element {
  constructor(){this.children=[];this.attributes={};this.style={};this.listeners=new Map();this.isConnected=true;}
  setAttribute(key,value){this.attributes[key]=String(value);}
  append(...nodes){for(const node of nodes){node.parent=this;this.children.push(node);}}
  remove(){this.parent.children=this.parent.children.filter(node=>node!==this);this.isConnected=false;}
  addEventListener(type,handler){this.listeners.set(type,handler);}
  removeEventListener(type){this.listeners.delete(type);}
  contains(node){return node===this||this.children.some(child=>child.contains(node));}
  focus(){this.focused=true;}
  getBoundingClientRect(){return {left:400,top:250,bottom:272};}
  fire(type,target=this,extra={}){const event={target,preventDefault(){this.prevented=true;},stopImmediatePropagation(){this.stopped=true;},...extra};this.listeners.get(type)?.(event);return event;}
}
function setup(){
  assert.equal(typeof picker.createFieldColorPicker,'function');
  const document=new Element();document.body=new Element();document.defaultView=new Element();
  document.defaultView.innerWidth=800;document.defaultView.innerHeight=600;
  document.createElement=()=>new Element();
  const trigger=new Element();const values=[];
  const control=picker.createFieldColorPicker(document,fieldColors);
  control.open(trigger,'blue',value=>values.push(value));
  return {document,trigger,values,control,panel:document.body.children[0]};
}
test('palette opens above its trigger with twelve colors and one current check',()=>{
  const s=setup();assert.equal(s.panel.children.length,12);
  assert.equal(s.panel.children.filter(node=>node.attributes['aria-checked']==='true').length,1);
  assert.equal(s.panel.children[0].attributes['aria-label'],'蓝色');
  assert.ok(parseFloat(s.panel.style.top)<250);
  assert.equal(s.trigger.attributes['aria-expanded'],'true');
});
test('choosing a color updates once, removes the palette and returns focus',()=>{
  const s=setup();s.panel.children[1].fire('click');
  assert.deepEqual(s.values,['teal']);assert.equal(s.document.body.children.length,0);
  assert.equal(s.trigger.attributes['aria-expanded'],'false');assert.equal(s.trigger.focused,true);
});
test('outside click closes only the palette and consumes the parent close event',()=>{
  const s=setup();const outside=new Element();
  assert.equal(s.document.fire('pointerdown',outside).stopped,true);
  const event=s.document.fire('click',outside);
  assert.equal(event.stopped,true);assert.equal(s.document.body.children.length,0);assert.deepEqual(s.values,[]);
});
test('Escape is consumed without changing color or dismissing the editor',()=>{
  const s=setup();const event=s.document.fire('keydown',s.panel,{key:'Escape'});
  assert.equal(event.stopped,true);assert.deepEqual(s.values,[]);assert.equal(s.document.body.children.length,0);
});
test('a second trigger replaces the first palette; resize dismisses it',()=>{
  const s=setup();const next=new Element();s.control.open(next,'white',()=>{});
  assert.equal(s.document.body.children.length,1);assert.equal(s.trigger.attributes['aria-expanded'],'false');
  s.document.defaultView.fire('resize');assert.equal(s.document.body.children.length,0);
});
test('white and lime serialize as supported colors rather than arbitrary CSS',()=>{
  assert.equal(fieldColors.white,'#ffffff');assert.equal(fieldColors.lime,'#69b800');
  assert.deepEqual(buildFieldOptions(['白色','黄绿色'],[{color:'white'},{color:'lime'}]).map(option=>option.color),['white','lime']);
});
test('palette clamps to a narrow viewport and opens below a trigger near the top',()=>{
  const s=setup();s.control.close();
  s.document.defaultView.innerWidth=240;s.document.defaultView.innerHeight=180;
  s.trigger.getBoundingClientRect=()=>({left:225,top:12,bottom:34});
  s.control.open(s.trigger,'blue',()=>{});
  const panel=s.document.body.children[0];
  assert.equal(panel.style.width,'224px');assert.equal(panel.style.left,'8px');assert.equal(panel.style.top,'42px');
});
