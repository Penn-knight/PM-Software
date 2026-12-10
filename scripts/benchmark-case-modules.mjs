// CPU-only fixture; this is not a browser load-time benchmark.
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { caseModuleName, createCaseModuleResolver } from '../frontend/test-case-review.js';

const modules = Array.from({ length: 1000 }, (_, id) => ({ id: id + 1, name: `module-${id}` }));
const jobs = Array.from({ length: 1000 }, (_, id) => ({ id: id + 1, prompt_input: JSON.stringify({ module_name: `job-${id}` }) }));
const cases = Array.from({ length: 10000 }, (_, id) => ({ module_id: id % 5 ? id % 1000 + 1 : 0, ai_job_id: id % 1000 + 1 }));
const before = () => cases.map(item => caseModuleName(item, modules, jobs));
const after = () => {
  const resolve = createCaseModuleResolver(modules, jobs);
  return cases.map(resolve);
};
assert.deepEqual(after(), before());
function medianMilliseconds(run) {
  for (let i = 0; i < 3; i++) run();
  const samples = Array.from({ length: 9 }, () => {
    const start = performance.now();
    run();
    return performance.now() - start;
  }).sort((a, b) => a - b);
  return Number(samples[4].toFixed(3));
}
const beforeMs = medianMilliseconds(before);
const afterMs = medianMilliseconds(after);
console.log(JSON.stringify({ node: process.version, modules: modules.length, jobs: jobs.length, cases: cases.length, samples: 9, beforeMs, afterMs, speedup: Number((beforeMs / afterMs).toFixed(2)), outputsEqual: true }, null, 2));
