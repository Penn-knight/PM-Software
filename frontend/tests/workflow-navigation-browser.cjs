const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const baseline = process.env.PM_WORKFLOW_BASELINE;
const frontend = path.resolve(__dirname, '..');

function holdResponse() {
  let release;
  const promise = new Promise(resolve => { release = resolve; });
  return {promise, release};
}

(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const user = { id: 1, username: 'tester', company_role: 'admin', status: 'active' };
    const token = Buffer.from(JSON.stringify({session_id: 'workflow-session', user_id: user.id})).toString('base64url') + '.test';
    const projects = [1, 2].map(id => ({ id, name: `项目${id}`, owner_id: 1 }));
    const reads = [];
    const errors = [];
    const taskWorkflow = { version: 1, blocked: [{from: 101003, to: 101004}] };
    let canManage = true;
    let waitForTaskRead;
    let waitForAllReads;
    let rejectedProject = 0;
    let legacyProject = 0;
    let legacyHealth = false;
    let statusPrefix = '状态';
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(({user, token}) => {
      localStorage.setItem('token', token);
      localStorage.setItem('user', JSON.stringify(user));
      if (!localStorage.getItem('activeProjectId')) localStorage.setItem('activeProjectId', '1');
      if (!localStorage.getItem('activeView')) localStorage.setItem('activeView', 'projects');
      const now = Date.now;
      window.workflowClockOffset = Number(sessionStorage.getItem('testWorkflowClockOffset') || 0);
      Date.now = () => now() + window.workflowClockOffset;
    }, {user, token});
    await page.route('http://workflow.test/**', async route => {
      const url = new URL(route.request().url());
      const pathname = url.pathname;
      if (!pathname.startsWith('/api/')) {
        const name = pathname === '/' ? 'index.html' : pathname.slice(1);
        const oldFile = baseline && path.join(baseline, name);
        const file = oldFile && fs.existsSync(oldFile) ? oldFile : path.join(frontend, name);
        return fs.existsSync(file) ? route.fulfill({ path: file }) : route.fulfill({ status: 404 });
      }
      if (waitForAllReads) await waitForAllReads;
      if (pathname === '/api/v1/health') {
        return route.fulfill({json: {status: 'ok', capabilities: legacyHealth ? {} : {group_workflow_matrix: true}}});
      }
      const match = pathname.match(/^\/api\/v1\/projects\/(\d+)\/(task-lists|task-groups|bug-lists|bug-groups|group-workflow\/(task|bug))$/);
      if (match) {
        const projectID = Number(match[1]);
        const resource = match[2];
        const target = match[3] || resource.split('-')[0];
        const listID = projectID * 1000 + (target === 'task' ? 10 : 20);
        const workflow = target === 'task' ? taskWorkflow : { version: 1, blocked: [] };
        if (route.request().method() === 'PATCH') {
          const body = route.request().postDataJSON();
          assert.equal(body.expected_version, workflow.version);
          workflow.version++;
          workflow.blocked = body.blocked;
          return route.fulfill({ json: { workflow } });
        }
        reads.push(pathname + url.search);
        const lists = [{ id: listID, project_id: projectID, name: `${target}项目${projectID}` }];
        const groups = Array.from({ length: 20 }, (_, index) => ({
          id: listID * 100 + index, project_id: projectID, [`${target}_list_id`]: listID, name: `${statusPrefix}${index}`,
        }));
        if (resource.endsWith('-lists')) {
          return route.fulfill({ json: { [`${target}_lists`]: lists } });
        }
        if (resource.endsWith('-groups')) {
          return route.fulfill({ json: { [`${target}_groups`]: groups } });
        }
        if (target === 'task' && waitForTaskRead) await waitForTaskRead;
        if (projectID === rejectedProject) return route.fulfill({ status: 403, json: {error: '无权读取流程'} });
        const data = {workflow, can_manage: canManage};
        if (url.searchParams.get('include') === 'matrix' && projectID !== legacyProject) {
          data[`${target}_lists`] = lists;
          data[`${target}_groups`] = groups;
        }
        return route.fulfill({ json: data });
      }
      return route.fulfill({ json: { user, users: [user], token, projects, members: [{ user_id: 1 }], modules: [], versions: [], tasks: [], bugs: [], test_cases: [], test_runs: [], activity_logs: [], notifications: [], permissions: [] } });
    });
    await page.goto('http://workflow.test/');
    await page.waitForLoadState('networkidle');
    const open = tab => page.locator(`button[data-tab="${tab}"]`).click();
    const expireWorkflow = () => page.evaluate(() => {
      window.workflowClockOffset += 16000;
      sessionStorage.setItem('testWorkflowClockOffset', String(window.workflowClockOffset));
    });
    const matrix = page.locator('#workflowMatrix');
    const transition = page.locator('[data-workflow-from="101000"][data-workflow-to="101001"]');
    const isTaskRead = request => new URL(request.url()).pathname.endsWith('/group-workflow/task');
    const cold = holdResponse();
    waitForTaskRead = cold.promise;
    const coldReadsStart = reads.length;
    const coldRead = page.waitForRequest(isTaskRead);
    const beforeReply = await page.evaluate(async () => {
      document.querySelector('.rail-item[data-view="settings"]').click();
      document.querySelector('button[data-tab="workflow-manage"]').click();
      await new Promise(requestAnimationFrame);
      const root = document.querySelector('#workflowMatrix');
      return {text: root.innerText, rows: root.querySelectorAll('tr').length,
        enabledInputs: root.querySelectorAll('input:enabled').length,
        assertedValues: root.querySelectorAll('input:checked').length,
        visible: !!root.querySelector('table')?.getClientRects().length};
    });
    await coldRead;
    console.log(JSON.stringify({chrome: browser.version(), firstFrame: {...beforeReply, text: beforeReply.text.slice(0, 60)}, coldReads: reads.slice(coldReadsStart)}));
    if (baseline) {
      cold.release();
      assert.match(beforeReply.text, /正在加载流程/);
      assert.equal(beforeReply.rows, 0);
      assert.equal(reads.slice(coldReadsStart).length, 3);
      return;
    }
    assert.ok(beforeReply.visible && beforeReply.rows >= 2, 'the first frame must contain the workflow matrix structure');
    assert.doesNotMatch(beforeReply.text, /正在加载流程|暂无清单状态/);
    assert.match(beforeReply.text, /状态0/, 'show real group names already loaded for the current project');
    assert.equal(beforeReply.enabledInputs, 0);
    assert.equal(beforeReply.assertedValues, 0, 'unconfirmed transitions must not be displayed as allowed');
    assert.deepEqual(reads.slice(coldReadsStart), ['/api/v1/projects/1/group-workflow/task?include=matrix']);
    cold.release();
    waitForTaskRead = null;
    await transition.waitFor();
    assert.equal(await page.locator('[data-workflow-from="101003"][data-workflow-to="101004"]').isChecked(), false);
    await transition.evaluate(input => { window.firstTaskWorkflowInput = input; });
    await open('bug-workflow-manage');
    await matrix.getByRole('table', { name: 'bug项目1流转矩阵' }).waitFor();
    const warmReadCount = reads.length;
    const warm = await page.evaluate(() => {
      const timings = [];
      for (let round = 0; round < 5; round++) {
        for (const [tab, name] of [['workflow-manage', 'task'], ['bug-workflow-manage', 'bug']]) {
          const start = performance.now();
          document.querySelector(`button[data-tab="${tab}"]`).click();
          const table = document.querySelector('#workflowMatrix table');
          if (table?.getAttribute('aria-label') !== `${name}项目1流转矩阵`) throw new Error('切换时流程未同步呈现');
          if (name === 'task' && !table.contains(window.firstTaskWorkflowInput)) throw new Error('切换时重建了矩阵');
          timings.push(performance.now() - start);
        }
      }
      return timings;
    });
    await page.waitForLoadState('networkidle');
    assert.equal(reads.length, warmReadCount);

    // Expiration starts a refresh with the last matrix usable. Editing while
    // that refresh is in flight still preserves the draft and cancel uses the
    // server's latest rules.
    let release;
    waitForTaskRead = new Promise(resolve => { release = resolve; });
    await expireWorkflow();
    const refresh = page.waitForRequest(isTaskRead);
    await open('workflow-manage');
    await refresh;
    assert.equal(await transition.evaluate(input => input === window.firstTaskWorkflowInput), true);
    await transition.uncheck();
    taskWorkflow.version++;
    taskWorkflow.blocked = [{ from: 101003, to: 101004 }];
    const finished = page.waitForResponse(isTaskRead);
    release();
    waitForTaskRead = null;
    await finished;
    await page.waitForLoadState('networkidle');
    assert.equal(await transition.isChecked(), false);
    await matrix.getByRole('button', { name: '取消' }).click();
    assert.equal(await transition.isChecked(), true);
    assert.equal(await page.locator('[data-workflow-from="101003"][data-workflow-to="101004"]').isChecked(), false);
    await transition.uncheck();
    await matrix.getByRole('button', { name: '保存' }).click();
    await page.locator('#workflowMessage').getByText('流转规则已保存。').waitFor();
    assert.ok(taskWorkflow.blocked.some(edge => edge.from === 101000 && edge.to === 101001));

    canManage = false;
    await open('bug-workflow-manage');
    await open('workflow-manage');
    await page.waitForFunction(() => document.querySelector('[data-workflow-from="101000"][data-workflow-to="101001"]')?.disabled);
    assert.equal(await matrix.getByRole('button', { name: '保存' }).count(), 0);

    // A document reload drops in-memory state. Keep the server response gated
    // until the last confirmed values and their read-only state are on screen.
    const restored = holdResponse();
    waitForTaskRead = restored.promise;
    const restoredRead = page.waitForRequest(isTaskRead);
    await page.reload({waitUntil: 'domcontentloaded'});
    await restoredRead;
    await transition.waitFor({timeout: 4000});
    assert.equal(await transition.isChecked(), false, 'restore the saved blocked transition');
    assert.equal(await transition.isDisabled(), true);
    assert.equal(await matrix.getByRole('button', {name: '保存'}).count(), 0);
    const restoredResponse = page.waitForResponse(isTaskRead);
    restored.release();
    waitForTaskRead = null;
    await restoredResponse;
    await page.waitForLoadState('networkidle');

    // A denied new project may never show transitions from the previous one.
    // The retry also exercises a rolling deployment with a legacy rules response.
    rejectedProject = 2;
    await page.locator('#globalProjectSwitcher').click();
    await page.locator('[data-switch-project="2"]').click();
    const retry = page.getByRole('button', {name: '重试', exact: true});
    await retry.waitFor();
    assert.equal(await transition.count(), 0);
    assert.equal(await matrix.getByRole('table', {name: 'task项目1流转矩阵'}).count(), 0);
    rejectedProject = 0;
    legacyProject = 2;
    const retryReadsStart = reads.length;
    await retry.click();
    await matrix.getByRole('table', { name: 'task项目2流转矩阵' }).waitFor();
    await matrix.locator('[data-workflow-from="201000"][data-workflow-to="201001"]').waitFor();
    const retryReads = reads.slice(retryReadsStart);
    for (const expected of [
      '/api/v1/projects/2/group-workflow/task?include=matrix',
      '/api/v1/projects/2/task-groups',
      '/api/v1/projects/2/task-lists',
    ]) assert.ok(retryReads.includes(expected), 'missing legacy service read ' + expected);
    assert.equal(await transition.count(), 0);

    // A project that used to be readable must also drop its persisted rules
    // after a denial. Reload without clearing storage to exercise that path.
    rejectedProject = 2;
    await open('notification-message-settings');
    await expireWorkflow();
    await open('workflow-manage');
    await retry.waitFor();
    assert.equal(await matrix.locator('[data-workflow-from]').count(), 0);
    const afterDenial = holdResponse();
    waitForTaskRead = afterDenial.promise;
    const deniedReload = page.waitForRequest(isTaskRead);
    await page.reload({waitUntil:'domcontentloaded'});
    await deniedReload;
    await matrix.locator('table:visible').waitFor();
    assert.equal(await matrix.locator('[data-workflow-from]').count(), 0);
    assert.equal(await matrix.getByRole('table', {name: 'task项目2流转矩阵'}).count(), 0);
    assert.doesNotMatch(await matrix.innerText(), /状态[0-9]+/, 'discard old workspace labels after a confirmed denial');
    afterDenial.release();
    waitForTaskRead = null;
    await retry.waitFor();
    rejectedProject = 0;

    // Restore the workflow route without any cached project or workflow data.
    // The entire API is paused, including bootstrapping and authentication refresh.
    const empty = holdResponse();
    waitForAllReads = empty.promise;
    await page.evaluate(() => {
      localStorage.clear();
      sessionStorage.clear();
      localStorage.setItem('activeView', 'settings');
      localStorage.setItem('activeTab_settingsView', 'workflow-manage');
    });
    await page.reload({waitUntil: 'domcontentloaded'});
    await matrix.locator('table:visible').waitFor();
    assert.ok(await matrix.locator('tr').count() >= 2, 'empty cache still renders the matrix layout');
    assert.doesNotMatch(await matrix.innerText(), /正在加载流程|暂无清单状态|状态[0-9]+/);
    assert.equal(await matrix.locator('input:checked, input:enabled').count(), 0);
    empty.release();
    waitForAllReads = null;
    await transition.waitFor();

    // An old server advertises no matrix capability. Update a group after
    // bootstrap so only the fresh group response can supply this new name.
    legacyHealth = true;
    legacyProject = 1;
    await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
    await page.reload();
    await page.waitForLoadState('networkidle');
    const legacy = holdResponse();
    waitForTaskRead = legacy.promise;
    statusPrefix = '旧服务最新状态';
    const legacyReads = ['/group-workflow/task', '/task-lists', '/task-groups'].map(suffix =>
      page.waitForRequest(req => new URL(req.url()).pathname.endsWith(suffix), {timeout: 7000}));
    await page.evaluate(() => {
      document.querySelector('.rail-item[data-view="settings"]').click();
      document.querySelector('button[data-tab="workflow-manage"]').click();
    });
    await Promise.all(legacyReads);
    await matrix.getByRole('columnheader', {name: '旧服务最新状态0', exact: true}).waitFor({timeout: 4000});
    assert.equal(await matrix.locator('input:checked, input:enabled').count(), 0);
    legacy.release();
    waitForTaskRead = null;
    await transition.waitFor();
    assert.equal(await transition.isChecked(), false);
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ inputsPerMatrix: 400, warmSwitches: warm.length, warmReads: 0, warmSwitchMaxMs: Math.max(...warm) }));
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
