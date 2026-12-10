import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const checker = fileURLToPath(new URL('./check-frontend.mjs', import.meta.url));
function check(files) {
  const directory = mkdtempSync(join(tmpdir(), 'frontend-quality-'));
  try {
    for (const [name, source] of Object.entries(files)) {
      const target = join(directory, name);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, source);
    }
    const result = spawnSync(process.execPath, [checker, '--frontend', directory], { encoding: 'utf8', timeout: 10000 });
    assert.ifError(result.error);
    return { status: result.status, output: result.stdout + result.stderr };
  } finally {
    assert.equal(dirname(directory), tmpdir(), 'Fixture cleanup must stay in the OS temporary directory.');
    rmSync(directory, { recursive: true, force: true });
  }
}

test('finds same-line and commented static imports and re-exports', () => {
  for (const source of [
    "const before = 1; import './missing.js';",
    "import /* explanation */ './missing.js';",
    "export /* explanation */ { value } from './missing.js';",
  ]) {
    const result = check({ 'app.js': source });
    assert.equal(result.status, 1, result.output);
    assert.match(result.output, /Missing import:/);
  }
});

test('ignores import-like comments and strings without executing source', () => {
  const result = check({ 'app.js': `throw new Error('must never execute');
// import './missing.js';
const snippet = \`import './also-missing.js';\`;
/* import './missing-too.js'; */` });
  assert.equal(result.status, 0, result.output);
});

test('resolves local URL paths, query strings and encoded module names', () => {
  const result = check({
    'app.js': "import './with%20space.js?v=1'; export { value } from '/value.js#v2';",
    'with space.js': '',
    'value.js': 'export const value = 1;',
  });
  assert.equal(result.status, 0, result.output);
});

test('fails on static cycles and all JavaScript syntax errors', () => {
  const cycle = check({ 'a.js': "export * from './b.js';", 'b.js': "import './a.js';" });
  assert.equal(cycle.status, 1, cycle.output);
  assert.match(cycle.output, /Static import cycle:/);
  for (const name of ['app.js', 'tests/example.test.mjs', 'tests/example.cjs']) {
    const result = check({ [name]: 'const broken = ;' });
    assert.equal(result.status, 1, result.output);
  }
});

test('fails on directory imports and empty discovery', () => {
  const directory = check({ 'app.js': "import './module';", 'module/index.js': '' });
  assert.equal(directory.status, 1, directory.output);
  assert.match(directory.output, /Missing import:/);
  const empty = check({});
  assert.equal(empty.status, 1, empty.output);
  assert.match(empty.output, /No JavaScript files/);
});

test('rejects mismatched file and directory case on every platform', () => {
  for (const files of [
    { 'a.js': "import './B.js';", 'b.js': "import './A.js';" },
    { 'app.js': "import './Widgets/card.js';", 'widgets/card.js': '' },
  ]) {
    const result = check(files);
    assert.equal(result.status, 1, result.output);
    assert.match(result.output, /Import path case mismatch:|Missing import:/);
    if (process.platform === 'win32') assert.match(result.output, /Import path case mismatch:/);
  }
  const exactCase = check({ 'app.js': "import './Widgets/Card.js';", 'Widgets/Card.js': '' });
  assert.equal(exactCase.status, 0, exactCase.output);
});

test('validates named and default exports without executing linked modules', () => {
  for (const source of [
    "import { missing } from './value.js';",
    "import missing from './value.js';",
    "export { missing } from './value.js';",
  ]) {
    const result = check({ 'app.js': source, 'value.js': 'export const value = 1;' });
    assert.equal(result.status, 1, result.output);
    assert.match(result.output, /Invalid module link:.*does not provide an export/);
  }
  const valid = check({
    'app.js': "import fallback, { value } from './value.js'; throw new Error('must not evaluate');",
    'value.js': 'export const value = 1; export default value;',
  });
  assert.equal(valid.status, 0, valid.output);
});
