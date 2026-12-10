import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {fieldColor} from '../field-option-config.js';
const source=readFileSync(new URL('../app.js',import.meta.url),'utf8');
const start=source.indexOf('function bugVersionColor(');
const colorStart=source.indexOf('function customFieldOptionColor(');
const code=source.slice(colorStart,source.indexOf('\nfunction ',colorStart+10))+'\n'+source.slice(start,source.indexOf('\nfunction ',start+10));
test('version badges use persisted option colors including historical selections',()=>{
  const ctx=vm.createContext({fieldColor,linkedBugVersionFields:()=>[],
    configuredSystemField:()=>({options:[{label:'1.7.2.0',color:'red',active:false},{label:'1.7.3.0',color:'green',active:true}]}),
    systemFieldOverride:()=>({options:['1.7.2.0'],colors:['blue']})});
  vm.runInContext(code,ctx);
  assert.equal(ctx.bugVersionColor('1.7.2.0'),fieldColor('red'));
  assert.equal(ctx.bugVersionColor('1.7.3.0'),fieldColor('green'));
  assert.equal(ctx.bugVersionColor('-空-'),'');
});
test('linked version colors agree with the custom field and retain legacy fallback',()=>{
  const ctx=vm.createContext({fieldColor,linkedBugVersionFields:()=>[{id:'release',options:['版本A','版本B']}],
    configuredSystemField:()=>null,
    systemFieldOverride:key=>key==='custom:release'?{colors:['purple']}:{options:['旧版本'],colors:['red']}});
  vm.runInContext(code,ctx);
  assert.equal(ctx.bugVersionColor('版本A'),fieldColor('purple'));
  assert.equal(ctx.bugVersionColor('版本B'),fieldColor('green'));
  assert.equal(ctx.bugVersionColor('旧版本'),fieldColor('red'));
});
