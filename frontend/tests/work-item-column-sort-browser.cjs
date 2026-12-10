const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');

// All requests are fulfilled in memory; no application server is started.
(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  try {
    for (const width of [1500, 2560]) {
      const page = await browser.newPage({ viewport: { width, height: 950 } });
      const user = { id: 7, username: 'tester', company_role: 'admin', status: 'active' };
      const errors = [];
      const tasks = [10, 2, 1].map((n, i) => ({
        id: 101 + i, title: `标题${n}`, project_id: 1, parent_task_id: 0,
        status: 'new', priority: ['P0', 'P2', 'P4'][i], created_by: 7, assignee_id: 7,
        task_list_id: 2, task_group_id: i === 0 ? 11 : 12,
      }));
      const bugs = tasks.map(task => ({ ...task, bug_code: task.id, severity: 'major', type: 'functional',
        bug_list_id: 2, bug_group_id: task.task_group_id }));
      const lists = [{ id: 1, project_id: 1, name: '父清单', parent_id: 0 },
        { id: 2, project_id: 1, name: '子清单', parent_id: 1 }];
      const groups = [{ id: 11, project_id: 1, task_list_id: 2, bug_list_id: 2, name: '待开始', sort_order: 0 },
        { id: 12, project_id: 1, task_list_id: 2, bug_list_id: 2, name: '进行中', sort_order: 1 }];
      page.on('pageerror', error => errors.push(error.message));
      await page.addInitScript(({ user }) => {
        localStorage.setItem('token', 'fixture');
        localStorage.setItem('user', JSON.stringify(user));
        localStorage.setItem('activeProjectId', '1');
        localStorage.setItem('activeView', 'tasks');
      }, { user });
      await page.route('https://**', route => route.abort());
      await page.route('http://workflow.test/**', async route => {
        const pathname = new URL(route.request().url()).pathname;
        if (pathname.startsWith('/api/')) {
          return route.fulfill({ json: {
            user, token: 'fixture', projects: [{ id: 1, name: '项目', owner_id: 7 }],
            users: [user], members: [{ user_id: 7 }], tasks, bugs,
            task_lists: lists, task_groups: groups, bug_lists: lists, bug_groups: groups,
            task_custom_fields: [], field_configurations: [],
            versions: [], modules: [], notifications: [], activity_logs: [], test_cases: [], test_runs: [],
          } });
        }
        const file = path.join(process.cwd(), 'frontend', pathname === '/' ? 'index.html' : pathname);
        return route.fulfill({ body: fs.readFileSync(file), contentType: {
          '.html': 'text/html', '.js': 'application/javascript', '.mjs': 'application/javascript', '.css': 'text/css',
        }[path.extname(file)] || 'text/plain' });
      });
      await page.goto('http://workflow.test/');
      await page.waitForLoadState('networkidle');
      assert.deepEqual(errors, [], 'application must initialize without errors');
      for (const target of ['task', 'bug']) {
        await page.locator(`.rail-item[data-view="${target}s"]`).click();
        await page.locator(`button[data-${target}-list-id="2"]`).click();
        const headings = page.locator(`#${target}Rows tr[data-${target}-group-heading]`);
        assert.equal(await headings.count(), 2, 'fixture must start in a grouped child list');
        const originalHeadings = await headings.allTextContents();
        const order = () => page.locator(`#${target}Rows tr[data-${target}-id]`).evaluateAll(
          (rows, target) => rows.map(row => Number(row.dataset[`${target}Id`])), target);
        const original = await order();
        const header = page.locator(`#${target}Table thead th`).nth(1);
        await header.hover();
        assert.equal(await page.locator(`#${target}Table [data-column-sort-key]`).count(), 0);
        await header.click();
        assert.deepEqual(await order(), original);
        const chooseSort = async mode => {
          const [field, direction] = mode.split(':');
          await page.locator(`#${target}SortMenuButton`).click();
          const menu = page.locator(`#${target}SortMenu`);
          const box = await menu.boundingBox();
          assert(box.width <= 200 && box.x >= 0 && box.x + box.width <= width, 'compact sort menu fits viewport');
          assert.equal(await menu.locator('[data-sort-direction]').count(), 2, 'only one direction switch');
          await menu.locator(`[data-sort-field="${field}"]`).click();
          await page.locator(`#${target}SortMenuButton`).click();
          await menu.locator(`[data-sort-direction="${direction}"]`).click();
        };
        await chooseSort('created-at:desc');
        assert.deepEqual(await headings.allTextContents(), originalHeadings);
        for (const [mode, expected] of [
          ['priority:desc', [101, 103, 102]],
          ['priority:asc', [101, 102, 103]],
          [`${target === 'task' ? 'title' : 'name'}:asc`, [101, 103, 102]],
          [`${target === 'task' ? 'title' : 'name'}:desc`, [101, 102, 103]],
        ]) {
          await chooseSort(mode);
          assert.deepEqual(await order(), expected, `${target} ${mode} must reorder within groups`);
          assert.deepEqual(await headings.allTextContents(), originalHeadings);
        }
        await page.locator(`#${target}SortMenuButton`).click();
        assert.equal(await page.locator(`#${target}SortMenu [data-sort-field="priority"]`).innerText(), '优先级');
        await page.keyboard.press('Escape');
        assert.equal(await page.locator(`#${target}SortMenu`).isVisible(), false);
        assert.equal(await page.locator(`#${target}SortMenuButton`).evaluate(button => button === document.activeElement), true);
        await page.locator(`#${target}SortMenuButton`).click();
        await page.locator(`#${target}SortMenu [data-${target}-sort-mode="manual"]`).click();
        assert.deepEqual(await order(), original);
        const toggle = page.locator(`#${target}Rows [data-${target}-group-toggle="12"]`);
        await toggle.click();
        assert.deepEqual(await order(), [101]);
        await toggle.click();
        assert.deepEqual(await order(), original);
        const handle = page.locator(`#${target}Table .global-column-resize-handle`).first();
        const box = await handle.boundingBox();
        assert(box, 'column resize handle must remain available');
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.mouse.down();
        await page.mouse.move(box.x + 35, box.y + box.height / 2, { steps: 3 });
        await page.mouse.up();
        console.log(`${width}px ${target}: semantic toolbar sorting, reset, keyboard, groups and resize passed; no header sorting`);
      }
      assert.deepEqual(errors, []);
      await page.close();
    }
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
