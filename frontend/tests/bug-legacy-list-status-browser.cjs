// Route-backed regression: a migrated defect must ignore the old project enum,
// including on aggregate pages, in both detail status badges, and after reload.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {chromium} = require('playwright');

(async () => {
  const browser = await chromium.launch({channel: 'chrome', headless: true});
  try {
    const page = await browser.newPage({viewport: {width: 1600, height: 1000}});
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const user = {id: 1, username: 'admin', display_name: '测试成员', company_role: 'admin', status: 'active'};
    const grants = {'bug:create': true, 'bug:update': true, 'field:update': true, 'field:manage': true};
    const names = ['待开始', '进行中', '已解决', '延期中', '已关闭'];
    const statuses = ['new', 'in_progress', 'fixed', 'deferred', 'closed'];
    const lists = [{id: 2, project_id: 1, name: '2026年', parent_id: 0}, {id: 3, project_id: 1, name: '1.7.2.0版本', parent_id: 2}];
    const groups = names.map((name, index) => ({id: index + 1, project_id: 1, bug_list_id: 3, name, sort_order: index + 1}));
    const bug = {id: 228, project_id: 1, title: '迁入清单的历史缺陷', bug_list_id: 3, bug_group_id: 2, status: 'in_progress', created_by: 1, assignee_id: 1, priority: 'P1', severity: 'major', attachments: []};
    const oldOptions = ['新建', '进行中', '已修复', '已关闭', '重新激活', '已驳回', '已延期'].map((label, index) => ({id: ['new', 'in_progress', 'fixed', 'closed', 'reopened', 'rejected', 'deferred'][index], label, active: true, built_in: true, color: 'blue', position: index}));
    await page.addInitScript(user => {
      localStorage.setItem('token', 'fixture');
      localStorage.setItem('user', JSON.stringify(user));
      localStorage.setItem('activeProjectId', '1');
      localStorage.setItem('activeView', 'bugs');
    }, user);
    await page.route(/^https:\/\//, route => route.abort());
    await page.route('http://legacy-status.test/**', async route => {
      const request = route.request(), pathname = new URL(request.url()).pathname;
      if (pathname.startsWith('/api/')) {
        let data = {user, users: [user], token: 'fixture', projects: [{id: 1, name: '测试项目', owner_id: 1, permission_actor_id: 1, effective_permissions: grants}], members: [{user_id: 1}], effective_permissions: grants, matrix: {version: 1, grants: {}}, permissions: [], bugs: [bug], bug_lists: lists, bug_groups: groups, tasks: [], task_lists: [], task_groups: [], versions: [], modules: [], notifications: [], activity_logs: [], comments: [], attachments: [], test_cases: [], task_custom_fields: [], field_configurations: [{target: 'bug', field_key: 'status', options: oldOptions}]};
        if (pathname === '/api/v1/bugs/228/status' && request.method() === 'PATCH') {
          const value = request.postDataJSON().status;
          assert.match(value, /^group:/, 'must use group transition, never the retired enum');
          const group = groups.find(group => value === `group:${group.id}`);
          assert(group);
          bug.bug_group_id = group.id;
          bug.status = statuses[group.id - 1];
          data = {bug};
        } else if (pathname === '/api/v1/bugs/228') data = {bug, comments: [], attachments: []};
        return route.fulfill({contentType: 'application/json', body: JSON.stringify(data)});
      }
      const file = path.join(process.cwd(), 'frontend', pathname === '/' ? 'index.html' : pathname);
      return route.fulfill({body: fs.readFileSync(file), contentType: ({'.html': 'text/html', '.js': 'application/javascript', '.mjs': 'application/javascript', '.css': 'text/css', '.svg': 'image/svg+xml'})[path.extname(file)] || 'application/octet-stream'});
    });
    await page.goto('http://legacy-status.test/');
    await page.waitForLoadState('networkidle');
    assert.deepEqual(errors, []);
    await page.locator('[data-bug-center-filter="all"]').click();
    const row = page.locator('#bugRows tr[data-bug-id="228"]');
    const status = row.locator('[data-bug-inline-field="status"]');
    await status.getByText('进行中', {exact: true}).waitFor();
    await status.click();
    const panel = page.getByRole('dialog', {name:'更改状态'});
    const options = panel.locator('.transition-states label');
    const labels = async () => (await options.allTextContents()).map(text => text.replace('（当前）',''));
    assert.deepEqual(await labels(), names);
    assert((await options.evaluateAll(labels => labels.map(label => label.style.getPropertyValue('--transition-color')))).every(Boolean));
    await panel.locator('input[value="group:3"]').locator('..').click();
    await panel.getByRole('button', {name:'确定'}).click();
    await status.getByText('已解决', {exact: true}).waitFor();
    await row.locator('[data-bug-detail-trigger]').press('Enter');
    await page.locator('#bugDetailDrawer [data-bug-detail-readonly="status"]').getByText('已解决', {exact: true}).waitFor();
    const detailStatus = page.locator('#bugDetailDrawer [data-bug-detail-edit="status"]');
    await detailStatus.click();
    assert.deepEqual(await labels(), names);
    await panel.locator('input[value="group:2"]').locator('..').click();
    await panel.getByRole('button', {name:'确定'}).click();
    await detailStatus.getByText('进行中', {exact: true}).waitFor();
    await page.locator('[data-bug-detail-close]').click();
    await page.locator('[data-bug-list-id="3"]').click();
    assert.equal(await row.evaluate(row => {
      for (let previous = row.previousElementSibling; previous; previous = previous.previousElementSibling) {
        if (previous.hasAttribute('data-bug-group-heading')) return previous.dataset.bugGroupHeading;
      }
    }), '2');
    await page.reload();
    await page.waitForLoadState('networkidle');
    await page.locator('[data-bug-center-filter="all"]').click();
    await status.getByText('进行中', {exact: true}).waitFor();
    await status.click();
    assert.deepEqual(await labels(), names);
    assert.deepEqual(errors, []);
    console.log('PASS migrated legacy defect: aggregate menu, colors, group transition, both detail badges, child list placement and reload.');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
