const path = require('node:path');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');

(async () => {
  const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'msedge', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    page.setDefaultTimeout(15000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const user = { id: 1, username: 'owner', display_name: '负责人', company_role: 'admin', status: 'active' };
    const grants = { 'task:update': true, 'bug:update': true, 'field:update': true };
    const names = ['待开始', '进行中', '已解决', '延期中', '已关闭'];
    const statuses = ['new', 'in_progress', 'fixed', 'deferred', 'closed'];
    const lists = [{ id: 9, project_id: 1, name: '父清单' }, { id: 10, project_id: 1, parent_id: 9, name: '子清单' }];
    const groups = target => names.map((name, index) => ({ id: index + 1, project_id: 1, [`${target}_list_id`]: 10, name, sort_order: index }));
    const records = target => [5, 3, 1, 4, 2, 1].map((groupID, index) => ({
      id: index + 101, project_id: 1, [`${target}_list_id`]: 10, [`${target}_group_id`]: groupID,
      title: `${target}排序${index}`, status: statuses[groupID - 1], priority: 'P2', severity: 'major',
      assignee_id: 1, created_by: 1, created_at: `2026-11-0${index + 1}T00:00:00Z`,
    }));
    const tasks = records('task'), bugs = records('bug');
    const expandedParents = new Set();
    for (const [id, parent, group] of [[201, 103, 5], [202, 103, 1], [203, 201, 1], [204, 201, 5]]) {
      tasks.push({ ...tasks[2], id, parent_task_id: parent, title: `子任务${id}`,
        task_group_id: group, status: statuses[group - 1] });
    }
    await page.addInitScript(user => {
      localStorage.setItem('token', 'fixture'); localStorage.setItem('user', JSON.stringify(user));
      localStorage.setItem('activeProjectId', '1');
      if (!localStorage.getItem('activeView')) localStorage.setItem('activeView', 'bugs');
    }, user);
    await page.route('https://**', route => route.abort());
    await page.route('http://status-sort.test/**', async route => {
      const request = route.request(), pathname = new URL(request.url()).pathname;
      if (pathname.endsWith('/task-disclosures')) {
        if (request.method() === 'PUT') {
          const entry = request.postDataJSON();
          if (entry.expanded) expandedParents.add(entry.item_id);
          else expandedParents.delete(entry.item_id);
          return route.fulfill({status:204});
        }
        return route.fulfill({json:{expanded:[...expandedParents].map(item_id=>({kind:'parent',list_id:0,item_id}))}});
      }
      if (pathname.startsWith('/api/')) {
        let data = { user, token: 'fixture', users: [user], members: [{ user_id: 1, project_id: 1 }],
          projects: [{ id: 1, name: '排序项目', owner_id: 1, permission_actor_id: 1, effective_permissions: grants }],
          effective_permissions: grants, matrix: { version: 1, grants: {} }, permissions: [], tasks, bugs,
          task_lists: lists, bug_lists: lists, task_groups: groups('task'), bug_groups: groups('bug'),
          field_configurations: [], task_custom_fields: [], modules: [], versions: [], notifications: [],
          activity_logs: [], comments: [], attachments: [], test_cases: [], test_runs: [] };
        const transition = pathname.match(/^\/api\/v1\/(tasks|bugs)\/(\d+)\/status$/);
        if (transition && request.method() === 'PATCH') {
          const target = transition[1] === 'tasks' ? 'task' : 'bug';
          const record = (target === 'task' ? tasks : bugs).find(item => item.id === Number(transition[2]));
          const groupID = Number(request.postDataJSON().status.split(':')[1]);
          record[`${target}_group_id`] = groupID; record.status = statuses[groupID - 1];
          data = { [target]: record };
        }
        return route.fulfill({ json: data });
      }
      return route.fulfill({ path: path.join(process.cwd(), 'frontend', pathname === '/' ? 'index.html' : pathname) });
    });
    await page.goto('http://status-sort.test/');
    await page.waitForLoadState('networkidle');
    async function expectOrder(target, expected) {
      await page.waitForFunction(({ target, expected }) => {
        const ids = Array.from(document.querySelectorAll(`#${target}Rows tr[data-${target}-id]`), row => Number(row.dataset[`${target}Id`]));
        return JSON.stringify(ids) === JSON.stringify(expected);
      }, { target, expected });
    }
    async function chooseSort(target, field, direction) {
      const button = page.locator(`#${target}SortMenuButton`);
      const menu = page.locator(`#${target}SortMenu`);
      await button.click();
      if (field === 'manual') {
        await menu.locator(`[data-${target}-sort-mode="manual"]`).click();
        return;
      }
      await menu.locator(`[data-sort-field="${field}"]`).click();
      await button.click();
      await menu.locator(`[data-sort-direction="${direction}"]`).click();
    }
    const toggleTask = id => page.locator(`#taskRows tr[data-task-id="${id}"] [data-task-tree-toggle]`).click();
    const descendants = [201, 203, 204, 202];
    for (const target of ['bug', 'task']) {
      await page.locator(`[data-view="${target === 'task' ? 'tasks' : 'bugs'}"]`).click();
      await page.locator(`[data-${target}-center-filter="all"]`).click();
      await expectOrder(target, [103, 106, 105, 102, 104, 101]);
      await chooseSort(target, 'created-at', 'desc');
      await expectOrder(target, [106, 105, 104, 103, 102, 101]);
      await chooseSort(target, 'manual');
      await expectOrder(target, [103, 106, 105, 102, 104, 101]);
      if (target === 'task') {
        await toggleTask(103);
        await toggleTask(201);
        const ascending = [103, ...descendants, 106, 105, 102, 104, 101];
        await expectOrder(target, ascending);
        await chooseSort(target, 'status', 'asc');
        await expectOrder(target, ascending);
        await chooseSort(target, 'status', 'desc');
        await expectOrder(target, [101, 104, 102, 105, 103, ...descendants, 106]);
        await toggleTask(103);
        await expectOrder(target, [101, 104, 102, 105, 103, 106]);
        await toggleTask(103);
        await expectOrder(target, [101, 104, 102, 105, 103, ...descendants, 106]);
        await chooseSort(target, 'manual');
        await expectOrder(target, ascending);
      }
      const row = page.locator(`#${target}Rows tr[data-${target}-id="103"]`);
      await row.locator(`[data-${target}-inline-field="status"]`).click();
      const dialog = page.getByRole('dialog', { name: '更改状态' });
      await dialog.locator('.transition-tag[data-value="group:5"]').click();
      await dialog.getByRole('button', { name: '更新状态' }).click();
      await expectOrder(target, [106, 105, 102, 104, 101, 103, ...(target === 'task' ? descendants : [])]);
      await page.reload(); await page.waitForLoadState('networkidle');
      await page.locator(`[data-${target}-center-filter="all"]`).click();
      await expectOrder(target, [106, 105, 102, 104, 101, 103, ...(target === 'task' ? descendants : [])]);
    }
    assert.deepEqual(errors, []);
    console.log('PASS: root status sorting in both directions, stable nested task order, expansion, status transitions and reload.');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
