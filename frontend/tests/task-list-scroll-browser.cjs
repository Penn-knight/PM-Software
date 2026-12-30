const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

// Real application markup and styles, with all requests handled in memory.
async function checkTaskListScroll(page) {
  const user = { id: 1, username: 'test', company_role: 'admin', status: 'active' };
  const grants = { 'task:create': true, 'task:list_manage': true, 'policy:task-list-delete': true };
  const lists = [];
  function addYear(id, name, count) {
    lists.push({ id, name, project_id: 1, created_by: 1 });
    for (let i = 0; i < count; i++) {
      lists.push({ id: id + i + 1, parent_id: id, project_id: 1, created_by: 1, name: `1.8.${Math.floor(i / 10)}.${i % 10}` });
    }
  }
  addYear(100, '2026', 20);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(6000);
  await page.addInitScript(user => {
    localStorage.setItem('token', 'fixture');
    localStorage.setItem('user', JSON.stringify(user));
    localStorage.setItem('activeView', 'tasks');
    localStorage.setItem('activeProjectId', '1');
  }, user);
  await page.route('**/*', route => {
    const { origin, pathname } = new URL(route.request().url());
    if (origin !== 'http://task-lists.test') return route.abort();
    if (pathname.startsWith('/api/')) {
      return route.fulfill({ json: {
        user, users: [user], token: 'fixture', members: [{ user_id: 1 }],
        projects: [{ id: 1, name: '项目', owner_id: 1, permission_actor_id: 1, effective_permissions: grants }],
        permissions: [], matrix: { version: 1, grants: {} }, effective_permissions: grants, task_lists: lists,
        tasks: [], bugs: [], task_groups: [], versions: [], modules: [], activity_logs: [], notifications: [],
        test_cases: [], jobs: [], test_runs: [], field_configurations: [],
      } });
    }
    const file = path.join(__dirname, '..', pathname === '/' ? 'index.html' : pathname);
    return fs.existsSync(file) ? route.fulfill({ path: file }) : route.fulfill({ status: 404 });
  });

  const list = page.locator('#taskListItems');
  const row = id => list.locator(`[data-task-list-row-id="${id}"]`);
  const group = id => list.locator(`[data-task-list-children="${id}"]`);
  const y = async el => (await el.boundingBox()).y;
  const offset = el => el.evaluate(node => node.scrollTop);
  const overflow = el => el.evaluate(node => node.scrollHeight - node.clientHeight);
  const scroll = (el, top) => el.evaluate((node, top) => { node.scrollTop = top; }, top);
  await page.goto('http://task-lists.test/', { waitUntil: 'networkidle' });
  await row(101).waitFor();
  assert.equal(await overflow(list), 0);
  assert.equal(await y(group(100)), await y(row(101)), 'track starts at the first version');
  const headerY = await y(row(100));
  await row(102).hover();
  await page.mouse.wheel(0, 430);
  await page.waitForFunction(() => document.querySelector('[data-task-list-children]').scrollTop > 0);
  assert.equal(await y(row(100)), headerY, 'scrolling versions must leave the year in place');

  addYear(200, '2027', 42);
  addYear(300, '2028', 1);
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.reload({ waitUntil: 'networkidle' });
  assert.equal(await overflow(list), 0);
  assert.equal(await overflow(group(300)), 0);
  await scroll(group(100), 88);
  await scroll(group(200), 132);
  const toggle = list.locator('[data-task-list-toggle="300"]');
  await toggle.click();
  assert.equal(await group(300).count(), 0);
  await toggle.click();
  assert.equal(await offset(group(100)), 88);
  assert.equal(await offset(group(200)), 132);

  // A short scrollport must not clip the actions of its only row.
  await row(301).hover();
  await row(301).locator('[data-task-list-more-button]').click();
  await row(301).locator('[data-task-list-more-action="rename"]').click();
  await row(301).locator('input').press('Escape');
  assert.equal(await offset(group(200)), 132);
  await page.setViewportSize({ width: 1100, height: 602 });
  await row(301).scrollIntoViewIfNeeded();
  assert.ok(await y(row(301)) < 602, 'last year stays reachable in a short window');
  assert.deepEqual(errors, []);
}

(async () => {
  const browser = await chromium.launch({
    channel: process.env.BROWSER_CHANNEL || 'chrome', headless: true, ignoreDefaultArgs: ['--hide-scrollbars'],
  });
  try {
    const page = await browser.newPage({ viewport: { width: 2560, height: 1271 }, serviceWorkers: 'block' });
    await checkTaskListScroll(page);
    console.log('PASS: task list child scrolling, year alignment and menu visibility');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
