import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { paginateWorkItems } from '../work-item-pagination.js';

const appJs = readFileSync(new URL('../app.js', import.meta.url), 'utf8');

test('project list wires the shared work-item pagination with the page-size selector', () => {
  const start = appJs.indexOf('function renderProjectRows(projects) {');
  assert.ok(start >= 0, 'renderProjectRows must exist');
  const body = appJs.slice(start, appJs.indexOf('\nfunction ', start + 10));
  assert.match(body, /paginateWorkItems\s*\(/, 'renderProjectRows must reuse paginateWorkItems');
  assert.match(body, /target:\s*"project"/, 'project pagination must use target "project"');
  assert.match(body, /workView:\s*true/, 'project pagination must always display total count and page-size selector');
  assert.match(body, /defaultSize:\s*30/, 'project pagination must default to 30 rows per page');
  assert.match(body, /label:\s*"项目列表分页"/, 'project pagination must expose an accessible Chinese aria-label');
});

test('paginateWorkItems slices project lists, flips pages, changes page size, and resets on scope change', () => {
  const nodes = new Map();
  let nav = null;
  const wrap = { scrollTop: 90, after(el) { nav = el; nodes.set(el.id, el); } };
  const table = { closest(sel) { return sel === '.table-wrap' ? wrap : null; } };
  const attrs = new Map();
  const makeNav = () => ({
    id: '',
    className: '',
    hidden: false,
    innerHTML: '',
    setAttribute(k, v) { attrs.set(k, v); },
    toggleAttribute(k, on) { if (on) attrs.set(k, ''); else attrs.delete(k); },
    querySelector() { return { focus() {} }; },
    onclick: null,
    onchange: null,
  });
  const storage = new Map();
  globalThis.localStorage = {
    getItem: k => (storage.has(k) ? storage.get(k) : null),
    setItem: (k, v) => storage.set(k, String(v)),
  };
  globalThis.document = {
    getElementById: id => nodes.get(id) || null,
    createElement: () => makeNav(),
  };

  const projects = Array.from({ length: 35 }, (_, i) => ({ id: i + 1, name: `项目 ${i + 1}` }));
  let scope = 'all';
  let lastPage = [];
  const render = () => {
    lastPage = paginateWorkItems(projects, {
      key: `project-page-size:99:${scope}`,
      fallbackKey: 'project-page-size:99:all',
      workView: true,
      target: 'project',
      table,
      defaultSize: 30,
      label: '项目列表分页',
      signature: JSON.stringify([scope, projects.map(p => p.id)]),
      render,
    });
  };

  render();
  assert.equal(lastPage.length, 30);
  assert.equal(lastPage[0].id, 1);
  assert.equal(nav.id, 'projectListPagination');
  assert.equal(nav.hidden, false);
  assert.match(nav.innerHTML, /共 35 条/);
  assert.match(nav.innerHTML, /30 条\/页/);
  assert.match(nav.innerHTML, /1 \/ 2/);

  // Click 下一页
  nav.onclick({ target: { closest: () => ({ dataset: { step: '1' }, disabled: false }) } });
  assert.equal(lastPage.length, 5);
  assert.equal(lastPage[0].id, 31);
  assert.equal(wrap.scrollTop, 0);
  assert.match(nav.innerHTML, /2 \/ 2/);

  // Change page size to 50
  nav.onchange({ target: { matches: () => true, value: '50' } });
  assert.equal(lastPage.length, 35);
  assert.match(nav.innerHTML, /1 \/ 1/);
  assert.equal(storage.get('project-page-size:99:all'), '50');

  // Switch back to 30, go to page 2, then switch scope -> resets to page 1
  nav.onchange({ target: { matches: () => true, value: '30' } });
  nav.onclick({ target: { closest: () => ({ dataset: { step: '1' }, disabled: false }) } });
  assert.equal(lastPage[0].id, 31);
  scope = 'participating';
  render();
  assert.equal(lastPage[0].id, 1);
});
