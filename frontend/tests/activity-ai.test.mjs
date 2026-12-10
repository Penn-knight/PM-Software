import test from 'node:test';
import assert from 'node:assert/strict';
import {aiActivityReference, aiActivityDisplay} from '../activity-ai.js';

test('AI activity resolves the persisted requirement title without retaining the full prompt', () => {
  const job = aiActivityReference({id:24,project_id:3,status:'failed',prompt_input:JSON.stringify({requirement_title:'装备的测试用例',requirement_description:'large private input'})});
  assert.deepEqual(job, {id:24,project_id:3,status:'failed',title:'装备的测试用例'});
  const display = aiActivityDisplay({target_id:24,action:'created',new_value:'running'}, job);
  assert.equal(display.title, '装备的测试用例 · AI 生成 #24');
  assert.equal(display.description, '发起了用例生成：装备的测试用例');
});

test('AI history uses each event status rather than task status or the latest job status', () => {
  assert.equal(aiActivityDisplay({target_id:24,action:'status_changed',old_value:'running',new_value:'completed'}).description, '将生成状态从“生成中”改为“已完成”');
  for (const [status, expected] of Object.entries({pending:'等待中',running:'生成中',completed:'已完成',failed:'失败',canceled:'已取消',unknown:'unknown'})) {
    assert.equal(aiActivityDisplay({target_id:24,action:'status_changed',new_value:status}, {title:'装备',status:'failed'}).description, `将生成状态改为${expected}`);
  }
});

test('missing or legacy AI records remain explicit without fabricating a title', () => {
  for (const prompt_input of ['not JSON','null','{}']) assert.equal(aiActivityReference({id:1,prompt_input}).title, '');
  assert.equal(aiActivityReference({prompt_input:'{"module_name":"背包"}'}).title, '背包');
  assert.equal(aiActivityDisplay({target_id:9,action:'created'}).title, 'AI 生成 #9（资料不可用）');
});
