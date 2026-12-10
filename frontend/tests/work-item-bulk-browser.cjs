const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
    const user = { id: 1, username: 'owner', company_role: 'admin', status: 'active' };
    const lists = [{ id: 7, project_id: 1, name: 'QA' }, { id: 8, project_id: 1, parent_id: 7, name: '计划' }];
    const group = { id: 11, project_id: 1, name: '待开始' };
    const item = { project_id: 1, created_by: 1, status: 'new', priority: 'P2' };
    const tasks = [101, 102, 103].map((id, index) => ({
      ...item, id, title: '任务' + id, task_list_id: 8, task_group_id: 11, parent_task_id: index ? id - 1 : 0,
    }));
    const bugs = [201, 202].map(id => ({
      ...item, id, title: '缺陷' + id, severity: 'major', bug_list_id: 8, bug_group_id: 11,
    }));
    await page.addInitScript(user => {
      localStorage.setItem('token', 'fixture');
      localStorage.setItem('user', JSON.stringify(user));
      localStorage.setItem('activeProjectId', '1');
      localStorage.setItem('activeView', 'tasks');
    }, user);
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin !== 'http://bulk.test') return route.abort();
      if (url.pathname.startsWith('/api/')) return route.fulfill({ json: {
        user, token: 'fixture', projects: [{ id: 1, name: '项目', owner_id: 1 }], users: [user], members: [{ user_id: 1 }],
        tasks, bugs, task_lists: lists, bug_lists: lists,
        task_groups: [{ ...group, task_list_id: 8 }], bug_groups: [{ ...group, bug_list_id: 8 }],
        field_configurations: [], versions: [], modules: [], notifications: [], activity_logs: [], test_cases: [], test_runs: [],
      } });
      return route.fulfill({ path: path.join(__dirname, '..', url.pathname === '/' ? 'index.html' : url.pathname) });
    });
    await page.goto('http://bulk.test/');
    await page.waitForLoadState('networkidle');

    async function checkFirstFrame(button, kind, requiredID) {
      const result = await button.evaluate(async (button, { kind, requiredID }) => {
        button.click();
        await new Promise(requestAnimationFrame);
        const table = document.querySelector('#' + kind + 'Table');
        const rows = [...table.querySelectorAll('tbody tr[data-' + kind + '-id]')];
        const cells = [table.tHead, ...rows];
        return {
          hasRow: rows.some(row => Number(row.getAttribute('data-' + kind + '-id')) === requiredID),
          allVisible: cells.every(cell => {
            const box = cell.querySelector('input[type=checkbox].mac-bulk-check');
            return box?.checkVisibility({ opacityProperty: true, visibilityProperty: true })
              && getComputedStyle(box).opacity === '1' && !box.disabled;
          }),
        };
      }, { kind, requiredID });
      assert.deepEqual(result, { hasRow: true, allVisible: true }, kind + ' checkboxes must be ready on the first frame');
    }

    for (const kind of ['task', 'bug']) {
      await page.locator('.rail-item[data-view="' + kind + 's"]').click();
      await checkFirstFrame(page.locator('button[data-' + kind + '-list-id="8"]').first(), kind, kind === 'task' ? 101 : 201);
      await page.waitForLoadState('networkidle');
      const table = page.locator('#' + kind + 'Table');
      if (kind === 'task') {
        for (const parentID of [101, 102]) {
          const toggle = table.locator('[data-task-tree-toggle][data-task-id="' + parentID + '"]');
          if (await toggle.getAttribute('aria-expanded') === 'true') await toggle.evaluate(button => button.click());
          await checkFirstFrame(toggle, kind, parentID + 1);
        }
      } else {
        const toggle = table.locator('[data-bug-group-toggle="11"]');
        await toggle.evaluate(button => button.click());
        await checkFirstFrame(toggle, kind, 202);
      }
      const result = await table.evaluate((table, kind) => {
        const boxes = [...table.querySelectorAll('tbody input.mac-bulk-check')];
        const all = table.tHead.querySelector('input.mac-bulk-check');
        const bar = document.querySelector('[data-bulk-bar="' + kind + '"]');
        const state = () => ({
          rows: boxes.filter(box => box.checked).length, highlighted: table.querySelectorAll('tr.is-bulk-selected').length,
          mixed: all.indeterminate, all: all.checked, count: Number(bar.querySelector('.mac-bulk-count strong')?.textContent || 0),
        });
        boxes.at(-1).click();
        const partial = state();
        all.click();
        const full = state();
        all.click();
        return [partial, full, state()];
      }, kind);
      const n = kind === 'task' ? tasks.length : bugs.length;
      assert.deepEqual(result, [
        { rows: 1, highlighted: 1, mixed: true, all: false, count: 1 },
        { rows: n, highlighted: n, mixed: false, all: true, count: n },
        { rows: 0, highlighted: 0, mixed: false, all: false, count: 0 },
      ], kind + ' selection must be reflected during the click');
    }
    console.log('PASS: task and bug checkboxes are visible on first paint, including nested tasks; bulk selection updates synchronously.');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
