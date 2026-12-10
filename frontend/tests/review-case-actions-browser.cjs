const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

(async () => {
  const root = path.resolve(__dirname, '..');
  let browser;
  try {
    browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'msedge', headless: true });
    const page = await browser.newPage({ viewport: { width: 1800, height: 1100 } });
    const user = { id: 1, username: 'alice', display_name: '测试用户', company_role: 'admin' };
    const cases = [1, 2, 3].map(id => ({ id, project_id: 1, module_id: 1, import_feature: '画质', import_module: id === 2 ? 'IOS画质' : 'Android画质', ai_job_id: 1, title: `用例 ${id}`, status: 'pending_review', priority: 'P1', case_type: 'functional' }));
    const errors = [], writes = [];
    let failLibrary = true, failImportSubmit = true, uploads = 0;
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(user => {
      localStorage.setItem('token', 'fixture'); localStorage.setItem('user', JSON.stringify(user));
      localStorage.setItem('activeProjectId', '1'); localStorage.setItem('activeView', 'ai');
    }, user);
    await page.route('http://case-review.test/**', async route => {
      const req = route.request(), pathname = new URL(req.url()).pathname;
      if (!pathname.startsWith('/api/')) {
        const file = path.resolve(root, pathname === '/' ? 'index.html' : pathname.slice(1));
        return fs.existsSync(file) ? route.fulfill({ path: file }) : route.fulfill({ status: 404, body: '' });
      }
      if (pathname.endsWith('/test-cases/move')) {
        const { ids, destination } = req.postDataJSON();
        writes.push([ids, destination]);
        if ((destination === 'in_library' && failLibrary) || (ids.includes(10) && failImportSubmit)) {
          if (destination === 'in_library') failLibrary = false;
          else failImportSubmit = false;
          return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: '临时失败，请重试' }) });
        }
        const selected = cases.filter(item => ids.includes(item.id));
        selected.forEach(item => item.status = destination);
        return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ test_cases: selected }) });
      }
      let data = { user, token: 'fixture', projects: [{ id: 1, name: '测试项目', owner_id: 1 }], users: [user], members: [user], modules: [{ id: 1, name: '绩效' }], tasks: [], bugs: [], jobs: [{ id: 1, project_id: 1, prompt_input: '{"module_name":"绩效"}' }], versions: [], permissions: [] };
      const match = pathname.match(/\/test-cases\/(\d+)(?:\/(.+))?$/);
      if (match) {
        const item = cases.find(item => item.id === Number(match[1]));
        assert.equal(req.method(), 'GET', '移动不得调用逐条写入接口');
        data = { test_case: item, steps: [] };
      } else if (pathname.endsWith('/import.csv')) {
        uploads++;
        const item = { ...cases[0], id: 10, import_feature: '', import_module: '', module_id: 0, ai_job_id: 0, title: '导入用例', status: 'draft' };
        cases.push(item);
        data = { imported_count: 1, test_cases: [item], steps: [[{ action: '操作', expected_result: '结果' }]] };
      } else if (pathname.endsWith('/test-cases')) {
        data = { test_cases: cases, steps_by_test_case: Object.fromEntries(cases.map(item => [item.id, [{ action: '操作', expected_result: '结果' }]])) };
      }
      await route.fulfill({ contentType: 'application/json', body: JSON.stringify(data) });
    });
    await page.goto('http://case-review.test/');
    await page.waitForLoadState('networkidle');
    assert.deepEqual(errors, []);
    const reviewNav = page.locator('.rail-item[data-tab-shortcut="testcase-review"]');
    await reviewNav.click();
    await page.waitForSelector('#caseReviewRows [data-case-select]');
    const buttons = page.locator('#caseReviewWorkspace .case-review-actions button');
    assert.equal(await buttons.count(), 2);
    const positions = await buttons.evaluateAll(els => els.map(el => { const b = el.getBoundingClientRect(); return { y: b.y, h: b.height }; }));
    assert.equal(positions[0].y, positions[1].y); assert.equal(positions[0].h, positions[1].h);
    await page.screenshot({ path: path.join(root, '../.cache/review-case-actions.png') });
    await page.locator('#moveReviewCases').click();
    assert.match(await page.locator('[data-app-toast]').innerText(), /需要选择用例/);
    assert.equal(await page.locator('#reviewCaseMoveDialog').count(), 0);
    await page.locator('#caseReviewRows [data-case-select="1"]').check();
    await page.locator('#moveReviewCases').click();
    await page.locator('#reviewCaseMoveDialog [data-close]').click();
    assert.equal(writes.length, 0);
    await page.locator('#moveReviewCases').click();
    await page.locator('#reviewCaseMoveDialog [value=rejected]').check();
    await page.locator('#reviewCaseMoveDialog [type=submit]').click();
    await page.waitForSelector('#reviewCaseMoveDialog', { state: 'detached' });
    assert.equal(await page.locator('#caseReviewTitle').innerText(), '未通过 · 画质');
    assert.equal(cases[0].status, 'rejected');
    await page.locator('#caseReviewRows [data-case-select="1"]').check();
    await page.locator('#moveReviewCases').click();
    assert.equal(await page.locator('#reviewCaseMoveDialog [value=rejected]').count(), 0);
    assert.match(await page.locator('#reviewCaseMoveDialog').innerText(), /用例评审 · 待评审/);
    await page.locator('#reviewCaseMoveDialog [value=pending_review]').check();
    await page.locator('#reviewCaseMoveDialog [type=submit]').click();
    await page.waitForSelector('#reviewCaseMoveDialog', { state: 'detached' });
    assert.equal(cases[0].status, 'pending_review');
    assert.deepEqual(await page.locator('#caseReviewRows tr td:nth-child(3)').allTextContents(), ['Android画质', 'IOS画质', 'Android画质']);
    assert.equal(await page.locator('#caseReviewTitle').innerText(), '待评审 · 画质');
    assert.equal(await page.locator('#rejectedReviewList button').count(), 0);
    assert.equal(await page.locator('#caseReviewRows [data-case-select]').count(), 3);
    await page.locator('#caseReviewRows [data-case-select="1"]').check();
    await page.locator('#moveReviewCases').click();
    assert.equal(await page.locator('#reviewCaseMoveDialog [value=pending_review]').count(), 0);
    await page.locator('#reviewCaseMoveDialog [value=rejected]').check();
    await page.locator('#reviewCaseMoveDialog [type=submit]').click();
    await page.waitForSelector('#reviewCaseMoveDialog', { state: 'detached' });
    await page.locator('#caseReviewRows [data-case-select="1"]').check();
    await page.locator('#moveReviewCases').click();
    await page.locator('#reviewCaseMoveDialog [value=in_library]').check();
    await page.locator('#reviewCaseMoveDialog [type=submit]').click();
    await page.waitForFunction(() => document.querySelector('#reviewCaseMoveDialog [data-result]')?.textContent.includes('临时失败'));
    assert.equal(cases[0].status, 'rejected', '批量失败应保持原状态');
    await page.locator('#reviewCaseMoveDialog [type=submit]').click();
    await page.waitForSelector('#reviewCaseMoveDialog', { state: 'detached' });
    assert.equal(cases[0].status, 'in_library');
    assert.equal(writes.filter(([ids, destination]) => ids.includes(1) && destination === 'in_library').length, 2);
    assert.equal(await page.locator('[data-tab-panel="testcase-list"]').isVisible(), false);
    assert.equal(await page.locator('#testCaseStructureSection [data-testcase-center-filter="following"], #testCaseStructureSection [data-testcase-center-filter="activity"]').count(), 0);
    assert.deepEqual(await page.locator('#testcasesView > :visible').evaluateAll(nodes => nodes.map(node => node.id)), ['caseLibraryWorkspace']);
    assert.match(await page.locator('#caseLibraryRows').innerText(), /用例 1/);
    await reviewNav.click();
    await page.locator('#pendingReviewList button').click();
    await page.locator('#caseReviewWorkspace [data-case-select-all]').check();
    await page.locator('#moveReviewCases').click();
    await page.locator('#reviewCaseMoveDialog [value=in_library]').check();
    await page.locator('#reviewCaseMoveDialog [type=submit]').click();
    await page.waitForSelector('#reviewCaseMoveDialog', { state: 'detached' });
    assert.ok(cases.every(item => item.status === 'in_library'));
    await reviewNav.click();
    const checkEmptyLayout = async expected => {
      const cell = page.locator('#caseReviewRows .empty-cell');
      assert.equal(await cell.innerText(), expected);
      const layout = await cell.evaluate(el => {
        const box = el.getBoundingClientRect();
        const table = el.closest('table').getBoundingClientRect();
        const text = el.querySelector('[role=status]').getBoundingClientRect();
        const wrap = el.closest('.table-wrap');
        return { display: getComputedStyle(el).display, span: el.colSpan, width: box.width, tableWidth: table.width,
          lines: text.height / parseFloat(getComputedStyle(el).lineHeight), clipped: text.bottom > box.bottom,
          verticalOverflow: wrap.scrollHeight > wrap.clientHeight };
      });
      assert.equal(layout.display, 'table-cell');
      assert.equal(layout.span, await page.locator('#caseReviewRows').evaluate(el => el.closest('table').querySelectorAll('thead th').length));
      assert.ok(layout.width >= layout.tableWidth - 2, JSON.stringify(layout));
      assert.ok(layout.lines <= 1.2, JSON.stringify(layout));
      assert.equal(layout.clipped, false);
      assert.equal(layout.verticalOverflow, false);
    };
    await checkEmptyLayout('暂无待评审用例');
    await page.screenshot({ path: path.join(root, '../.cache/review-empty-state.png') });
    await page.evaluate(async () => {
      const { renderCaseReview } = await import('/test-case-review.js?v=3');
      renderCaseReview({ cases: [], modules: [], jobs: [], steps: {}, selection: { status: 'rejected' }, escapeHTML: x => x, onSelect: () => {}, scope: 'empty-review-check' });
    });
    await checkEmptyLayout('暂无未通过用例');
    await page.locator('#importReviewCases').click();
    await page.locator('#reviewCaseImportDialog input[type=file]').setInputFiles({ name: 'cases.csv', mimeType: 'text/csv', buffer: Buffer.from('title,step_1_action,step_1_expected\n导入用例,操作,结果') });
    await page.locator('#reviewCaseImportDialog [type=submit]').click();
    await page.waitForFunction(() => document.querySelector('#reviewCaseImportDialog [data-result]')?.textContent.includes('不会重复导入'));
    await page.locator('#reviewCaseImportDialog [type=submit]').click();
    await page.waitForSelector('#reviewCaseImportDialog', { state: 'detached' });
    assert.equal(uploads, 1);
    assert.equal(await page.locator('#caseReviewTitle').innerText(), '待评审 · 未指定功能');
    assert.match(await page.locator('#caseReviewRows').innerText(), /导入用例/);
    assert.match(await page.locator('#caseReviewRows').innerText(), /操作/);
    assert.deepEqual(errors, []);
    console.log('PASS: review move destinations, selection, cancel, retry, import retry, immediate display and toolbar alignment');
  } finally { await browser?.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
