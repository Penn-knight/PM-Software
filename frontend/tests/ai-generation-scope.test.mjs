import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../ai-generation-scope.js', import.meta.url));
const {isMyGeneratedDraft, ownsAIRecord, visibleCaseList} = await import('data:text/javascript;base64,' + source.toString('base64'));

const draft = {id: 1, project_id: 10, created_by: 3, status: 'draft', source: 'ai'};
test('generated rows, job and their steps require a matching actor and project even for old AI job references', () => {
  const cases = [
    draft,
    {...draft,id:2,created_by:4},
    {...draft,id:3,source:'',ai_job_id:51},
    {...draft,id:4,project_id:20},
    {...draft,id:5,created_by:0},
    {...draft,id:6,created_by:4,status:'deprecated'},
    {...draft,id:7,created_by:4,source:'manual'},
    {...draft,id:8,created_by:4,source:'import',ai_job_id:8},
  ];
  const steps = Object.fromEntries(cases.map(item => [item.id, [{action: 'step '+item.id}]]));
  const visible = visibleCaseList({test_cases:cases, steps_by_test_case:steps},3,10);
  assert.deepEqual(visible.cases.map(item => item.id),[1,3,7]);
  assert.deepEqual(Object.keys(visible.steps),['1','3','7']);
  assert.deepEqual(cases.filter(item => isMyGeneratedDraft(item,3,10)).map(item => item.id),[1,3]);
  assert.equal(ownsAIRecord(draft,4,10),false);
  assert.equal(ownsAIRecord(draft,3,20),false);
  assert.equal(ownsAIRecord({...draft,created_by:0},0,10),false);
});

test('shared review and library rows never enter another account’s generation table', () => {
  for (const status of ['pending_review','rejected','in_library','execution_pending','execution_completed']) {
    const item={...draft,status};
    assert.deepEqual(visibleCaseList({test_cases:[item]},4,10).cases,[item]);
    assert.equal(isMyGeneratedDraft(item,4,10),false);
    assert.equal(isMyGeneratedDraft(item,3,10),false);
  }
});
