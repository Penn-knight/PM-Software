import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const app = fs.readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const start = app.indexOf('function syncAIGenerationProjectContext(');
const source = app.slice(start, app.indexOf('\nfunction setProjectIDDefaults(', start));
function fixture(previousProjectID) {
  const form = {dataset: {projectContext: previousProjectID}, elements: {feature_name: {value: '旧功能'}}};
  const state = {modules: [{id: 8, project_id: 1}], versions: [{id: 11, project_id: 1, name: 'R1'}]};
  const context = vm.createContext({elements: {aiGenerateForm: form}, state, syncAIGenerationContextFields() {}});
  vm.runInContext(source, context);
  return {form, state, sync: context.syncAIGenerationProjectContext};
}

test('initializing the AI form preserves restored project modules and versions', () => {
  const f = fixture('');
  const modules = f.state.modules, versions = f.state.versions;
  f.sync(1);
  assert.equal(f.state.modules, modules); assert.equal(f.state.versions, versions);
  assert.equal(f.form.dataset.projectContext, '1');
  assert.equal(f.form.elements.feature_name.value, '');
});

test('switching projects clears the previous project module and version data', () => {
  const f = fixture('1');
  f.sync(2);
  assert.equal(f.state.modules.length, 0); assert.equal(f.state.versions.length, 0);
  assert.equal(f.form.dataset.projectContext, '2'); assert.equal(f.form.elements.feature_name.value, '');
});

test('same project keeps shared data while clearing the project removes it', () => {
  const f = fixture('1');
  const versions = f.state.versions;
  f.sync(1);
  assert.equal(f.state.versions, versions); assert.equal(f.form.elements.feature_name.value, '旧功能');
  f.sync(0);
  assert.equal(f.state.modules.length, 0); assert.equal(f.state.versions.length, 0);
});

test('switching after hydration retains the new project snapshot and removes foreign records', () => {
  const f = fixture('1');
  const module = {id: 20, project_id: 2}, version = {id: 21, project_id: 2, name: 'R2'};
  f.state.modules = [module, {id: 8, project_id: 1}];
  f.state.versions = [version, {id: 11, project_id: 1}];
  f.sync(2);
  assert.equal(f.state.modules.length, 1); assert.equal(f.state.versions.length, 1);
  assert.equal(f.state.modules[0], module); assert.equal(f.state.versions[0], version);
});
