import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import vm from 'node:vm';
import {fieldColor} from '../field-option-config.js';
const source=readFileSync(new URL('../app.js',import.meta.url),'utf8');
function fn(name){const start=source.indexOf(`function ${name}(`);assert.ok(start>=0,name);return source.slice(start,source.indexOf('\nfunction ',start+10));}
const options=[{id:'iOS',label:'苹果',color:'blue'},{id:'Android',label:'安卓',color:'green'}];
const ctx=vm.createContext({configuredSystemField:()=>({options}),fieldColor,escapeHTML:value=>String(value).replaceAll('<','&lt;'),escapeAttribute:value=>value});
for(const name of ['configuredSystemOptionColor','configuredFieldBadge']) vm.runInContext(fn(name),ctx);

test('all frontend styles omit colored leading borders from shared field tags',()=>{
  for(const file of readdirSync(new URL('../',import.meta.url)).filter(name=>name.endsWith('.css'))) {
    const css=readFileSync(new URL(`../${file}`,import.meta.url),'utf8');
    assert.equal(/(?:border-left|border-inline-start)\s*:[^;}]*var\(--field-color\)/.test(css),false,file);
  }
});
test('multi-platform display stays one badge and retains configured labels plus unknown stored values',()=>{
  const markup=ctx.configuredFieldBadge('bug','platforms',['iOS','Android','PC']);
  assert.equal((markup.match(/<span/g)||[]).length,1);
  assert.match(markup,/>苹果\/安卓\/PC<\/span>/);
  assert.match(markup,/--field-color:#/);
});
test('single-value tags retain configuration linkage and escape labels',()=>{
  assert.match(ctx.configuredFieldBadge('bug','type','iOS'),/>苹果<\/span>/);
  assert.equal(ctx.configuredFieldBadge('bug','type','unknown'),'');
  options.push({id:'unsafe',label:'<script>alert(1)</script>',color:'red'});
  try {
    const markup=ctx.configuredFieldBadge('bug','type','unsafe');
    assert.match(markup,/&lt;script>/);
    assert.doesNotMatch(markup,/<script>/);
  } finally { options.pop(); }
});
test('defect detail renders platforms as one unified slash-joined badge in editable and read-only views',()=>{
  const detail=vm.createContext({
    ...ctx,configuredFieldBadge:ctx.configuredFieldBadge,
    configuredFieldLabel:(_target,_key,value)=>options.find(o=>o.id===String(value))?.label||value,
    bugDetailPlatformSummary:items=>items.join('/'),renderBugDetailSemanticTag:(_,__,text)=>`<span>${text}</span>`,
  });
  vm.runInContext(fn('renderBugDetailFieldValue'),detail);
  for(const readOnly of [false,true]) {
    const markup=detail.renderBugDetailFieldValue({platforms:['iOS','Android','PC']},'platforms',{readOnly});
    assert.equal((markup.match(/class="configured-field-badge"/g)||[]).length,1);
    assert.match(markup,/class="bug-platform-tags"/);
    assert.match(markup,/>苹果\/安卓\/PC<\/span>/);
    assert.ok(markup.includes(`--field-color:${fieldColor('blue')}`));
    assert.equal(markup.includes('data-bug-detail-edit="platforms"'),!readOnly);
  }
});
