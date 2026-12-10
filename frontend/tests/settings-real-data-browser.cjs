const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    page.setDefaultTimeout(10000);
    const user = { id: 1, username: 'tester', company_role: 'admin', status: 'active' };
    const projects = [1, 2].map(id => ({ id, name: `项目${id}`, owner_id: 1 }));
    const permissions = [{ code: 'task:create', name: '创建任务', module: 'task', description: '不应显示在权限表里的说明' }, {code: 'admin:workflow', name: '流程管理', module: 'admin', read_only: 'true'}];
    const rules = [{code: 'policy:deadline', module: 'task', name: '修改日期', description: '仅创建者、负责人、项目拥有者及企业管理员；<必须校验项目权限>'}];
    const permissionData = id => ({ permissions, rules, policy_states: { 'policy:deadline': {super_admin:'granted',admin:'granted',project_admin:'conditional',member:'conditional',guest:'denied'} }, editable_roles: ['member'], matrix: { version: 1, grants: { member: { 'task:create': id === 2, 'admin:workflow': false }, admin: {'admin:workflow': true}, super_admin: {'admin:workflow': true} } } });
    const matrices = { 1: permissionData(1), 2: permissionData(2) };
    if (process.argv.includes('--legacy-policies')) Object.values(matrices).forEach(data => { delete data.policy_states; });
    const configs = Object.fromEntries([1, 2].map(id => [id, {
      target: 'task', field_key: 'status', version: 1,
      options: [
        { id: 'new', label: `项目${id}待办`, active: true, position: 0, allowed_transitions: ['new'] },
        { id: 'done', label: '结束', active: true, position: 1, allowed_transitions: ['done'] },
        { id: 'in_progress', label: '处理中', active: true, position: 2, allowed_transitions: ['new','fixed'] },
        { id: 'fixed', label: '旧解决状态', active: true, position: 3, allowed_transitions: ['done'] },
        { id: 'reopened', label: '旧激活状态', active: true, position: 4, allowed_transitions: ['new'] },
      ],
    }]));
    const bugConfigs = Object.fromEntries([1, 2].map(id => [id, {
      target: 'bug', field_key: 'status', version: 4,
      options: [
        { id: 'open', label: `项目${id}缺陷待确认`, active: true, position: 0, allowed_transitions: ['open'] },
        { id: 'verified', label: '验证完成', active: true, position: 1, allowed_transitions: ['verified'] },
        { id: 'retired', label: '已停用状态', active: false, position: 2 },
      ],
    }]));
    let permissionFailure = false, workflowFailure = false, delayedPermission = null;
    let delayNextPermission = false;
    let slowReads = 0;
    const writes = [];
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(user => {
      localStorage.setItem('token', 'fixture');
      localStorage.setItem('user', JSON.stringify(user));
      if (!localStorage.getItem('activeProjectId')) localStorage.setItem('activeProjectId', '1');
      localStorage.setItem('activeView', 'settings');
    }, user);
    await page.route('http://settings-data.test/**', async route => {
      const request = route.request();
      const pathname = new URL(request.url()).pathname;
      if (pathname.startsWith('/api/') && request.method() === 'GET' && slowReads) await new Promise(resolve => setTimeout(resolve, slowReads));
      const reply = (data, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) });
      const permissionMatch = pathname.match(/projects\/(\d+)\/permissions$/);
      if (permissionMatch) {
        const id = Number(permissionMatch[1]);
        if (request.method() === 'PATCH') {
          const body = request.postDataJSON();
          assert.equal(body.expected_version, matrices[id].matrix.version);
          assert.deepEqual(Object.keys(body.changes), ['member']);
          assert.deepEqual(Object.keys(body.changes.member), ['task:create']);
          writes.push({ type: 'permission', id });
          Object.assign(matrices[id].matrix.grants, body.changes);
          matrices[id].matrix.version++;
        } else if (delayNextPermission) {
          delayNextPermission = false;
          const snapshot = JSON.parse(JSON.stringify(matrices[id]));
          await new Promise(resolve => { delayedPermission = async () => { await reply(snapshot); resolve(); }; });
          return;
        }
        return permissionFailure ? reply({ error: '权限读取测试失败' }, 503) : reply(matrices[id]);
      }
      const fieldMatch = pathname.match(/projects\/(\d+)\/field-configurations(?:\/(task|bug)\/status)?$/);
      if (fieldMatch) {
        const id = Number(fieldMatch[1]);
        if (request.method() === 'PATCH') {
          const targetConfigs = fieldMatch[2] === 'bug' ? bugConfigs : configs;
          const body = request.postDataJSON();
          assert.equal(body.expected_version, targetConfigs[id].version);
          writes.push({ type: fieldMatch[2] === 'bug' ? 'bug-workflow' : 'workflow', id });
          targetConfigs[id] = { ...targetConfigs[id], options: body.options, version: targetConfigs[id].version + 1 };
          return reply({ field_configuration: targetConfigs[id] });
        }
        return workflowFailure ? reply({ error: '流程读取测试失败' }, 503) : reply({ field_configurations: [configs[id], bugConfigs[id]], can_manage_workflow: id === 1 });
      }
      if (pathname.startsWith('/api/')) return reply({ user, token: 'fixture', projects, users: [user], members: [user], tasks: [], bugs: [], task_lists: [], versions: [], modules: [], activity_logs: [], notifications: [], test_cases: [], test_runs: [] });
      const file = path.resolve(__dirname, '..', pathname === '/' ? 'index.html' : pathname.slice(1));
      if (!fs.existsSync(file)) return route.fulfill({ status: 404, body: '' });
      return route.fulfill({ path: file });
    });
    await page.goto('http://settings-data.test/');
    const open = tab => page.locator(`.settings-structure-item[data-tab="${tab}-manage"]`).click();
    const switchProject = async id => {
      await page.locator('#globalProjectSwitcher').click();
      await page.locator(`[data-switch-project="${id}"]`).click();
    };
    const member = page.locator('[data-permission-role="member"][data-permission-code="task:create"]');
    const transition = page.locator('[data-workflow-from="new"][data-workflow-to="done"]');
    await open('permission');
    await member.waitFor();
    assert.equal(await page.locator('.permission-description').count(), 0);
    const policy = page.locator('[data-permission-policy="policy:deadline"]');
    assert.equal(await policy.locator('td').count(), 6);
    assert.equal(await policy.locator('input:disabled').count(), 5);
    assert.equal(await policy.locator('[data-permission-policy-role="super_admin"]').isChecked(), true);
    assert.equal(await policy.locator('[data-permission-policy-role="guest"]').isChecked(), false);
    assert.equal(await policy.locator('[data-permission-policy-role="member"]').isChecked(), true);
    assert.equal(await page.locator('#permissionRows input').evaluateAll(inputs => inputs.some(input => input.indeterminate)), false);
    assert.doesNotMatch(await page.locator('#permissionRows').innerText(), /必须校验项目权限|不应显示在权限表里的说明/);
    assert.equal(await page.locator('#permissionRows input').count(), (permissions.length + rules.length) * 5);
    await page.screenshot({path: '.cache/permissions-clean.png'});
    assert.equal(await member.isChecked(), false);
    // Missing server grants must not be guessed from the role.
    assert.equal(await page.locator('[data-permission-role="admin"][data-permission-code="task:create"]').isChecked(), false);
    assert.equal(await page.locator('[data-permission-role="admin"][data-permission-code="admin:workflow"]').isChecked(), true);
    assert.equal(await page.locator('[data-permission-role="member"][data-permission-code="admin:workflow"]').isDisabled(), true);
    await member.check();
    await page.locator('[data-permission-save]').click();
    await page.waitForFunction(() => !document.querySelector('#permissionRows').inert);
    await page.reload();
    await open('permission');
    await member.waitFor();
    assert.equal(await member.isChecked(), true);
    permissionFailure = true;
    await open('permission');
    await page.locator('[data-permission-retry]').waitFor();
    assert.equal(await member.count(), 0);
    permissionFailure = false;
    await page.locator('[data-permission-retry]').click();
    await member.waitFor();
    // Late responses from the previous visit to the same project must not win.
    delayNextPermission = true;
    await open('permission');
    assert.equal(await member.count(), 1, 'keep displayed settings during revalidation');
    for (let i = 0; !delayedPermission && i < 250; i++) await new Promise(resolve => setTimeout(resolve, 20));
    assert.ok(delayedPermission, 'refresh request starts without clearing the displayed rows');
    await switchProject(2);
    await member.waitFor();
    matrices[1].matrix.grants.member['task:create'] = false;
    await switchProject(1);
    await page.waitForFunction(() => { const input = document.querySelector('[data-permission-role="member"][data-permission-code="task:create"]'); return input && !input.disabled && !input.checked; });
    assert.equal(await member.isChecked(), false);
    await delayedPermission();
    await page.waitForTimeout(150);
    assert.equal(await member.isChecked(), false);
    if (process.argv.includes('--permissions-only')) {
      assert.deepEqual(errors, []);
      console.log('PASS: permission checkbox states, disabled rules, save/reload and project isolation');
      return;
    }
    await open('workflow');
    await page.waitForFunction(() => { const input = document.querySelector('[data-workflow-from="new"][data-workflow-to="done"]'); return input && !input.disabled; });
    assert.equal(await transition.isChecked(), false);
    assert.equal(await transition.isEnabled(), true);
    assert.equal((await page.locator('#workflowMatrix thead').innerText()).trim(), '当前状态 / 目标状态\t项目1待办\t结束\t进行中');
    await transition.check();
    await page.locator('[data-workflow-save]').click();
    await page.waitForFunction(() => !document.querySelector('#workflowMatrix').inert);
    assert.equal(await transition.isChecked(), true);
    assert.equal(configs[1].version, 2);
    assert.deepEqual(configs[1].options.find(o=>o.id==='fixed').allowed_transitions,['done']);
    assert.ok(configs[1].options.find(o=>o.id==='in_progress').allowed_transitions.includes('fixed'));
    await open('bug-workflow');
    const bugTransition = page.locator('[data-workflow-from="open"][data-workflow-to="verified"]');
    await bugTransition.waitFor();
    await page.waitForFunction(() => !document.querySelector('[data-workflow-from="open"][data-workflow-to="verified"]').disabled);
    assert.equal(await page.locator('#workflowTitle').textContent(), '缺陷流转');
    assert.equal(await page.getByRole('columnheader', {name: '已停用状态', exact: true}).count(), 0);
    assert.equal(await transition.count(), 0, 'bug workflow must not render task statuses');
    assert.equal(await bugTransition.isChecked(), false);
    await bugTransition.check();
    await page.locator('[data-workflow-save]').click();
    await page.waitForFunction(() => !document.querySelector('#workflowMatrix').inert);
    assert.equal(bugConfigs[1].version, 5);
    assert.equal(configs[1].version, 2, 'bug saves must not change task rules');
    await page.reload();
    await bugTransition.waitFor();
    await page.waitForFunction(() => !document.querySelector('[data-workflow-from="open"][data-workflow-to="verified"]').disabled);
    assert.equal(await bugTransition.isChecked(), true, 'bug workflow restores from server on reload');
    await page.screenshot({path: '.cache/bug-workflow-settings.png'});
    await bugTransition.uncheck();
    await page.locator('[data-workflow-cancel]').click();
    await page.waitForFunction(() => document.querySelector('[data-workflow-from="open"][data-workflow-to="verified"]')?.checked);
    await switchProject(2);
    await page.getByRole('columnheader', {name: '项目2缺陷待确认', exact: true}).waitFor();
    assert.equal(await bugTransition.isChecked(), false);
    assert.equal(await bugTransition.isDisabled(), true);
    await switchProject(1);
    await page.getByRole('columnheader', {name: '项目1缺陷待确认', exact: true}).waitFor();
    configs[1].options[0].allowed_transitions = ['new'];
    configs[1].version++;
    await open('permission');
    await open('workflow');
    await page.waitForFunction(() => !document.querySelector('[data-workflow-from="new"][data-workflow-to="done"]')?.checked);
    assert.equal(await transition.isChecked(), false, 'reopening must fetch the updated server configuration');
    workflowFailure = true;
    await open('workflow');
    await page.locator('#workflowMatrix button').waitFor();
    assert.equal(await transition.count(), 0);
    workflowFailure = false;
    await page.locator('#workflowMatrix button').click();
    await transition.waitFor();
    await switchProject(2);
    await page.getByRole('columnheader', { name: '项目2待办', exact: true }).waitFor();
    assert.equal(await transition.isChecked(), false);
    assert.equal(await transition.isDisabled(), true);
    assert.equal(await page.locator('[data-workflow-save]').isVisible(), false);
    // Reload with deliberately slow APIs: cached server data is visible first,
    // while cached authorization must not enable edits before revalidation.
    slowReads = 1800;
    const reloadStarted = Date.now();
    await page.reload({waitUntil:'commit'});
    await open('permission');
    await member.waitFor();
    assert.equal(await member.isDisabled(), true);
    assert.equal(await page.locator('#permissionRows').textContent().then(text => text.includes('正在加载')), false);
    await open('workflow');
    await transition.waitFor();
    assert.equal(await transition.isDisabled(), true);
    assert.ok(Date.now() - reloadStarted < 1500, 'settings pages display before the 1.8s API responses');
    console.log(`Slow-API refresh and settings navigation: ${Date.now() - reloadStarted}ms`);
    assert.deepEqual(writes, [{ type: 'permission', id: 1 }, { type: 'workflow', id: 1 }, { type: 'bug-workflow', id: 1 }]);
    assert.deepEqual(errors, []);
    console.log('PASS: real response values, versioned saves, reload, project isolation, stale responses, and load retries');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
