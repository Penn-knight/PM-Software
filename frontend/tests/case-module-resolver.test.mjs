import test from 'node:test';
import assert from 'node:assert/strict';
import { caseModuleName, createCaseModuleResolver } from '../test-case-review.js';

test('indexed module resolution preserves legacy fallback and first-match semantics', () => {
  const modules = [{ id: '1', name: '模块' }, { id: 1, name: '重复' }, { id: 'invalid', name: '无效' }];
  const jobs = [
    { id: '2', prompt_input: '{"module_name":" AI 模块 "}' },
    { id: 2, prompt_input: '{"module_name":"重复"}' },
    { id: 3, prompt_input: 'not json' }, { id: 4, prompt_input: 'null' },
  ];
  const resolve = createCaseModuleResolver(modules, jobs);
  for (const item of [{module_id:1, ai_job_id:2}, {ai_job_id:2}, {ai_job_id:3}, {ai_job_id:4}, {}, {module_id:'invalid'}]) {
    assert.equal(resolve(item), caseModuleName(item, modules, jobs));
  }
  assert.equal(createCaseModuleResolver([{id:1,name:'另一项目'}], [])({module_id:1}), '另一项目');
});

test('large batches index modules once and decode each job prompt once per render', () => {
  let moduleReads = 0, promptReads = 0;
  const modules = Array.from({length: 1000}, (_, id) => ({get id() { moduleReads++; return id; }, name: `模块${id}`}));
  const jobs = [{id:1, get prompt_input() { promptReads++; return '{"module_name":"导入"}'; }}];
  const resolve = createCaseModuleResolver(modules, jobs);
  for (let i = 0; i < 10000; i++) {
    assert.equal(resolve({module_id:999}), '模块999');
    assert.equal(resolve({ai_job_id:1}), '导入');
  }
  assert.equal(moduleReads, 1000);
  assert.equal(promptReads, 1);
});
