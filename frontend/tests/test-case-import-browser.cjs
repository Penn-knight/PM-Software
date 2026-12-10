const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const XLSX = require('../vendor/xlsx.full.min.js');

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(10000);
    const user = { id: 1, username: 'admin', company_role: 'admin' };
    const cases = [], errors = [];
    let uploads = 0, retry = true, libraryLoads = 0;
    const moves = [], individualWrites = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(user => {
      localStorage.setItem('token', 'fixture');
      localStorage.setItem('user', JSON.stringify(user));
      localStorage.setItem('activeProjectId', '1');
      localStorage.setItem('activeView', 'ai');
      window.importUploads = [];
      const nativeFetch = window.fetch.bind(window);
      window.fetch = async (resource, options) => {
        if (String(resource).endsWith('/test-cases/import.csv') && options?.body instanceof FormData) {
          const file = options.body.get('file');
          window.importUploads.push({ name: file.name, text: await file.text(), submitReview: options.body.get('submit_review') });
        }
        return nativeFetch(resource, options);
      };
    }, user);
    await page.route('http://case-import.test/**', async route => {
      const req = route.request(), pathname = new URL(req.url()).pathname;
      const reply = (data, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) });
      if (!pathname.startsWith('/api/')) {
        if (pathname.endsWith('/xlsx.full.min.js')) libraryLoads++;
        const file = path.resolve(__dirname, '..', pathname === '/' ? 'index.html' : pathname.slice(1));
        return fs.existsSync(file) ? route.fulfill({ path: file }) : route.fulfill({ status: 404, body: '' });
      }
      if (pathname.endsWith('/import.csv')) {
        uploads++;
        // First response simulates an older server returning drafts, testing
        // chunk retry without re-upload. Current servers return pending_review.
        const added = Array.from({ length: uploads === 1 ? 251 : 2 }, (_, i) => ({ id: cases.length + i + 1, project_id: 1,
          import_feature: uploads === 1 ? '' : '画质', import_module: uploads === 1 ? '' : i ? 'iOS画质' : 'Android画质',
          title: uploads === 1 ? `CSV用例${i}` : 'Excel用例', status: uploads === 1 ? 'draft' : 'pending_review', priority: 'P2', case_type: 'functional' }));
        cases.push(...added);
        const uploaded = await page.evaluate(() => window.importUploads.at(-1).text);
        const csv = XLSX.read(uploaded, { type: 'string', raw: true });
        const records = XLSX.utils.sheet_to_json(csv.Sheets[csv.SheetNames[0]]);
        const steps = records.map(row => [{ action: row.step_1_action, expected_result: row.step_1_expected }]);
        return reply({ imported_count: added.length, test_cases: added, steps }, 201);
      }
      if (pathname.endsWith('/test-cases/move')) {
        const body = req.postDataJSON(); moves.push(body);
        if (body.ids.length === 1 && retry) { retry = false; return reply({ error: '临时失败' }, 503); }
        const selected = cases.filter(item => body.ids.includes(item.id));
        selected.forEach(item => item.status = body.destination);
        return reply({ test_cases: selected });
      }
      if (/\/test-cases\/\d+\/(submit-review|review|add-to-library)$/.test(pathname)) individualWrites.push(pathname);
      return reply({ user, token: 'fixture', projects: [{ id: 1, name: '项目', owner_id: 1 }], users: [user], members: [user], modules: [], tasks: [], bugs: [], jobs: [], versions: [], permissions: [], test_cases: cases });
    });
    await page.goto('http://case-import.test/');
    await page.locator('.rail-item[data-tab-shortcut="testcase-review"]').click();
    const submit = page.locator('#reviewCaseImportDialog [type=submit]');
    const input = page.locator('#reviewCaseImportDialog input[type=file]');
    await page.locator('#importReviewCases').click();
    assert.match(await input.getAttribute('accept'), /\.xlsx/);
    await input.setInputFiles({ name: 'cases.csv', mimeType: 'text/csv', buffer: Buffer.from('title,step_1_action,step_1_expected\n' + Array.from({ length: 251 }, (_, i) => `CSV用例${i},操作,结果`).join('\n')) });
    await submit.click();
    await page.waitForFunction(() => document.querySelector('#reviewCaseImportDialog [data-result]')?.textContent.includes('不会重复导入'));
    await submit.click();
    await page.locator('#reviewCaseImportDialog').waitFor({ state: 'detached' });
    assert.equal(uploads, 1);
    assert.deepEqual(moves.map(item => item.ids.length), [250, 1, 1], 'retry only sends unfinished batch');
    assert.equal(libraryLoads, 0, 'CSV does not load Excel parser');
    const book = XLSX.utils.book_new();
    const sheet = XLSX.utils.aoa_to_sheet([['游戏画质测试用例'], ['序号', '模块', '标题', '前提条件', '测试步骤', '预期结果'],
      [1, 'Android画质', 'Excel用例', 'Android设备', '1.进入设置\n2.切换画质 3.返回', '1.版本1.2.3正常2.帧率稳定'],
      [2, 'iOS画质', '', 'IOS设备', '进入设置', '画质正确']]);
    sheet['!merges'] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: 5 } }, { s: { r: 2, c: 2 }, e: { r: 3, c: 2 } }];
    XLSX.utils.book_append_sheet(book, sheet, '用例');
    await page.locator('#importReviewCases').click();
    await input.setInputFiles({ name: '画质.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from(XLSX.write(book, { type: 'array', bookType: 'xlsx' })) });
    await submit.click();
    await page.locator('#reviewCaseImportDialog').waitFor({ state: 'detached' });
    assert.equal(uploads, 2);
    assert.equal(libraryLoads, 1);
    const sent = await page.evaluate(() => window.importUploads);
    assert.equal(sent[1].name, '画质.csv');
    assert.equal(sent[1].submitReview, 'true');
    assert.equal(moves.length, 3, 'new XLSX import enters review in one request without per-case submission');
    const uploadedBook = XLSX.read(sent[1].text, { type: 'string', raw: true });
    const records = XLSX.utils.sheet_to_json(uploadedBook.Sheets[uploadedBook.SheetNames[0]]);
    assert.equal(records.length, 2);
    assert.equal(records[0].title, 'Excel用例');
    assert.equal(records[1].title, 'Excel用例', 'merged title expanded for the second case');
    assert.equal(records[0].step_1_action, '1.进入设置\n2.切换画质 3.返回');
    assert.equal(records[1].precondition, 'IOS设备');
    assert.match(await page.locator('#caseReviewRows').innerText(), /Excel用例/);
    assert.deepEqual(records.map(row => row.module_name), ['Android画质', 'iOS画质']);
    assert.deepEqual(await page.locator('#caseReviewRows tr td:nth-child(3)').allTextContents(), ['Android画质', 'iOS画质']);
    assert.deepEqual(await page.locator('#caseReviewRows tr td:nth-child(7)').allInnerTexts(), ['1.进入设置\n2.切换画质\n3.返回', '进入设置']);
    assert.deepEqual(await page.locator('#caseReviewRows tr td:nth-child(8)').allInnerTexts(), ['1.版本1.2.3正常\n2.帧率稳定', '画质正确']);
    assert.equal(await page.locator('#caseReviewTitle').innerText(), '待评审 · 画质');
    await page.locator('#importReviewCases').click();
    await input.setInputFiles({ name: 'broken.xlsx', mimeType: 'application/octet-stream', buffer: Buffer.from('broken') });
    await submit.click();
    await page.waitForFunction(() => document.querySelector('#reviewCaseImportDialog [data-result]')?.textContent.includes('有效的 XLSX'));
    assert.equal(uploads, 2, 'invalid workbook must not reach API');
    await page.locator('#reviewCaseImportDialog [data-close]').click();
    await page.locator('#caseReviewWorkspace [data-case-select-all]').check();
    await page.locator('#moveReviewCases').click();
    await page.locator('#reviewCaseMoveDialog [value=in_library]').check();
    await page.locator('#reviewCaseMoveDialog [type=submit]').click();
    await page.locator('#reviewCaseMoveDialog').waitFor({ state: 'detached' });
    assert.deepEqual(moves.slice(3).map(item => item.ids.length), [2]);
    assert.ok(cases.filter(item => item.import_feature === '画质').every(item => item.status === 'in_library'));
    assert.deepEqual(individualWrites, [], 'import and moving never send per-case workflow writes');
    assert.deepEqual(errors, []);
    console.log('PASS: CSV, XLSX lazy loading, parsed uploads, review display, retry without duplicates and invalid file rejection');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
