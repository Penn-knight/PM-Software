const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    const user = { id: 1, username: 'tester', company_role: 'admin', status: 'active' };
    const tasks = [
      { id: 101, title: '父任务', project_id: 1, parent_task_id: 0, status: 'new', created_by: 1, assignee_id: 1 },
      { id: 102, title: '子任务', project_id: 1, parent_task_id: 101, status: 'new', created_by: 1, assignee_id: 1 },
    ];
    const errors = [];
    page.on('pageerror', e => { errors.push(e.message); console.error('PAGE ERROR', e.message); });
    await page.addInitScript(user => {
      localStorage.setItem('token', 'fixture'); localStorage.setItem('user', JSON.stringify(user));
      localStorage.setItem('activeProjectId', '1'); localStorage.setItem('activeView', 'tasks');
    }, user);
    await page.route('http://task-columns.test/**', async route => {
      const pathname = new URL(route.request().url()).pathname;
      if (pathname.startsWith('/api/')) return route.fulfill({ contentType: 'application/json', body: JSON.stringify({
        user, token: 'fixture', projects: [{ id: 1, name: '测试项目', owner_id: 1 }], users: [user], members: [user], tasks,
        bugs: [], task_lists: [], versions: [], modules: [], permissions: [], field_configurations: [],
        activity_logs: [], notifications: [], test_cases: [], test_runs: [],
      }) });
      const file = path.join(process.cwd(), 'frontend', pathname === '/' ? 'index.html' : pathname);
      return route.fulfill({ body: fs.readFileSync(file), contentType: ({ '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css' })[path.extname(file)] || 'application/octet-stream' });
    });
    await page.goto('http://task-columns.test/');
    const checkColumns = async () => {
      await page.locator('#taskRows .task-title-cell').first().waitFor();
      assert.deepEqual((await page.locator('#taskTable thead th').allTextContents()).slice(0, 2), ['ID', '标题']);
      for (const row of await page.locator('#taskRows tr[data-task-id]').all()) {
        assert.equal(await row.locator('td').first().getAttribute('data-task-field-key'), 'task-id');
        assert.match(await row.locator('td').nth(1).getAttribute('class'), /task-title-cell/);
      }
    };
    await checkColumns();
    await page.reload(); await checkColumns();
    const toggle = page.locator('[data-task-tree-toggle][data-task-id="101"]');
    if (await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click();
    await page.locator('#taskRows tr[data-task-id="102"]').waitFor(); await checkColumns();
    await page.locator('#taskFieldConfigButton').click();
    assert.equal(await page.locator('#taskFieldConfigMenu .task-field-config-list [data-task-field-key="task-id"]').count(), 0);
    await page.locator('#taskFieldConfigMenu .task-field-config-list [data-task-field-key="title"] [data-task-field-visibility]').click();
    assert.equal(await page.locator('#taskTable thead th').first().innerText(), 'ID');
    assert.equal(await page.locator('#taskTable .task-title-heading').count(), 0);
    await page.reload();
    await page.locator('#taskRows tr[data-task-id]').first().waitFor();
    assert.equal(await page.locator('#taskTable .task-title-heading').count(), 0);
    await page.locator('#taskFieldConfigButton').click();
    await page.locator('#taskFieldConfigMenu .task-field-config-list [data-task-field-key="title"] [data-task-field-visibility]').click();
    await page.locator('#taskFieldConfigButton').click(); await checkColumns();
    await page.locator('[data-open-task-create]').click();
    assert.equal(await page.locator('#taskQuickCreateRows td').first().getAttribute('data-task-field-key'), 'task-id');
    assert.equal(await page.locator('#taskQuickCreateRows td').nth(1).locator('input').count(), 1);
    await page.keyboard.press('Escape');
    await page.locator('.rail-item[data-view="projects"]').click();
    await page.locator('.rail-item[data-view="tasks"]').click(); await checkColumns();
    // Older saved layouts retain their other columns while ID becomes fixed.
    await page.evaluate(() => localStorage.setItem('task-center-field-configuration:1', JSON.stringify({
      version: 2, order: ['priority', 'task-id', 'status'], visibleKeys: ['priority', 'task-id', 'status'],
    })));
    await page.reload(); await checkColumns();
    assert.deepEqual((await page.locator('#taskTable thead th').allTextContents()).slice(0, 4), ['ID', '标题', '优先级', '状态']);
    // Persist a reordered title and verify header/body/quick-create agreement.
    await page.locator('#taskFieldConfigButton').click();
    const titleItem = page.locator('#taskFieldConfigMenu .task-field-config-list [data-task-field-key="title"]');
    const priorityItem = page.locator('#taskFieldConfigMenu .task-field-config-list [data-task-field-key="priority"]');
    await titleItem.locator('.task-field-config-drag').dispatchEvent('pointerdown');
    const transfer = await page.evaluateHandle(() => new DataTransfer());
    await titleItem.dispatchEvent('dragstart', { dataTransfer: transfer });
    await priorityItem.dispatchEvent('drop', { dataTransfer: transfer });
    await titleItem.dispatchEvent('dragend', { dataTransfer: transfer });
    assert.deepEqual((await page.locator('#taskTable thead th').allTextContents()).slice(0, 3), ['ID', '优先级', '标题']);
    await page.reload();
    await page.locator('#taskRows .task-title-cell').first().waitFor();
    assert.deepEqual((await page.locator('#taskTable thead th').allTextContents()).slice(0, 3), ['ID', '优先级', '标题']);
    await page.locator('[data-open-task-create]').click();
    assert.equal(await page.locator('#taskQuickCreateRows td').nth(2).locator('input').count(), 1);
    await page.keyboard.press('Escape');
    await page.locator('#taskFieldConfigButton').click();
    await page.locator('#taskFieldConfigMenu .task-field-config-list [data-task-field-key="title"] [data-task-field-visibility]').click();
    await page.locator('#taskFieldConfigButton').click();
    await page.locator('[data-open-task-create]').click();
    await page.locator('#taskQuickCreateTitle').waitFor();
    assert.equal(await page.locator('#taskTable .task-title-heading').count(), 1);
    assert.deepEqual(errors, []);
    console.log('PASS fixed ID, configurable title hide/show/reorder persistence, old-layout migration and quick-create alignment');
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
