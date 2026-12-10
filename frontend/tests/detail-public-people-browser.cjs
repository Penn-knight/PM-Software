const path = require('node:path'), assert = require('node:assert/strict');
const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1800, height: 1200 } });
    const user = { id: 3, username: 'bob', display_name: '普通成员', company_role: 'member', status: 'active' };
    const avatar = await page.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 4;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#2563eb';
      ctx.fillRect(0,0,4,4);
      return canvas.toDataURL('image/png');
    });
    const author = { id: 1, username: 'alice', display_name: '真实作者', avatar_url: avatar };
    const task = { id: 10019, title: '普通账号任务详情', project_id: 1, status: 'new', priority: 'P2', created_by: 1, assignee_id: 3 };
    const bug = { id: 2, bug_code: '100001', title: '普通账号缺陷详情', project_id: 1, status: 'new', priority: 'P2', severity: 'major', created_by: 1, assignee_id: 3 };
    const comments = [{ id: 1, author_id: 1, content: '真实评论', created_at: '2026-10-23T09:00:00Z' }];
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(user => Object.assign(localStorage, {token:'fixture', user:JSON.stringify(user), activeProjectId:'1'}), user);
    await page.route('**/*', async route => {
      const url = new URL(route.request().url()), pathname = url.pathname;
      if (url.origin !== 'http://people.test') return route.abort();
      if (pathname.startsWith('/api/')) {
        if (pathname === '/api/v1/users') return route.fulfill({ status: 403, json: { error: 'admin role required' } });
        let result = { token: 'fixture', user, projects: [{ id: 1, name: '测试项目', owner_id: 1 }], tasks: [task], bugs: [bug], members: [{ user_id: 1 }, { user_id: 3 }], modules: [], versions: [], task_lists: [], notifications: [], activity_logs: [], test_cases: [], field_configurations: [] };
        if (pathname === '/api/v1/tasks/10019') result = { task, comments, attachments: [], subtasks: [], users: [author, user] };
        if (pathname === '/api/v1/bugs/2') result = { bug, comments, attachments: [], users: [author, user] };
        if (pathname === '/api/v1/work-item-followers') result = { follower_ids: [1], automatic_ids: [1], candidate_ids: [1, 3], can_edit: false, users: [author, user] };
        return route.fulfill({ json: result });
      }
      const file = path.join(process.cwd(), 'frontend', pathname === '/' ? 'index.html' : pathname);
      return route.fulfill({ path:file });
    });
    await page.goto('http://people.test/');
    await page.waitForLoadState('networkidle');
    for (const kind of ['task', 'bug']) {
      await page.locator('.rail-item[data-view="' + kind + 's"]').click();
      await page.locator('[data-' + kind + '-center-filter="all"]').click();
      const id = kind === 'task' ? task.id : bug.id;
      await page.locator('#' + kind + 'Rows [data-' + kind + '-detail-trigger][data-' + kind + '-id="' + id + '"]').press('Enter');
      const drawer = page.locator(kind === 'task' ? '#taskDetailDrawer' : '#bugDetailDrawer');
      const follower = drawer.locator('.detail-followers-avatar-stack img');
      await follower.waitFor();
      assert.equal(await drawer.locator('.bug-comment-heading strong').first().innerText(), '真实作者');
      for (const image of [follower, drawer.locator('.bug-comment-card .bug-comment-avatar img')]) {
        await image.waitFor();
        assert.equal(await image.getAttribute('src'), avatar);
        assert.equal(await image.evaluate(async img => {await img.decode(); return img.naturalWidth;}), 4);
      }
      assert.equal(await follower.getAttribute('title'), '真实作者');
      assert.equal(await drawer.locator('.detail-followers-add').count(), 0, 'readonly viewer must not gain edit permissions');
      await page.screenshot({ path: `.cache/${kind}-public-people.png` });
      await drawer.locator('[data-' + kind + '-detail-close]').first().click();
    }
    assert.deepEqual(errors, []);
    console.log('PASS: ordinary account sees real comment author/photo and followers in task and bug details while admin directory stays forbidden.');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
