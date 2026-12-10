const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {chromium} = require('playwright');

// Every request is fulfilled locally. No HTTP server or listening port is used.
function gate() {
  let pending, release, entered, markEntered;
  return {
    hold() {
      pending = new Promise(resolve => { release = resolve; });
      entered = new Promise(resolve => { markEntered = resolve; });
    },
    async wait() { if (pending) { markEntered(); await pending; } },
    entered() { return entered; },
    resume() { const resolve = release; pending = null; release = null; resolve?.(); },
  };
}

(async () => {
  const browser = await chromium.launch({channel: 'chrome', headless: true});
  const auth = gate(), fields = gate(), registry = gate(), versions = gate();
  try {
    const page = await browser.newPage({viewport: {width: 1700, height: 1000}});
    page.setDefaultTimeout(10000);
    const errors = [], requests = [], unexpected = [];
    page.on('pageerror', error => errors.push(error.message));
    const user = {id: 1, username: 'owner', display_name: '外观测试成员', company_role: 'admin', status: 'active'};
    const grants = {'field:manage': true, 'field:update': true, 'field:reorder': true, 'task:create': true, 'bug:create': true};
    const task = {id: 101, title: '任务缓存颜色', project_id: 1, status: 'new', priority: 'P2', created_by: 1, assignee_id: 1, custom_fields: {release: 'R1'}};
    const bug = {id: 201, title: '缺陷缓存颜色', project_id: 1, status: 'new', priority: 'P2', created_by: 1, assignee_id: 1,
      type: '功能', severity: 'major', is_reproducible: true, platforms: ['iOS'], found_version_id: 11, attachments: []};
    let definitions = [{field_id: 'release', title: '版本', field_type: 'single-select', options: ['R1', 'R2']}];
    let configurations = [
      ['type', '功能', '功能', 'blue'], ['severity', 'major', '严重级别', 'teal'],
      ['reproducible', 'true', '必现', 'pink'], ['platforms', 'iOS', '苹果平台', 'orange'],
      ['version', 'version-r1', 'R1', 'gray'],
    ].map(([field_key, id, label, color]) => ({project_id: 1, target: 'bug', field_key, field_type: 'single-select', version: 1,
      options: [{id, label, color, active: true, position: 0}]}));
    const workspaceKey = 'workspace-bootstrap:1:1:v3';
    const workflowKey = 'settings-snapshot:1:1:workflow:v1';
    const registryKey = 'task-field-registry:1:1:v1';

    await page.addInitScript(user => {
      if (localStorage.getItem('token')) return;
      localStorage.setItem('token', 'fixture'); localStorage.setItem('user', JSON.stringify(user));
      localStorage.setItem('activeProjectId', '1'); localStorage.setItem('activeView', 'bugs');
      localStorage.setItem('system-field-labels:1', JSON.stringify({
        '1/task/custom:release': {label: '版本', colors: ['purple', 'teal']},
        '1/bug/custom:release': {label: '版本', colors: ['purple', 'teal']},
      }));
      localStorage.setItem('task-center-custom-field-preferences:1:1', JSON.stringify({release: {taskCenterAttached: true, bugCenterAttached: true}}));
      localStorage.setItem('task-center-custom-fields-migrated:1:1', '1');
      const keys = ['title', 'status', 'priority', 'custom:release'];
      localStorage.setItem('task-center-field-configuration:1', JSON.stringify({version: 3, order: keys, visibleKeys: keys}));
    }, user);
    await page.route('**/*', async route => {
      const url = new URL(route.request().url()), p = url.pathname;
      if (url.origin !== 'http://appearance-startup.test') { unexpected.push(url.href); return route.abort(); }
      if (p.startsWith('/api/')) {
        requests.push(p);
        if (p === '/api/v1/auth/refresh') await auth.wait();
        if (p.endsWith('/field-configurations')) await fields.wait();
        if (p.endsWith('/task-custom-fields')) await registry.wait();
        if (p.endsWith('/versions')) await versions.wait();
        return route.fulfill({json: {user, token: 'fixture', projects: [{id: 1, name: '外观测试项目', owner_id: 1,
          permission_actor_id: 1, effective_permissions: grants}], users: [user], members: [{user_id: 1, project_id: 1}],
          effective_permissions: grants, permissions: [], matrix: {version: 1, grants: {}},
          tasks: [task], bugs: [bug], task_lists: [], task_groups: [], bug_lists: [], bug_groups: [],
          versions: [{id: 11, project_id: 1, name: 'R1'}, {id: 12, project_id: 1, name: 'R2'}], modules: [],
          task_custom_fields: definitions, field_configurations: configurations, activity_logs: [], notifications: [],
          comments: [], attachments: [], test_cases: [], test_runs: [], columns: [], jobs: [], work_logs: []}});
      }
      if (p === '/fixture-empty') return route.fulfill({contentType: 'text/html', body: '<!doctype html><title>Fixture transition</title>'});
      const file = path.join(__dirname, '..', p === '/' ? 'index.html' : p);
      return route.fulfill({body: fs.readFileSync(file), contentType: ({'.html': 'text/html', '.js': 'text/javascript',
        '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml'})[path.extname(file)] || 'application/octet-stream'});
    });
    const appearance = () => page.evaluate(() => {
      const data = element => element ? {text: element.textContent.trim(), color: element.style.backgroundColor,
        fieldColor: element.style.getPropertyValue('--field-color'), background: getComputedStyle(element).backgroundColor} : null;
      return {
        system: Object.fromEntries(['type', 'severity', 'reproducible', 'platforms'].map(key => [key,
          data(document.querySelector(`#bugRows [data-bug-column-key="${key}"] [data-value]`))])),
        bugVersion: data(document.querySelector('#bugRows [data-bug-column-key="version"] .configured-field-badge')),
        bugVersionText: document.querySelector('#bugRows [data-bug-column-key="version"]')?.textContent.trim(),
        taskVersion: data(document.querySelector('#taskRows [data-task-field-key="custom:release"] .configured-field-badge')),
      };
    });
    const settle = async () => { await page.waitForLoadState('networkidle'); assert.deepEqual(errors, []); };
    const reloadCached = async (view, expected) => {
      await page.evaluate(view => localStorage.setItem('activeView', view), view);
      auth.hold(); fields.hold(); registry.hold(); versions.hold();
      await page.reload({waitUntil: 'domcontentloaded'});
      await auth.entered();
      await page.locator(view === 'tasks' ? '#taskRows [data-task-id="101"]' : '#bugRows [data-bug-id="201"]').first().waitFor();
      assert.deepEqual(await appearance(), expected, `${view}: the cached first render must include all field metadata`);
      auth.resume();
      await Promise.all([fields.entered(), registry.entered()]);
      assert.deepEqual(await appearance(), expected, `${view}: authentication and row refresh must not discard cached colors`);
      fields.resume(); registry.resume(); versions.resume(); await settle();
    };

    await page.goto('http://appearance-startup.test/'); await settle();
    // Validate the live toolbar against the same project configuration used by the rows.
    await page.locator('#bugSortMenuButton').click();
    assert.match(await page.locator('#bugSortMenu [data-bug-sort-mode="manual"]').innerText(), /^默认顺序/);
    await page.locator('#bugSortMenu [data-bug-sort-mode="manual"]').click();
    await page.locator('#bugFilterButton').click();
    assert.match(await page.locator('#bugFilterPanel').innerText(), /暂无筛选条件/);
    await page.locator('#bugFilterAddButton').click();
    await page.locator('#bugFilterPanel [data-bug-filter-dropdown="field"]').click();
    await page.locator('#bugFilterPanel [data-bug-filter-option-value="severity"]').click();
    await page.locator('#bugFilterPanel [data-bug-filter-dropdown="value"]').click();
    assert.match(await page.locator('#bugFilterPanel').innerText(), /严重级别/);
    await page.locator('#bugFilterPanel [data-bug-filter-option-value="major"]').click();
    assert.equal(await page.locator('#bugRows tr[data-bug-id="201"]').count(), 1);
    await page.locator('#bugFilterClearButton').click();
    await page.locator('#bugFilterButton').click();
    await page.waitForFunction(({workflowKey, registryKey, workspaceKey}) =>
      JSON.parse(localStorage.getItem(workflowKey) || '{}').data?.field_configurations?.length === 5
      && JSON.parse(localStorage.getItem(registryKey) || '{}').data?.length === 1
      && JSON.parse(localStorage.getItem(workspaceKey) || '{}').bugs?.length === 1,
    {workflowKey, registryKey, workspaceKey});
    const original = await appearance();
    assert.deepEqual(Object.values(original.system).map(item => item.color),
      ['rgb(77, 131, 212)', 'rgb(37, 155, 165)', 'rgb(205, 121, 163)', 'rgb(211, 139, 70)']);
    assert.equal(original.bugVersion.fieldColor, '#a174ce');
    assert.equal(original.taskVersion.fieldColor, '#a174ce');
    assert.equal(original.bugVersion.text, 'R1'); assert.equal(original.taskVersion.text, 'R1');
    const warmCaches = await page.evaluate(() => Object.fromEntries(Object.keys(localStorage).map(key => [key, localStorage.getItem(key)])));
    // Remove the session copy: refresh must also work after reopening the tab.
    await page.evaluate(() => sessionStorage.clear());
    await reloadCached('bugs', original);
    await reloadCached('tasks', original);

    configurations = configurations.map(config => config.field_key === 'type'
      ? {...config, version: 2, options: config.options.map(option => ({...option, color: 'green', label: '服务端新类型'}))} : config);
    definitions = [{...definitions[0], options: ['R2', 'R1']}];
    await page.reload(); await settle();
    const changed = await appearance();
    assert.equal(changed.system.type.color, 'rgb(40, 155, 112)');
    assert.equal(changed.system.type.text, '服务端新类型');
    assert.equal(changed.bugVersion.fieldColor, '#259ba5');
    assert.equal(changed.taskVersion.fieldColor, '#259ba5');
    await reloadCached('bugs', changed);

    // Cleared version values must match the dropdown's empty selection label.
    task.custom_fields.release = ''; bug.found_version_id = 0;
    await page.reload(); await settle();
    assert.equal(await page.locator('#bugRows [data-bug-column-key="version"]').innerText(), '-空-');
    assert.equal(await page.locator('#taskRows [data-task-field-key="custom:release"]').textContent(), '-空-');
    task.custom_fields.release = 'R1'; bug.found_version_id = 11;

    // Explicit empty registry/configuration responses must replace persisted
    // values, including when the obsolete legacy registry remains on disk.
    await page.evaluate(() => localStorage.setItem('task-center-custom-fields:1', JSON.stringify([
      {id: 'release', title: '版本', type: 'single-select', options: ['R1', 'R2'], taskCenterAttached: true, bugCenterAttached: true},
    ])));
    definitions = []; configurations = [];
    await page.reload(); await settle();
    const cleared = await appearance();
    assert.equal(cleared.taskVersion, null); assert.equal(cleared.bugVersion, null);
    assert(Object.values(cleared.system).every(item => item.color === ''));
    assert.equal(await page.evaluate(key => JSON.parse(localStorage.getItem(key)).data.length, registryKey), 0);
    await reloadCached('tasks', cleared);

    // Keep account one's populated metadata while restoring rows for another
    // account/project with overlapping work-item IDs and no appearance cache.
    for (const scope of [{account: 2, project: 1}, {account: 1, project: 2}]) {
      await page.evaluate(({scope, user, warmCaches, workspaceKey}) => {
        for (const [key, value] of Object.entries(warmCaches)) localStorage.setItem(key, value);
        localStorage.removeItem('task-center-custom-fields:1');
        const currentUser = {...user, id: scope.account, username: `account-${scope.account}`};
        const snapshot = JSON.parse(warmCaches[workspaceKey]);
        snapshot.projects = [{id: scope.project, name: '隔离项目', owner_id: scope.account}];
        snapshot.tasks = snapshot.tasks.map(item => ({...item, project_id: scope.project, assignee_id: scope.account, created_by: scope.account}));
        snapshot.bugs = snapshot.bugs.map(item => ({...item, project_id: scope.project, assignee_id: scope.account, created_by: scope.account}));
        localStorage.setItem(`workspace-bootstrap:${scope.account}:${scope.project}:v3`, JSON.stringify(snapshot));
        localStorage.setItem('user', JSON.stringify(currentUser)); localStorage.setItem('token', `account-${scope.account}`);
        localStorage.setItem('activeProjectId', String(scope.project)); localStorage.setItem('activeView', 'bugs');
        sessionStorage.clear();
      }, {scope, user, warmCaches, workspaceKey});
      auth.hold();
      await page.goto('http://appearance-startup.test/', {waitUntil: 'domcontentloaded'}); await auth.entered();
      await page.locator('#bugRows tr[data-bug-id="201"]').waitFor();
      const isolated = await appearance();
      assert(Object.values(isolated.system).every(item => item.color === ''), `system colors leaked into ${JSON.stringify(scope)}`);
      assert.equal(isolated.bugVersion, null, 'linked version colors must remain scoped');
      assert.equal(isolated.taskVersion, null, 'custom definitions must remain scoped');
      // Cancel the obsolete authentication request before preparing the next scope.
      await page.goto('http://appearance-startup.test/fixture-empty'); auth.resume();
    }
    assert.deepEqual(errors, []); assert.deepEqual(unexpected, []);
    console.log(JSON.stringify({passed: true, cachedBugAndTaskColors: true, stableDuringAuthAndMetadataRefresh: true,
      serverChangesPersist: true, deletedDefinitionsStayDeleted: true, accountAndProjectIsolation: true,
      requests: requests.length, externalRequests: unexpected.length}));
  } finally { auth.resume(); fields.resume(); registry.resume(); versions.resume(); await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
