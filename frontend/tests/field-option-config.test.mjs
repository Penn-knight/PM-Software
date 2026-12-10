import test from 'node:test';
import assert from 'node:assert/strict';
import {activeFieldOptions, buildFieldOptions, fieldColor} from '../field-option-config.js';

test('editor reads real active options in configured order without mutating configuration', () => {
  const config = {options:[{id:'性能',label:'性能测试',color:'orange',position:1,active:true},{id:'功能',label:'功能测试',color:'blue',position:0,active:true},{id:'legacy',label:'旧类型',position:2,active:false}]};
  const before = JSON.stringify(config);
  assert.deepEqual(activeFieldOptions(config).map(option=>option.label), ['功能测试','性能测试']);
  assert.equal(JSON.stringify(config),before);
});
test('rename, recolor and reorder retain stable IDs and status semantics', () => {
  const metadata = [{id:'fixed',label:'已修复',color:'green',semantic:'in_progress',built_in:true},{id:'new',label:'新建',color:'gray',semantic:'todo',built_in:true}];
  const result = buildFieldOptions(['待验收','待处理'],metadata);
  assert.deepEqual(result.map(option=>[option.id,option.label,option.semantic,option.position]),[['fixed','待验收','in_progress',0],['new','待处理','todo',1]]);
  assert.equal(metadata[0].label,'已修复');
});
test('new options use server-assigned IDs and supported color tokens', () => {
  assert.deepEqual(buildFieldOptions([' 新类型 '],[{color:fieldColor('blue')}]),[{id:'',label:'新类型',color:'blue',position:0,active:true}]);
});
test('reject empty, duplicate names and unsupported colors before saving', () => {
  assert.throws(()=>buildFieldOptions([]),/至少保留/);
  assert.throws(()=>buildFieldOptions([' ']),/不能为空/);
  assert.throws(()=>buildFieldOptions(['SDK','sdk']),/不能重复/);
  assert.throws(()=>buildFieldOptions(['类型'],[{color:'#abcdef'}]),/支持的选项颜色/);
});

test('removed and previously retired options keep their IDs for existing records', () => {
  const existing = [{id:'功能',label:'功能',color:'blue',position:0,active:true,built_in:true},{id:'legacy',label:'旧类型',color:'gray',position:1,active:false}];
  const result = buildFieldOptions(['新类型'],[{id:'',color:'teal'}],existing);
  assert.equal(result[0].active,true);
  assert.deepEqual(result.slice(1).map(option=>[option.id,option.active]),[['功能',false],['legacy',false]]);
  assert.equal(existing[0].active,true);
});
