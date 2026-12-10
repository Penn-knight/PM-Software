import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, extname, resolve, relative, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import vm from 'node:vm';

const scriptPath = fileURLToPath(import.meta.url);
// Node 22 exposes its module parser behind this flag. It parses dependencies
// without evaluating application code, and every CLI/npm/CI entry uses it.
if (!vm.SourceTextModule) {
  const result = spawnSync(process.execPath, ['--experimental-vm-modules', '--no-warnings', scriptPath, ...process.argv.slice(2)], { stdio: 'inherit' });
  if (result.error) console.error(result.error);
  process.exit(result.status ?? 1);
}
const args = process.argv.slice(2);
if (args.length && (args.length !== 2 || args[0] !== '--frontend')) {
  console.error('Usage: node scripts/check-frontend.mjs [--frontend directory]');
  process.exit(1);
}
const root = resolve(dirname(scriptPath), '..');
const frontend = args.length ? resolve(args[1]) : resolve(root, 'frontend');
const tests = resolve(frontend, 'tests') + sep;
const files = [];
const directoryEntries = new Map();
function resolveLocalImport(specifier, file) {
  if (specifier.startsWith('./') || specifier.startsWith('../')) {
    return fileURLToPath(new URL(specifier, pathToFileURL(file)));
  }
  if (specifier.startsWith('/') && !specifier.startsWith('//')) {
    const local = new URL(specifier, 'https://frontend.invalid');
    return resolve(frontend, '.' + decodeURIComponent(local.pathname));
  }
  return null;
}
function hasExactPathCase(target) {
  let directory = frontend;
  for (const segment of relative(frontend, target).split(sep)) {
    if (segment === '..') {
      directory = dirname(directory);
      continue;
    }
    if (!directoryEntries.has(directory)) {
      directoryEntries.set(directory, new Set(readdirSync(directory)));
    }
    if (!directoryEntries.get(directory).has(segment)) return false;
    directory = resolve(directory, segment);
  }
  return true;
}
function walk(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (entry.name === 'vendor') continue;
    const path = resolve(directory, entry.name);
    if (entry.isDirectory()) walk(path);
    else if (['.js', '.mjs', '.cjs'].includes(extname(path))) files.push(path);
  }
}
walk(frontend);
let failures = 0;
const graph = new Map();
const modules = new Map();
if (!files.length) {
  console.error(`No JavaScript files found in ${frontend}`);
  failures++;
}
for (const file of files) {
  if (extname(file) === '.cjs') {
    const checked = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
    if (checked.error || checked.status !== 0) {
      console.error(relative(root, file), checked.error || checked.stderr);
      failures++;
    }
    continue;
  }
  let module;
  try {
    module = new vm.SourceTextModule(readFileSync(file, 'utf8'), { identifier: file });
  } catch (error) {
    console.error(relative(root, file), error.message);
    failures++;
    continue;
  }
  // Test fixtures may import generated paths. Check their syntax, but build the
  // static dependency graph only from production modules.
  if (file.startsWith(tests)) continue;
  modules.set(file, module);
  const edges = [];
  for (const specifier of module.dependencySpecifiers) {
    const target = resolveLocalImport(specifier, file);
    if (!target) continue;
    edges.push(target);
    let exists = false;
    try { exists = statSync(target).isFile(); } catch { /* Report the missing module below. */ }
    if (!exists) {
      console.error(`Missing import: ${relative(root, file)} -> ${relative(root, target)}`);
      failures++;
    } else if (!hasExactPathCase(target)) {
      // Windows can resolve this path while Linux cannot. Reject it instead of
      // silently treating differently cased graph nodes as separate modules.
      console.error(`Import path case mismatch: ${relative(root, file)} -> ${relative(root, target)}`);
      failures++;
    }
  }
  graph.set(file, edges);
}
const visited = new Set();
const active = new Set();
function visit(file, chain = []) {
  if (active.has(file)) {
    console.error(`Static import cycle: ${[...chain, file].map(path => relative(root, path)).join(' -> ')}`);
    failures++;
    return;
  }
  if (visited.has(file)) return;
  active.add(file);
  for (const target of graph.get(file) || []) visit(target, [...chain, file]);
  active.delete(file);
  visited.add(file);
}
for (const file of graph.keys()) visit(file);
// Linking checks actual named/default exports as well as existing files. Do not
// evaluate these modules: application initialization must never run in this check.
if (!failures) {
  const link = (specifier, parent) => {
    const target = resolveLocalImport(specifier, parent.identifier);
    if (!target) throw new Error(`External static import requires separate validation: ${specifier}`);
    if (!modules.has(target)) {
      modules.set(target, new vm.SourceTextModule(readFileSync(target, 'utf8'), { identifier: target }));
    }
    return modules.get(target);
  };
  for (const [file, module] of modules) {
    if (module.status !== 'unlinked') continue;
    try {
      await module.link(link);
    } catch (error) {
      console.error(`Invalid module link: ${relative(root, file)}: ${error.message}`);
      failures++;
    }
  }
}
console.log(`Frontend syntax (${files.length} files), static module edges and exports: ${failures} failure(s). Dynamic imports and browser behavior require separate tests.`);
process.exitCode = failures ? 1 : 0;
