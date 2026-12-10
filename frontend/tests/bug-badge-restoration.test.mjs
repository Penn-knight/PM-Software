import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const source=readFileSync(new URL('../app.js',import.meta.url),'utf8');
const start=source.indexOf('function renderBugFixedFieldCell(');
const code=source.slice(start,source.indexOf('\nfunction ',start+10));
const context=vm.createContext({});
vm.runInContext(code,context);
const bug={id:1,type:'界面',priority:'P2',severity:'major',status:'assigned',is_reproducible:false,platforms:['iOS','Android','PC']};
const row={...bug,reproducible:'否',platforms:'iOS、Android、PC'};
const dependencies={
  configuredBadge:()=>'<span class="configured-field-badge">不应替换原样式</span>',
  configuredLabel:(key,value,fallback)=>key==='type'?'界面测试':fallback,
  label:value=>({major:'一般',assigned:'已指派'})[value]||value,
  priority:()=>({label:'中',tone:'p2'}),
};
test('bug table retains original badge classes and linked labels',()=>{
  for(const [key,className] of [['type','bug-field-badge--type'],['priority','task-priority-badge priority-p2'],['severity','status-pill'],['reproducible','bug-field-badge--reproducible']]) {
    const markup=context.renderBugFixedFieldCell(key,row,bug,dependencies);
    assert.ok(markup.includes(className));
    assert.doesNotMatch(markup,/configured-field-badge|border-left/);
  }
  assert.match(context.renderBugFixedFieldCell('type',row,bug,dependencies),/>界面测试<\/span>/);
});
test('platforms render one unified slash-joined tag with configured label and color',()=>{
  const labels={iOS:'苹果',Android:'安卓',PC:'电脑'};
  const colors={iOS:'#4d83d4',Android:'#289b70',PC:'#787bc7'};
  const markup=context.renderBugFixedFieldCell('platforms',row,bug,{
    ...dependencies,configuredLabel:(_key,value)=>labels[value],configuredColor:(_key,value)=>colors[value],
  });
  assert.match(markup,/class="bug-platform-tags"/);
  assert.equal((markup.match(/bug-field-badge--platform/g)||[]).length,1);
  assert.ok(markup.includes(`background-color:${colors.iOS}`));
  assert.ok(markup.includes('data-value="iOS">苹果/安卓/电脑</span>'));
  assert.doesNotMatch(markup,/border-left|苹果、安卓、电脑/);
});

test('saved table tags use configured backgrounds without changing original badge structure',()=>{
  for(const key of ['type','priority','severity','status','reproducible','platforms']) {
    const markup=context.renderBugFixedFieldCell(key,row,bug,{...dependencies,configuredColor:()=> '#69b800'});
    assert.match(markup,/background-color:#69b800/);
    assert.doesNotMatch(markup,/border-left/);
  }
});
