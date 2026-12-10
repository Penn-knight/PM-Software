const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');

// All HTTP requests are intercepted. This regression opens no listening port.
(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    const user = { id: 1, username: 'admin', display_name: '测试成员', company_role: 'admin', status: 'active' };
    const grants = { 'bug:create': true, 'field:update': true };
    const bugs = Array.from({ length: 200 }, (_, i) => ({
      id: i + 1, bug_code: String(100001 + i), project_id: 1, title: `图片缺陷 ${i + 1}`,
      status: 'new', priority: 'P2', severity: 'major', assignee_id: 1, created_by: 1,
      attachments: [{ id: 1000 + i, file_name: `image-${i}.svg`, content_type: 'image/svg+xml' }],
    }));
    let active = 0, peak = 0;
    const downloads = [], errors = [];
    const image = '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect width="20" height="20" fill="blue"/></svg>';
    await page.addInitScript(user => {
      if (localStorage.getItem('token')) return;
      localStorage.setItem('token', 'fixture');
      localStorage.setItem('user', JSON.stringify(user));
      localStorage.setItem('activeProjectId', '1');
      localStorage.setItem('activeView', 'bugs');
      localStorage.setItem('work-item-page-size:1:1:bug', '10');
    }, user);
    page.on('pageerror', error => errors.push(error.message));
    await page.route('https://**', route => route.abort());
    await page.route('http://bug-thumbnails.test/**', async route => {
      const pathname = new URL(route.request().url()).pathname;
      const attachment = pathname.match(/^\/api\/v1\/attachments\/(\d+)\/download$/);
      if (attachment) {
        downloads.push(Number(attachment[1]));
        active += 1;
        peak = Math.max(peak, active);
        // Keep downloads pending long enough to measure the request fan-out.
        await new Promise(resolve => setTimeout(resolve, 50));
        await route.fulfill({ body: image, contentType: 'image/svg+xml' });
        active -= 1;
        return;
      }
      if (pathname.startsWith('/api/')) {
        return route.fulfill({ json: {
          user, token: 'fixture', users: [user],
          projects: [{ id: 1, name: '图片性能项目', owner_id: 1, permission_actor_id: 1, effective_permissions: grants }],
          members: [{ user_id: 1 }], permissions: [], matrix: { version: 1, grants: {} }, effective_permissions: grants,
          bugs, tasks: [], bug_lists: [], bug_groups: [], task_lists: [], task_groups: [], task_custom_fields: [],
          versions: [], modules: [], field_configurations: [], notifications: [], activity_logs: [], comments: [], attachments: [],
          test_cases: [], test_runs: [],
        } });
      }
      const file = path.join(process.cwd(), 'frontend', pathname === '/' ? 'index.html' : pathname);
      return route.fulfill({ body: fs.readFileSync(file), contentType: ({ '.html': 'text/html', '.js': 'application/javascript', '.mjs': 'application/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' })[path.extname(file)] || 'application/octet-stream' });
    });
    await page.goto('http://bug-thumbnails.test/');
    await page.waitForFunction(() => document.querySelectorAll('#bugRows tr[data-bug-id]').length === 30, null, { timeout: 5000 }).catch(async error => {
      console.error({ errors, rows: await page.locator('#bugRows').innerText(), pagination: await page.locator('#bugListPagination').textContent().catch(() => '') });
      throw error;
    });
    await page.waitForLoadState('networkidle');
    const visibleIDs = () => page.locator('#bugRows [data-bug-column-key]:not([hidden]) [data-bug-attachment-thumbnail]').evaluateAll(images => [...new Set(images.map(image => Number(image.dataset.bugAttachmentThumbnail)))]);
    const first = await visibleIDs();
    assert.equal(first.length, 30);
    assert.deepEqual([...new Set(downloads)].sort((a, b) => a - b), [...first].sort((a, b) => a - b), 'only this page downloads thumbnails');
    assert.equal(downloads.length, 30, 'startup rerenders reuse pending requests and loaded thumbnails');
    assert(peak <= 4, `expected at most four simultaneous thumbnail downloads, saw ${peak}`);
    assert.equal(await page.locator('#bugRows [data-bug-attachment-thumbnail]:not([hidden])').count(), 30);

    await page.locator('#bugListPagination [data-step="1"]').click();
    await page.waitForFunction(() => document.querySelectorAll('#bugRows [data-bug-attachment-thumbnail]:not([hidden])').length === 30);
    await page.waitForLoadState('networkidle');
    const second = await visibleIDs();
    assert(second.every(id => !first.includes(id)));
    assert.equal(downloads.length, 60, 'next page fetches exactly its thirty images');

    // Hiding the attachment column must not download invisible images, even on reload.
    await page.evaluate(() => {
      const order = [...document.querySelectorAll('#bugTable th[data-bug-column-key]')].map(header => header.dataset.bugColumnKey);
      localStorage.setItem('bug-center-field-configuration:1:1', JSON.stringify({ order, visibleKeys: ['number', 'name'], deletedKeys: [] }));
      localStorage.removeItem('workspace-bootstrap:1:1:v3');
    });
    downloads.length = 0;
    await page.reload();
    await page.waitForFunction(() => document.querySelectorAll('#bugRows tr[data-bug-id]').length === 30);
    await page.waitForLoadState('networkidle');
    assert.equal((await visibleIDs()).length, 0);
    assert.equal(downloads.length, 0, 'hidden image columns do not issue thumbnail downloads');
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ fixtureBugs: 200, pageSize: 30, initialImageRequests: 30, nextPageImageRequests: 30, hiddenColumnImageRequests: 0, peakConcurrentDownloads: peak }));
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
