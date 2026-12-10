const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

(async () => {
  const root = path.resolve(__dirname, '..');
  let browser;
  try {
    browser = await chromium.launch({ channel: 'msedge', headless: true });
    const page = await browser.newPage({ viewport: { width: 1800, height: 1000 } });
    await page.route('http://comment-tools.test/**', async route => {
      const pathname = new URL(route.request().url()).pathname;
      const file = path.join(root, pathname === '/' ? 'index.html' : pathname);
      if (!fs.existsSync(file)) return route.fulfill({ status: 404, body: '' });
      const contentType = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' }[path.extname(file)];
      await route.fulfill({ path: file, contentType });
    });
    const user = { id: 1, username: 'alice', display_name: '测试用户', company_role: 'admin', status: 'active' };
    const tasks = [
      { id: 101, title: '父任务', parent_task_id: 0, project_id: 1, status: 'new', priority: 'P2', created_by: 1, assignee_id: 1, task_list_id: 7 },
      { id: 102, title: '上方子任务', parent_task_id: 101, project_id: 1, status: 'new', priority: 'P2', created_by: 1, assignee_id: 1, task_list_id: 7 },
      { id: 103, title: '下方子任务', parent_task_id: 101, project_id: 1, status: 'new', priority: 'P2', created_by: 1, assignee_id: 1, task_list_id: 0 },
    ];
    const patches = [];
    const colleague = { id: 2, username: 'bob', display_name: '项目成员', status: 'active' };
    const users = [user, colleague];
    const members = users.map(({ id }) => ({ project_id: 1, user_id: id }));
    let collaborators = [user];
    const bugs = [{ id: 201, project_id: 1, title: '用于核对每列表头的缺陷', status: 'new', priority: 'P2', severity: 'major', type: 'bug', is_reproducible: true, platforms: ['PC'], assignee_id: 1, created_by: 1, start_date: '2026-10-13', due_date: '2026-10-20', attachments: [] }];
    await page.addInitScript(user => {
      localStorage.setItem('token', 'fixture'); localStorage.setItem('user', JSON.stringify(user));
      localStorage.setItem('activeProjectId', '1'); localStorage.setItem('activeView', 'tasks');
    }, user);
    await page.route('**/api/**', async route => {
      const pathname = new URL(route.request().url()).pathname;
      let data = { user, token: 'fixture', projects: [{ id: 1, name: '测试项目', owner_id: 1 }], users, members, tasks, bugs, task_lists: [{ id: 7, name: 'QA', project_id: 1 }], versions: [], modules: [], permissions: [], comments: [], attachments: [] };
      if (pathname.endsWith('/task-lists/7/collaborators')) {
        if (route.request().method() === 'POST') {
          assert.deepEqual(route.request().postDataJSON(), { user_ids: [2] });
          collaborators = [user, colleague];
        }
        data = { candidates: [user, colleague], collaborators, can_edit: true };
      }
      const match = pathname.match(/\/tasks\/(\d+)(\/fields)?$/);
      if (pathname === '/api/v1/bugs/201') data = { bug: bugs[0], comments: [], attachments: [] };
      if (match) {
        const task = tasks.find(task => task.id === Number(match[1]));
        if (match[2] && route.request().method() === 'PATCH') {
          patches.push({ id: task.id, ...route.request().postDataJSON() });
          Object.assign(task, route.request().postDataJSON());
        }
        data = { task, subtasks: tasks.filter(item => item.parent_task_id === task.id), comments: [], attachments: [] };
      }
      await route.fulfill({ contentType: 'application/json', body: JSON.stringify(data) });
    });
    await page.route(/^https:\/\//, route => route.abort());
    await page.goto('http://comment-tools.test/');
    await page.waitForTimeout(700);


    async function checkTools(prefix, drawer) {
      const tool = name => page.locator(`[data-${prefix}-detail-comment-tool="${name}"]`);
      const panel = page.locator(`[data-${prefix}-detail-comment-tool-panel]`);
      const input = page.locator(`${drawer} textarea[name="content"]`);
      const tools = page.locator(`[data-${prefix}-detail-comment-tools]`);
      async function checkColors(selected = '') {
        const mismatches = await tools.evaluate((bar, selected) => {
          const sample = document.createElement('span');
          bar.append(sample);
          const mismatches = [];
          for (const button of bar.querySelectorAll('button')) {
            const action = button.dataset.taskDetailCommentTool || button.dataset.bugDetailCommentTool;
            sample.style.color = action === selected ? 'var(--theme-ink, var(--ui-brand))' : 'var(--mac-ink-secondary)';
            const expected = getComputedStyle(sample).color;
            const icon = button.querySelector('svg') || button;
            const actual = getComputedStyle(icon).color;
            if (actual !== expected || button.getAttribute('aria-pressed') !== String(action === selected)) {
              mismatches.push({action, actual, expected, selected});
            }
          }
          sample.remove();
          return mismatches;
        }, selected);
        assert.deepEqual(mismatches, []);
      }
      await page.evaluate(() => document.body.dataset.accountTheme = 'apple');
      await checkColors();
      await tool('image').hover();
      await checkColors();
      await input.fill('保留评论草稿');
      await tool('text').click();
      assert.equal(await tool('text').getAttribute('aria-pressed'),'true');
      await checkColors('text');
      await tool('emoji').click();
      assert.equal(await tool('emoji').getAttribute('aria-pressed'),'true');
      assert.equal(await tool('text').getAttribute('aria-pressed'),'false');
      await checkColors('emoji');
      await page.evaluate(() => document.body.dataset.accountTheme = 'grape');
      await checkColors('emoji');
      await panel.getByRole('button').first().waitFor();
      await tool('mention').click();
      assert.equal(await tool('mention').getAttribute('aria-pressed'),'true');
      assert.equal(await tool('emoji').getAttribute('aria-pressed'),'false');
      await checkColors('mention');
      await tool('text').click();
      assert.equal(await panel.count(),0);
      assert.equal(await tool('text').getAttribute('aria-pressed'),'true');
      await page.locator(`[data-${prefix}-detail-comment-format-toolbar]`).waitFor();
      assert.equal(await input.inputValue(),'保留评论草稿');
      await tool('text').click();
      assert.equal(await tool('text').getAttribute('aria-pressed'),'false');
      assert.equal(await page.locator(`[data-${prefix}-detail-comment-format-toolbar]`).count(),0);
      for (const [action, attribute] of [['image','image'], ['attachment','file']]) {
        const [chooser] = await Promise.all([page.waitForEvent('filechooser'), tool(action).click()]);
        await checkColors(action);
        if (action === 'image') {
          await page.locator(`[data-${prefix}-detail-comment-${attribute}-input]`).dispatchEvent('cancel', {bubbles:true});
        } else {
          await chooser.setFiles({name:'note.txt',mimeType:'text/plain',buffer:Buffer.from('test')});
          await page.locator(`[data-${prefix}-detail-comment-attachment-remove]`).click();
        }
        await checkColors();
      }

      await input.fill('**请查看**后续说明');
      await input.evaluate(el => el.setSelectionRange(7, 7));
      await tool('mention').click();
      await panel.getByRole('button', { name: colleague.display_name, exact: true }).click();
      const expected = '**请查看** @bob 后续说明';
      assert.equal(await input.inputValue(), expected);
      const url = prefix === 'task' ? '/api/v1/tasks/101/comments' : '/api/v1/bugs/201/comments';
      const posted = page.waitForRequest(request => new URL(request.url()).pathname === url && request.method() === 'POST');
      await page.locator(drawer).getByRole('button', { name: '发送评论' }).click();
      assert.equal((await posted).postDataJSON().content, expected);
    }
    await page.locator('.rail-item[data-view="bugs"]').click();
    await page.locator('[data-bug-detail-trigger][data-bug-id="201"]').click();
    await checkTools('bug','#bugDetailDrawer');
    await page.locator('[data-bug-detail-close]').click();
    await page.locator('.rail-item[data-view="tasks"]').click();
    await page.locator('[data-task-detail-trigger][data-task-id="101"]').first().click();
    await checkTools('task','#taskDetailDrawer');
    console.log('PASS task and bug comment tools, drafts and selected member mentions submitted by username');
  } finally {await browser?.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
