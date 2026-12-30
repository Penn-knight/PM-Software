const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');

(async () => {
  const root = path.resolve(__dirname, '..');
  const server = http.createServer((req, res) => {
    const pathname = new URL(req.url, 'http://localhost').pathname;
    const file = path.join(root, pathname === '/' ? 'index.html' : pathname);
    try {
      res.setHeader('Content-Type', { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' }[path.extname(file)] || 'application/octet-stream');
      res.end(fs.readFileSync(file));
    } catch { res.statusCode = 404; res.end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || 'msedge', headless: true, ignoreDefaultArgs: ['--hide-scrollbars'] });
    const page = await browser.newPage({ viewport: { width: 2560, height: 800 } });
    const user = { id: 1, username: 'alice', display_name: '测试用户', company_role: 'admin' };
    const errors = [], submissions = [];
    page.on('pageerror', error => errors.push(error.message));
    const cases = Array.from({ length: 3 }, (_, i) => ({ id: i + 1, project_id: 1, created_by: user.id, title: `生成用例 ${i + 1}`, source: 'ai', status: 'draft', ai_job_id: 1, import_feature: '绩效', module_id: 0, priority: 'P1', case_type: 'functional', precondition: '用户已登录' }));
    // Nine existing modules exercise independent group scrolling and real module names.
    const modules = Array.from({ length: 9 }, (_, i) => ({ id: i + 1, name: `模块 ${i + 1}` }));
    cases.push(...modules.map(module => ({ ...cases[0], id: 100 + module.id, module_id: module.id, import_feature: module.name, status: 'pending_review', title: `${module.name}的用例` })));
    cases.push({ ...cases[0], id: 200, module_id: 1, import_feature: '模块 1', status: 'rejected', title: '未通过用例' });
    let failBatchOnce = true;
    await page.addInitScript(user => {
      localStorage.setItem('token', 'fixture'); localStorage.setItem('user', JSON.stringify(user));
      localStorage.setItem('activeProjectId', '1');
      if (!localStorage.getItem('activeView')) localStorage.setItem('activeView', 'ai');
    }, user);
    await page.route('**/api/**', async route => {
      const pathname = new URL(route.request().url()).pathname;
      let data = { user, token: 'fixture', projects: [{ id: 1, name: '测试项目', owner_id: 1 }], users: [user], members: [user], tasks: [], bugs: [], modules, versions: [], permissions: [], comments: [], attachments: [], jobs: [{ id: 1, project_id: 1, created_by: user.id, prompt_input: JSON.stringify({ module_name: '绩效' }) }] };
      if (pathname === '/api/v1/projects/1/test-cases/move') {
        assert.equal(route.request().method(), 'POST');
        const { ids, destination } = route.request().postDataJSON();
        assert.deepEqual(ids, [1, 2, 3]);
        assert.equal(destination, 'pending_review');
        submissions.push(ids);
        if (failBatchOnce) {
          failBatchOnce = false;
          return route.fulfill({ status: 503, json: { error: '临时失败' } });
        }
        const selected = cases.filter(item => ids.includes(item.id));
        selected.forEach(item => { item.status = destination; });
        data = { test_cases: selected };
      } else if (pathname.endsWith('/test-cases')) {
        data = { test_cases: cases, steps_by_test_case: Object.fromEntries(cases.map(item => [item.id, [{ action: '执行操作', expected_result: '结果正确' }, { action: '2. 查看记录', expected_result: '显示记录' }]])) };
      }
      await route.fulfill({ contentType: 'application/json', body: JSON.stringify(data) });
    });
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForLoadState('networkidle');
    assert.equal(await page.locator('[data-ai-case-select]').count(), 3);
    assert.match(await page.locator('#aiJobRows').innerText(), /绩效/);
    const assertNumbering = async table => {
      const cells = page.locator(table + ' tr').first().locator('td');
      assert.equal(await cells.nth(6).innerText(), '1. 执行操作\n2. 查看记录');
      assert.equal(await cells.nth(7).innerText(), '1. 结果正确\n2. 显示记录');
    };
    await assertNumbering('#aiJobRows');
    await page.locator('#moveAICases').click();
    assert.match(await page.locator('[data-app-toast]').innerText(), /需要选择用例/);
    assert.equal(await page.locator('#caseMoveDialog').count(), 0);
    await page.locator('[data-ai-case-select]').first().check();
    await page.locator('#moveAICases').click();
    assert.equal(await page.locator('#caseMoveDialog').count(), 0, 'partial selection must be rejected');
    await page.locator('[data-ai-select-all]').check();
    await page.locator('#moveAICases').click();
    assert.match(await page.locator('#caseMoveDialog').innerText(), /3 条/);
    await page.locator('#caseMoveDialog [data-cancel]').click();
    assert.deepEqual(submissions, []);
    await page.locator('#moveAICases').click();
    await page.locator('#caseMoveDialog [type=submit]').click();
    await page.waitForFunction(() => document.querySelector('#caseMoveDialog [data-result]')?.textContent.includes('临时失败'));
    assert.equal(await page.locator('[data-ai-case-select]:checked').count(), 3);
    assert.deepEqual(submissions, [[1, 2, 3]]);
    await page.locator('#caseMoveDialog [type=submit]').click();
    await page.waitForSelector('body.is-testcase-review', { timeout: 5000 }).catch(async error => { console.log({ errors, submissions, body: await page.locator('body').getAttribute('class'), dialog: await page.locator('#caseMoveDialog').allTextContents() }); throw error; });
    assert.deepEqual(submissions, [[1, 2, 3], [1, 2, 3]]);
    assert.equal(await page.locator('#caseReviewWorkspace').isVisible(), true);
    assert.equal(await page.locator('#caseReviewTitle').innerText(), '待评审 · 绩效');
    assert.equal(await page.locator('#caseReviewRows tr').count(), 3);
    await assertNumbering('#caseReviewRows');
    await page.locator('#caseReviewRows [data-case-select]').first().check();
    assert.equal(await page.locator('#caseReviewWorkspace [data-case-select-all]').evaluate(el => el.indeterminate), true);
    await page.locator('#caseReviewWorkspace [data-case-select-all]').check();
    assert.equal(await page.locator('#caseReviewRows [data-case-select]:checked').count(), 3);
    await page.locator('#caseReviewWorkspace [data-case-select-all]').uncheck();
    assert.equal(await page.locator('#caseReviewRows [data-case-select]:checked').count(), 0);
    assert.equal(await page.locator('#pendingReviewList .review-module-item').count(), 10);
    assert.equal(await page.locator('#pendingReviewList .review-module-item svg').count(), 10);
    const overflow = await page.locator('#pendingReviewList').evaluate(el => ({ height: el.clientHeight, scroll: el.scrollHeight, x: el.scrollWidth - el.clientWidth }));
    assert.ok(overflow.scroll > overflow.height); assert.equal(overflow.x, 0);
    await page.locator('#pendingReviewList button').filter({ hasText: '模块 2' }).click();
    assert.match(await page.locator('#caseReviewRows').innerText(), /模块 2的用例/);
    await page.locator('#rejectedReviewList button').click();
    assert.equal(await page.locator('#caseReviewTitle').innerText(), '未通过 · 模块 1');
    assert.match(await page.locator('#caseReviewRows').innerText(), /未通过用例/);
    await page.reload(); await page.waitForLoadState('networkidle');
    await page.waitForSelector('body.is-testcase-review');
    await page.locator('#pendingReviewList button').filter({ hasText: '绩效' }).click();
    assert.equal(await page.locator('#caseReviewRows tr').count(), 3, 'server-saved review status survives reload');
    await assertNumbering('#caseReviewRows');
    const geometry = await page.locator('#caseReviewWorkspace .table-wrap').evaluate(el => ({width:el.clientWidth,scroll:el.scrollWidth,headers:[...el.querySelectorAll('th')].map(h=>({width:h.getBoundingClientRect().width,css:h.style.width,padding:getComputedStyle(h).padding}))}));
    await page.screenshot({ path: '.cache/ai-case-review.png' });
    await page.locator('.rail-item[data-view="ai"]').click();
    assert.equal(await page.locator('[data-ai-case-select]').count(), 0);
    await page.locator('.rail-item[data-view="testcases"]').click();
    assert.equal(await page.locator('#caseLibraryWorkspace').isVisible(), false);
    assert.deepEqual(errors, []);
    console.log('PASS: batch failure preserves the selection; retry moves all three in one request; results survive reload.');
    assert.equal(geometry.scroll > geometry.width, false, JSON.stringify(geometry));
    console.log('PASS: none/partial selection blocked; confirmation cancel; persistent moves; one request per batch, failed batch stays selected for retry; module icons/filtering; independent group scroll; reload; moved cases removed from generator.');
  } finally {
    await browser?.close();
    await new Promise(resolve => server.close(resolve));
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
