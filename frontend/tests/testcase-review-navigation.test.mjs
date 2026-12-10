import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
function fn(name) {
  const start = source.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `${name} must exist`);
  return source.slice(start, source.indexOf('\nfunction ', start + 10));
}

test('review navigation follows the active panel and clears when leaving test cases', () => {
  const button = () => ({ active: false, classList: { toggle(_name, value) { this.owner.active = value; } } });
  const review = button(), cases = button();
  review.classList.owner = review;
  cases.classList.owner = cases;
  let reviewPanelActive = true;
  const bodyClasses = new Set();
  const headings = new Map();
  const permissionLoads = [];
  let caseLoads = 0;
  const ctx = vm.createContext({
    state: { activeView: 'testcases' },
    elements: { pageTitle: {}, pageDescription: {} },
    pageMeta: { testcases: ['测试用例', '创建、查看、评审和分配项目测试用例。'] },
    document: {
      body: { classList: { contains: name => bodyClasses.has(name), toggle: (name, value) => value ? bodyClasses.add(name) : bodyClasses.delete(name) } },
      getElementById: id => { if (!headings.has(id)) headings.set(id, {}); return headings.get(id); },
    },
    renderCaseReviewWorkspace: () => {},
    renderCaseLibraryWorkspace: () => {},
    loadTestCases: async () => { caseLoads += 1; },
    loadPermissions: async options => { permissionLoads.push(options); },
    $: () => reviewPanelActive ? {} : null,
    $$: selector => selector.includes('data-view-shortcut') ? [review] : [cases],
  });
  vm.runInContext(fn('syncTestcaseReviewNavigation'), ctx);
  ctx.syncTestcaseReviewNavigation();
  assert.equal(review.active, true);
  assert.equal(cases.active, false);
  assert.equal(ctx.elements.pageTitle.textContent, '用例评审');
  assert.equal(caseLoads, 1);
  assert.equal(permissionLoads.length, 0);
  assert.equal(headings.get('testCaseWorkHeading').textContent, '待评审');
  ctx.syncTestcaseReviewNavigation();
  assert.equal(caseLoads, 1, 'synchronizing the same review panel must not reload its cases');
  reviewPanelActive = false;
  ctx.syncTestcaseReviewNavigation();
  assert.equal(review.active, false);
  assert.equal(cases.active, true);
  assert.equal(ctx.elements.pageTitle.textContent, '测试用例');
  assert.equal(caseLoads, 2);
  assert.equal(permissionLoads.length, 1);
  assert.equal(permissionLoads[0].quiet, true);
  assert.equal(headings.get('testCaseWorkHeading').textContent, '工作');
  ctx.state.activeView = 'tasks';
  ctx.elements.pageTitle.textContent = '任务中心';
  ctx.syncTestcaseReviewNavigation();
  assert.equal(review.active, false);
  assert.equal(cases.active, false);
  assert.equal(ctx.elements.pageTitle.textContent, '任务中心');
  assert.equal(caseLoads, 2, 'leaving test cases must not load their data');
  assert.equal(permissionLoads.length, 1);
});

test('primary test-case entry returns to list and respects blocked navigation', () => {
  const start = source.indexOf('$$("[data-view]").forEach((button) => {');
  const handlerSource = source.slice(start, source.indexOf('\n});', start) + 4);
  let handler, allowed = true;
  const tabs = [];
  const navigation = { selection: { filter: 'created', module: 'previous' }, expanded: new Set() };
  vm.runInNewContext(handlerSource, {
    $$: () => [{ dataset: { view: 'testcases' }, addEventListener: (_, callback) => { handler = callback; } }],
    caseLibraryNavigation: () => navigation,
    setView: () => allowed ? undefined : false,
    setTab: tab => tabs.push(tab),
  });
  handler();
  assert.deepEqual(tabs, ['testcase-list']);
  assert.equal(navigation.selection.filter, 'all');
  assert.equal(navigation.selection.module, '');
  assert.ok(navigation.expanded.has('all'));
  allowed = false;
  handler();
  assert.equal(tabs.length, 1);
});
