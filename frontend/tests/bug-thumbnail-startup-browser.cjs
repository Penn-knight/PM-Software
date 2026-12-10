const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');

const deferred = () => {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
};

// Every request is intercepted. No local server or listening port is started.
(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    const user = { id: 1, username: 'admin', display_name: '缓存测试成员', company_role: 'admin', status: 'active' };
    const grants = { 'bug:create': true, 'field:update': true };
    const bugs = Array.from({ length: 200 }, (_, i) => ({
      id: i + 1, bug_code: String(100001 + i), project_id: 1, title: `启动缩略图 ${i + 1}`,
      status: 'new', priority: 'P2', severity: 'major', assignee_id: 1, created_by: 1,
      attachments: [{ id: 1000 + i, file_name: `image-${i}.svg`, content_type: 'image/svg+xml',
        storage_key: `fixture/image-${i}.svg`, file_size: 160, created_at: '2026-10-29T00:00:00Z' }],
    }));
    const downloads = [], deletions = [], uploads = [], errors = [];
    let authGate = null, downloadGate = null, blockedAuth = 0, replacedID = 0;
    await page.addInitScript(user => {
      if (!localStorage.getItem('token')) {
        localStorage.setItem('token', 'fixture');
        localStorage.setItem('user', JSON.stringify(user));
        localStorage.setItem('activeProjectId', '1');
        localStorage.setItem('activeView', 'bugs');
        localStorage.setItem('work-item-page-size:1:1:bug', '20');
        localStorage.setItem('bug-center-field-configuration:1:1', JSON.stringify({
          order: ['number', 'name', 'attachments'], visibleKeys: ['number', 'name', 'attachments'], deletedKeys: [],
        }));
      }
      // Measure the first rendered frame with all ten decoded thumbnails, rather
      // than including Playwright's polling delay in the startup measurement.
      window.__thumbnailFrame = null;
      const observe = () => {
        const images = [...document.querySelectorAll('#bugRows [data-bug-column-key]:not([hidden]) [data-bug-attachment-thumbnail]')]
          .filter(image => !image.hidden && image.complete && image.naturalWidth > 0 && image.getClientRects().length);
        const unique = [...new Map(images.map(image => [Number(image.dataset.bugAttachmentThumbnail), image])).values()];
        if (unique.length === 30) window.__thumbnailFrame = {
          ms: performance.now(), ids: unique.map(image => Number(image.dataset.bugAttachmentThumbnail)),
          allDataImages: unique.every(image => /^data:image\/(webp|png|jpeg);base64,/.test(image.src)),
        };
        else requestAnimationFrame(observe);
      };
      requestAnimationFrame(observe);
    }, user);
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.origin !== 'http://bug-thumbnail-startup.test') return route.abort();
      const pathname = url.pathname;
      const attachment = pathname.match(/^\/api\/v1\/attachments\/(\d+)\/download$/);
      if (attachment) {
        const id = Number(attachment[1]);
        downloads.push(id);
        if (downloadGate) await downloadGate.promise;
        const color = id === replacedID ? '#ef2010' : '#164ee8';
        return route.fulfill({ contentType: 'image/svg+xml', body: `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="192"><rect width="320" height="192" fill="${color}"/></svg>` });
      }
      if (pathname === '/api/v1/auth/refresh' && authGate) {
        blockedAuth += 1;
        await authGate.promise;
      }
      const deleted = pathname.match(/^\/api\/v1\/attachments\/(\d+)$/);
      if (deleted && route.request().method() === 'DELETE') {
        const id = Number(deleted[1]); deletions.push(id);
        bugs.forEach(bug => { bug.attachments = bug.attachments.filter(item => item.id !== id); });
        return route.fulfill({ json: { deleted: true } });
      }
      const uploaded = pathname.match(/^\/api\/v1\/bugs\/(\d+)\/attachments$/);
      if (uploaded && route.request().method() === 'POST') {
        const bugID = Number(uploaded[1]);
        assert(route.request().postDataBuffer()?.includes(Buffer.from('uploaded-thumbnail.svg')));
        const attachment = { id: 5000, file_name: 'uploaded-thumbnail.svg', content_type: 'image/svg+xml',
          storage_key: 'fixture/uploaded-thumbnail.svg', file_size: 140, created_at: '2026-10-29T01:00:00Z' };
        bugs.find(bug => bug.id === bugID).attachments.push(attachment);
        uploads.push(attachment.id);
        return route.fulfill({ json: { attachment } });
      }
      if (pathname.startsWith('/api/')) return route.fulfill({ json: {
        user, token: 'fixture', users: [user],
        projects: [{ id: 1, name: '缩略图启动项目', owner_id: 1, permission_actor_id: 1, effective_permissions: grants }],
        members: [{ user_id: 1 }], permissions: [], matrix: { version: 1, grants: {} }, effective_permissions: grants,
        bugs, tasks: [], bug_lists: [], bug_groups: [], task_lists: [], task_groups: [], task_custom_fields: [],
        versions: [], modules: [], field_configurations: [], notifications: [], activity_logs: [], comments: [], attachments: [],
        test_cases: [], test_runs: [],
      } });
      const file = path.join(process.cwd(), 'frontend', pathname === '/' ? 'index.html' : pathname);
      return route.fulfill({ body: fs.readFileSync(file), contentType: ({ '.html': 'text/html', '.js': 'application/javascript', '.mjs': 'application/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' })[path.extname(file)] || 'application/octet-stream' });
    });

    // Warm both caches through real application rendering and downloaded images.
    await page.goto('http://bug-thumbnail-startup.test/');
    await page.waitForFunction(() => window.__thumbnailFrame, null, { timeout: 10000 });
    await page.waitForFunction(() => {
      const cache = JSON.parse(localStorage.getItem('attachment-thumbnail-cache:v1') || 'null');
      const snapshot = JSON.parse(localStorage.getItem('workspace-bootstrap:1:1:v3') || 'null');
      return cache?.entries?.length === 30 && snapshot?.bugs?.length === 200;
    });
    await page.waitForLoadState('networkidle');
    const warm = await page.evaluate(() => window.__thumbnailFrame);
    assert.equal(downloads.length, 30);
    assert.deepEqual([...new Set(downloads)].sort(), [...warm.ids].sort());

    // A reload must display locally decoded raster thumbnails while BOTH the
    // authentication response and any unexpected thumbnail request are held.
    downloads.length = 0;
    authGate = deferred(); downloadGate = deferred();
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__thumbnailFrame?.allDataImages, null, { timeout: 10000 });
    const restored = await page.evaluate(() => window.__thumbnailFrame);
    assert.equal(blockedAuth, 1, 'authentication must still be waiting when local images display');
    assert.deepEqual([...restored.ids].sort(), [...warm.ids].sort());
    assert.equal(downloads.length, 0, 'cache restoration must not depend on a thumbnail request');
    assert(restored.ms < 3000, `cached thumbnails took ${restored.ms.toFixed(1)} ms to display`);
    const releaseAuth = authGate, releaseDownloads = downloadGate;
    authGate = null; downloadGate = null;
    releaseAuth.resolve(); releaseDownloads.resolve();
    await page.waitForLoadState('networkidle');
    assert.equal(downloads.length, 0, 'unchanged metadata after authentication reuses persisted thumbnails');

    // The same attachment ID can point to new contents. Only that attachment
    // must be fetched again, and its actual displayed pixel must change.
    replacedID = warm.ids[0];
    const replacement = bugs.find(bug => bug.attachments[0].id === replacedID).attachments[0];
    replacement.storage_key = `fixture/replaced-${replacedID}.svg`;
    downloads.length = 0;
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(id => {
      const images = [...document.querySelectorAll(`#bugRows [data-bug-column-key]:not([hidden]) [data-bug-attachment-thumbnail="${id}"]`)];
      const image = images.find(item => !item.hidden && item.complete && item.naturalWidth > 0);
      if (!image) return false;
      const canvas = document.createElement('canvas'); canvas.width = canvas.height = 1;
      const context = canvas.getContext('2d'); context.drawImage(image, 0, 0, 1, 1);
      const pixel = context.getImageData(0, 0, 1, 1).data;
      if (pixel[0] < 200 || pixel[2] > 80) return false;
      window.__replacementVisibleMs = performance.now();
      return true;
    }, replacedID, { timeout: 10000 });
    await page.waitForFunction(id => JSON.parse(localStorage.getItem('attachment-thumbnail-cache:v1') || '{}').entries
      ?.some(entry => entry.attachmentID === id && entry.fingerprint.includes(`replaced-${id}`)), replacedID);
    await page.waitForLoadState('networkidle');
    assert.deepEqual(downloads, [replacedID], 'only the changed storage key invalidates its thumbnail');
    const replacementVisibleMs = await page.evaluate(() => window.__replacementVisibleMs);

    // Delete through the actual list attachment popover. Refresh immediately
    // after the mutation commits, with auth held, so fresh API data cannot hide
    // a stale snapshot that would otherwise resurrect the deleted thumbnail.
    const changedIDDownloads = downloads.length;
    const deletedBugID = bugs.find(bug => bug.attachments.some(item => item.id === replacedID)).id;
    await page.locator(`[data-bug-attachment-cell-trigger][data-bug-id="${deletedBugID}"]`).click();
    await page.locator(`[data-bug-attachment-cell-delete][data-attachment-id="${replacedID}"]`).click();
    await page.waitForFunction(id => {
      const snapshot = JSON.parse(localStorage.getItem('workspace-bootstrap:1:1:v3') || '{}');
      const cache = JSON.parse(localStorage.getItem('attachment-thumbnail-cache:v1') || '{}');
      return snapshot.bugs && !snapshot.bugs.some(bug => bug.attachments?.some(item => item.id === id))
        && !cache.entries?.some(item => item.attachmentID === id)
        && !document.querySelector(`#bugRows [data-bug-attachment-thumbnail="${id}"]`);
    }, replacedID);
    assert.deepEqual(deletions, [replacedID]);
    downloads.length = 0;
    const previousBlockedAuth = blockedAuth;
    authGate = deferred(); downloadGate = deferred();
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => document.querySelectorAll('#bugRows tr[data-bug-id]').length === 30);
    const afterDelete = await page.evaluate(id => {
      const snapshot = JSON.parse(localStorage.getItem('workspace-bootstrap:1:1:v3') || '{}');
      const cache = JSON.parse(localStorage.getItem('attachment-thumbnail-cache:v1') || '{}');
      return { ms: performance.now(), presentInDOM: Boolean(document.querySelector(`#bugRows [data-bug-attachment-thumbnail="${id}"]`)),
        presentInSnapshot: snapshot.bugs.some(bug => bug.attachments?.some(item => item.id === id)),
        presentInCache: Boolean(cache.entries?.some(item => item.attachmentID === id)) };
    }, replacedID);
    assert.equal(blockedAuth, previousBlockedAuth + 1);
    assert.equal(afterDelete.presentInDOM, false);
    assert.equal(afterDelete.presentInSnapshot, false);
    assert.equal(afterDelete.presentInCache, false);
    assert.equal(downloads.length, 0, 'the deleted attachment cannot be requested by the restored snapshot');
    const deletionAuth = authGate, deletionDownloads = downloadGate;
    authGate = null; downloadGate = null; deletionAuth.resolve(); deletionDownloads.resolve();
    await page.waitForLoadState('networkidle');

    // The same UI also persists newly uploaded attachment metadata immediately.
    await page.locator(`[data-bug-attachment-cell-trigger][data-bug-id="${deletedBugID}"]`).click();
    await page.locator(`[data-bug-attachment-cell-input][data-bug-id="${deletedBugID}"]`).setInputFiles({
      name: 'uploaded-thumbnail.svg', mimeType: 'image/svg+xml',
      buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" fill="blue"/></svg>'),
    });
    await page.waitForFunction(({ bugID, attachmentID }) => {
      const snapshot = JSON.parse(localStorage.getItem('workspace-bootstrap:1:1:v3') || '{}');
      const bug = snapshot.bugs?.find(item => item.id === bugID);
      return bug?.attachments?.some(item => item.id === attachmentID)
        && Boolean(document.querySelector(`#bugRows [data-bug-attachment-thumbnail="${attachmentID}"]`));
    }, { bugID: deletedBugID, attachmentID: 5000 });
    assert.deepEqual(uploads, [5000]);
    await page.waitForLoadState('networkidle');
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ fixtureBugs: 200, pageSize: 30, warmDownloads: 30,
      coldDecodedFrameMs: Number(warm.ms.toFixed(1)), cachedDecodedFrameBeforeAuthMs: Number(restored.ms.toFixed(1)),
      cachedReloadDownloads: 0, changedIDDownloads, replacementVisibleMs: Number(replacementVisibleMs.toFixed(1)),
      deleteReloadRestoredMs: Number(afterDelete.ms.toFixed(1)), deletedThumbnailRestored: false, uploadedAttachmentPersisted: 5000 }));
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
