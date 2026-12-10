const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {chromium} = require('playwright');

const frontend = path.resolve(__dirname, '..');
const baseline = process.env.PM_SYSTEM_BASELINE;
const user = {id: 1, username: 'tester', company_role: 'admin', status: 'active'};
const documentFile = {id: 50, project_id: 1, file_name: '审查.docx', document_path: 'project', uploaded_by: 1,
  access: {can_read: true, can_edit: true, can_manage: true}, created_at: '2026-12-01T08:00:00Z'};
const fixture = {user, token: 'fixture', projects: [{id: 1, name: '回归项目', owner_id: 1}], members: [], users: [user],
  tasks: [], bugs: [], task_lists: [], bug_lists: [], permissions: [], matrix: {version: 1, grants: {}}, modules: [], versions: [],
  test_cases: [], activity_logs: [], notifications: [], documents: [documentFile, {...documentFile, id: 51, file_name: '备注.txt'}]};
const officeAssets = /^(document-(office|find|office-menus|notifications|sheet-more|translation-languages|word-file|sheet-info|collaborator-preview)\.js|document-word-.*\.css)$/;

(async () => {
  const browser = await chromium.launch({channel: 'msedge', headless: true});
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(7000);
    const errors = [], requested = new Set();
    let releaseEditor;
    page.on('pageerror', error => errors.push(error.message));
    await page.clock.install({time: new Date('2026-12-01T23:40:00+08:00')});
    await page.addInitScript(user => {
      localStorage.setItem('token', 'fixture');
      localStorage.setItem('user', JSON.stringify(user));
      localStorage.setItem('activeProjectId', '1');
      localStorage.setItem('activeView', 'settings');
      const query = document.querySelectorAll;
      window.reminderScans = 0;
      document.querySelectorAll = function(selector) {
        if (/\[data-(deadline-date|reminder-task-id|remind-at)\]/.test(selector)) window.reminderScans++;
        return query.call(this, selector);
      };
    }, user);
    await page.route('http://system-perf.test/**', async route => {
      const pathname = new URL(route.request().url()).pathname;
      if (pathname.startsWith('/api/')) {
        const editor = {kind: 'document', revision: 'v1', can_edit: true, can_share: false,
          content: {html: '<p>编辑器已就绪</p>', comments: []}};
        return route.fulfill({json: pathname.endsWith('/editor') ? editor : fixture});
      }
      const name = pathname.slice(1) || 'index.html';
      requested.add(name);
      if (!baseline && name === 'document-office.js') {
        await new Promise(resolve => { releaseEditor = resolve; });
      }
      const old = baseline && path.join(baseline, name);
      return route.fulfill({path: old && fs.existsSync(old) ? old : path.join(frontend, name)});
    });
    await page.goto('http://system-perf.test/');
    await page.waitForLoadState('networkidle');
    const startupOfficeAssets = [...requested].filter(name => officeAssets.test(name));
    const startupOfficeBytes = startupOfficeAssets.reduce((sum, name) => sum + fs.statSync(path.join(frontend, name)).size, 0);

    await page.clock.pauseAt(new Date('2026-12-01T23:41:00+08:00'));
    await page.evaluate(() => {
      const controls = document.createElement('div');
      controls.id = 'testDeadlines';
      controls.innerHTML = '<i data-deadline-date="2026-12-01"></i>'.repeat(1000)
        + '<i data-remind-at="2026-12-01T23:50:00+08:00"></i>';
      document.body.append(controls);
    });
    await page.clock.runFor(32);
    await page.evaluate(() => { window.reminderScans = 0; });
    for (let second = 0; second < 10; second++) {
      await page.clock.fastForward(1000);
      await page.clock.runFor(17);
    }
    const idleScans = await page.evaluate(() => window.reminderScans);
    console.log(JSON.stringify({startupOfficeRequests: startupOfficeAssets.length, startupOfficeBytes, idleScans, dateControls: 1000}));
    if (baseline) return;
    assert.equal(startupOfficeAssets.length, 0);
    assert.equal(idleScans, 0);

    const deadline = page.locator('#testDeadlines i').first();
    await deadline.evaluate(el => { el.dataset.deadlineDate = new Date(Date.now() + 1200).toISOString(); });
    await page.clock.runFor(64);
    assert.equal(await deadline.evaluate(el => el.classList.contains('is-overdue')), false);
    await page.clock.fastForward(1200);
    await page.clock.runFor(32);
    assert.equal(await deadline.evaluate(el => el.classList.contains('is-overdue')), true);
    await page.clock.fastForward(20 * 60_000);
    await page.clock.runFor(32);
    assert.equal(await page.locator('#testDeadlines .is-overdue').count(), 1000);
    assert.equal(await page.locator('#testDeadlines [data-remind-at]').getAttribute('data-reminder-state'), 'overdue');
    await page.clock.resume();

    const view = name => page.locator('.rail-item[data-view="' + name + '"]').click();
    const file = page.locator('[data-document-download="50"]:visible').first();
    await view('documents');
    await file.waitFor();
    assert.equal(requested.has('document-office.js'), false);
    const pending = page.waitForRequest(req => new URL(req.url()).pathname === '/document-office.js');
    await file.click();
    await pending;
    await view('settings');
    await view('documents');
    await file.waitFor();
    releaseEditor();
    await page.waitForLoadState('networkidle');
    assert.equal(await page.locator('#documentOfficeEditor[open]').count(), 0, 'abandoned open stays cancelled after returning');
    await file.click();
    await page.getByRole('textbox', {name: '文档正文'}).getByText('编辑器已就绪').waitFor();
    assert.equal(await page.evaluate(() => [...document.styleSheets].filter(s => /document-word-(team|base|widgets|drawing)\.css/.test(s.href || '')).length), 4);

    await page.reload();
    await view('documents');
    const secondOpen = page.waitForRequest(req => new URL(req.url()).pathname === '/document-office.js');
    await file.click();
    await secondOpen;
    await page.locator('[data-document-download="51"]:visible').first().click();
    await page.locator('#documentFilePreview[open]').waitFor();
    releaseEditor();
    await page.waitForLoadState('networkidle');
    assert.equal(await page.locator('#documentOfficeEditor[open]').count(), 0, 'the latest file preview stays active');
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
