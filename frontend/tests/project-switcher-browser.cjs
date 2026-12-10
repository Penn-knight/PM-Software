const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1800, height: 1100 } });
    const user = { id: 1, username: 'alice', display_name: '测试用户', company_role: 'admin', status: 'active' };
    const projects = [
      { id: 1, name: '项目甲', image_data: 'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="24" height="24"%3E%3Crect width="24" height="24" fill="blue"/%3E%3C/svg%3E', owner_id: 1, members: [{ user_id: 1 }] },
      { id: 2, name: '项目乙', owner_id: 2, members: [{ user_id: 1 }] },
      { id: 3, name: '未加入的项目', owner_id: 3, members: [{ user_id: 3 }] },
    ];
    projects[0].image_data += `%3C!--${'x'.repeat(20000)}--%3E`;
    projects[1].image_data = projects[0].image_data.replace('blue', 'green');
    let apiGate = null;
    const errors = [], requests = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(user => {
      localStorage.setItem('token', 'fixture'); localStorage.setItem('user', JSON.stringify(user));
      if (!localStorage.getItem('activeProjectId')) localStorage.setItem('activeProjectId', '1');
      localStorage.setItem('activeView', 'tasks');
    }, user);
    await page.route('http://switch.test/**', async route => {
      const pathname = new URL(route.request().url()).pathname;
      if (pathname.startsWith('/api/')) {
        if (apiGate) await apiGate;
        requests.push(pathname);
        const projectID = Number(pathname.match(/\/projects\/(\d+)/)?.[1] || 1);
        const task = { id: projectID * 100, project_id: projectID, title: `项目${projectID}任务`, status: 'new', priority: 'P2', created_by: 1, assignee_id: 1 };
        const result = { token: 'fixture', user, users: [user], projects, tasks: [task], bugs: [], members: [{ user_id: 1 }], modules: [], versions: [], task_lists: [], notifications: [], activity_logs: [], test_cases: [], jobs: [], test_runs: [], documents: [], field_configurations: [] };
        return route.fulfill({ json: result });
      }
      const file = path.join(process.cwd(), 'frontend', pathname === '/' ? 'index.html' : pathname);
      return route.fulfill({ body: fs.readFileSync(file), contentType: ({ '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' })[path.extname(file)] || 'text/plain' });
    });
    await page.goto('http://switch.test/');
    await page.waitForLoadState('networkidle');
    const trigger = page.locator('#globalProjectSwitcher');
    assert.equal(await trigger.innerText(), '项目甲');
    assert.equal(await page.locator('#sidebarProjectList, #settingsProjectList, .side-projects').count(), 0);
    await trigger.click();
    assert.equal(await page.locator('#globalProjectMenu button').count(), 2, 'only joined projects are offered');
    assert.equal(await page.locator('[data-switch-project="1"]').getAttribute('aria-checked'), 'true');
    assert.equal(await trigger.locator('.project-switcher-avatar img').evaluate(img => img.complete && img.naturalWidth > 0), true);
    assert.equal(await page.locator('[data-switch-project="1"] img').count(), 1);
    const railBounds = await page.locator('.rail').boundingBox();
    const menuBounds = await page.locator('#globalProjectMenu').boundingBox();
    assert.equal(menuBounds.x - railBounds.x, 8);
    assert.equal(railBounds.x + railBounds.width - menuBounds.x - menuBounds.width, 8);
    await page.screenshot({ path: '.cache/project-switcher-avatar.png' });
    await page.locator('[data-switch-project="2"]').click();
    await page.waitForFunction(() => !document.querySelector('#globalProjectSwitcher').disabled);
    assert.equal(await trigger.innerText(), '项目乙');
    await page.waitForFunction(() => document.querySelector('#taskRows').textContent.includes('项目2任务'));
    assert.equal(await page.locator('#taskRows').innerText().then(text => text.includes('项目2任务')), true);
    assert.equal(await page.locator('#tasksView').evaluate(e => e.classList.contains('active')), true);
    assert.equal(await page.evaluate(() => localStorage.getItem('activeProjectId')), '2');
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('project-image-previews:1:v1') || '{}')[2]);
    assert(await page.evaluate(() => localStorage.getItem('project-image-previews:1:v1').length < 5000), 'only small previews are stored');
    let releaseAPI;
    apiGate = new Promise(resolve => { releaseAPI = resolve; });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => document.querySelector('#globalProjectSwitcher img')?.naturalWidth > 0);
    assert.equal(await trigger.innerText(), '项目乙', 'cached avatar is available before the API responds');
    assert.equal(await page.locator('.project-cover-image').count(), 2, 'project list also restores cached images');
    await trigger.click();
    await page.locator('[data-switch-project="1"]').click();
    await page.waitForFunction(() => document.querySelector('#globalProjectSwitcher .rail-brand-name').textContent === '项目甲' && document.querySelector('#globalProjectSwitcher img')?.naturalWidth > 0);
    await page.waitForFunction(() => !document.querySelector('#globalProjectSwitcher').disabled, null, { timeout: 1000 });
    assert.equal(await trigger.getAttribute('aria-busy'), null, 'switching does not wait for blocked project APIs');
    await trigger.click(); await page.locator('[data-switch-project="2"]').click();
    await page.waitForFunction(() => !document.querySelector('#globalProjectSwitcher').disabled, null, { timeout: 1000 });
    assert.equal(await trigger.innerText(), '项目乙', 'another project can be chosen during loading');
    await trigger.click(); await page.locator('[data-switch-project="1"]').click();
    releaseAPI(); apiGate = null;
    await page.waitForLoadState('networkidle');
    assert.equal(await trigger.innerText(), '项目甲', 'late responses cannot restore an older project');
    assert.equal(await page.locator('#taskRows').innerText().then(text => text.includes('项目1任务') && !text.includes('项目2任务')), true);
    await page.waitForFunction(() => !document.querySelector('#globalProjectSwitcher').disabled);
    await trigger.click(); await page.locator('[data-switch-project="2"]').click();
    await page.waitForFunction(() => !document.querySelector('#globalProjectSwitcher').disabled);
    await page.reload(); await page.waitForLoadState('networkidle');
    assert.equal(await trigger.innerText(), '项目乙');
    await page.locator('#navToggleButton').click();
    await trigger.click();
    assert.equal(await page.locator('#globalProjectMenu').isVisible(), true);
    await page.screenshot({ path: '.cache/global-project-switcher.png' });
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('#globalProjectMenu').isVisible(), false);
    await trigger.focus(); await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Home'); await page.keyboard.press('Enter');
    await page.waitForFunction(() => !document.querySelector('#globalProjectSwitcher').disabled);
    assert.equal(await trigger.getAttribute('title'), '切换项目：项目甲');
    await page.locator('.rail-item[data-view="documents"]').click();
    await page.waitForLoadState('networkidle');
    const before = requests.filter(path => path === '/api/v1/projects/2/documents').length;
    await trigger.click(); await page.locator('[data-switch-project="2"]').click();
    await page.waitForFunction(() => !document.querySelector('#globalProjectSwitcher').disabled);
    await page.waitForLoadState('networkidle');
    assert(requests.filter(path => path === '/api/v1/projects/2/documents').length > before, 'documents reload for the chosen project');
    await trigger.click(); await page.locator('#pageTitle').click();
    assert.equal(await page.locator('#globalProjectMenu').isVisible(), false);
    apiGate = new Promise(resolve => { releaseAPI = resolve; });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => document.querySelector('#globalProjectSwitcher .rail-brand-name').textContent === '项目乙');
    await trigger.click();
    await page.locator('[data-switch-project="1"]').focus();
    // Force a directory update as well as the normal thumbnail completion.
    projects[0].name = '项目甲更新';
    releaseAPI(); apiGate = null;
    await page.waitForLoadState('networkidle');
    assert.equal(await page.locator('#globalProjectMenu').isVisible(), true, 'first-open menu survives background startup updates');
    assert.equal(await trigger.getAttribute('aria-expanded'), 'true');
    assert.equal(await page.locator('[data-switch-project="1"] .global-project-option-name').innerText(), '项目甲更新');
    assert.equal(await page.evaluate(() => document.activeElement.dataset.switchProject), '1', 'keyboard focus survives updated options');
    await page.locator('[data-switch-project="1"]').click();
    assert.equal(await page.locator('#globalProjectMenu').isVisible(), false, 'selecting a project still closes the menu');
    await page.waitForLoadState('networkidle');
    assert.deepEqual(errors, []);
    console.log('PASS: joined-project menu, current selection, data/context switching, persistence, collapsed navigation, keyboard/outside dismissal, document refresh and removed tree project groups.');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
