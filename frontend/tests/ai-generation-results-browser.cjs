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
    const type = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' }[path.extname(file)];
    try { res.setHeader('Content-Type', type || 'application/octet-stream'); res.end(fs.readFileSync(file)); }
    catch { res.statusCode = 404; res.end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'msedge', headless: true, ignoreDefaultArgs: ['--hide-scrollbars'] });
    const page = await browser.newPage({ viewport: { width: 2560, height: 1271 } });
    const user = { id: 1, username: 'alice', display_name: '测试用户', company_role: 'admin' };
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    let cases = [];
    let generationCount = 0;
    let deleteRequests = 0;
    let navigations = 0;
    page.on('framenavigated', frame => { if (frame === page.mainFrame()) navigations++; });
    const makeCase = id => ({ id, project_id: 1, created_by: user.id, title: `生成结果 ${id}`, source: 'ai', status: 'draft', priority: 'P1', case_type: 'functional', precondition: '用户已登录并具备权限' });
    const steps = () => Object.fromEntries(cases.map(item => [item.id, Array.from({ length: 4 }, (_, i) => ({ action: `操作步骤 ${i + 1}：输入参数并提交验证`, expected_result: `预期结果 ${i + 1}：返回正确内容` }))]));
    await page.addInitScript(user => {
      localStorage.setItem('token', 'fixture'); localStorage.setItem('user', JSON.stringify(user));
      localStorage.setItem('activeProjectId', '1'); localStorage.setItem('activeView', 'ai');
    }, user);
    await page.route('**/api/**', async route => {
      const pathname = new URL(route.request().url()).pathname;
      let data = { user, token: 'fixture', projects: [{ id: 1, name: '测试项目', owner_id: 1 }], users: [user], members: [user], tasks: [], bugs: [], modules: [], versions: [], permissions: [], jobs: [], comments: [], attachments: [] };
      if (pathname.endsWith('/ai/status')) {
        data = { configured: true, ai_name: 'DeepSeek' };
      } else if (pathname.endsWith('/ai/test-cases/generate')) {
        assert.equal(route.request().postDataJSON().feature_name, '回归验证');
        assert.equal(route.request().postDataJSON().module_id, undefined);
        assert.equal(route.request().postDataJSON().source_url, 'https://docs.test/design#4');
        assert.deepEqual(route.request().postDataJSON().source_modules, generationCount === 0 ? ['Android画质', 'IOS画质'] : undefined);
        generationCount++;
        cases = Array.from({ length: generationCount === 1 ? 3 : 31 }, (_, i) => makeCase(i + 1));
        data = { job: { id: generationCount, project_id: 1, created_by: user.id, status: 'completed' }, test_cases: cases };
      } else if (pathname.endsWith('/test-cases/delete-generated')) {
        const ids = route.request().postDataJSON().ids;
        assert.deepEqual(ids, Array.from({ length: 31 }, (_, i) => i + 1));
        deleteRequests++;
        data = { test_cases: cases.filter(item => ids.includes(item.id)).map(item => ({ ...item, status: 'deprecated' })) };
        cases = cases.filter(item => !ids.includes(item.id));
      } else if (pathname.endsWith('/test-cases')) {
        await new Promise(resolve => setTimeout(resolve, 200));
        data = { test_cases: cases, steps_by_test_case: steps() };
      } else if (generationCount && pathname.endsWith('/ai/jobs')) {
        // Unrelated job-history failures must not block the case list or success toast.
        await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'job history unavailable' }) });
        return;
      }
      await route.fulfill({ contentType: 'application/json', body: JSON.stringify(data) });
    });
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForLoadState('networkidle');
    const assertToast = async (tone, background) => {
      const toast = page.locator(`[data-app-toast][data-tone="${tone}"]`);
      await toast.waitFor();
      const appearance = await toast.evaluate(el => {
        const rect = el.getBoundingClientRect();
        return { x: rect.left + rect.width / 2, top: rect.top, width: innerWidth, color: getComputedStyle(el).backgroundColor };
      });
      assert.ok(Math.abs(appearance.x - appearance.width / 2) < 2 && appearance.top >= 0 && appearance.top < 28, JSON.stringify(appearance));
      assert.equal(appearance.color, background);
    };
    const initialNavigations = navigations;
    await page.locator('#aiGenerateForm [name="feature_name"]').fill('回归验证');
    await page.locator('#aiGenerateForm [name="source_url"]').fill('https://docs.test/design#4');
    await page.locator('#aiConfigModelName').filter({ hasText: /^DeepSeek$/ }).waitFor();
    assert.equal(await page.locator('#aiConfigStatusText').innerText(), '已连接');
    const [chooser] = await Promise.all([
      page.waitForEvent('filechooser'),
      page.getByRole('button', { name: '选择文件', exact: true }).click(),
    ]);
    await chooser.setFiles({ name: '画质.csv', mimeType: 'text/csv', buffer: Buffer.from('模块,标题\nAndroid画质,切换\nIOS画质,切换') });
    assert.equal(await page.locator('#aiSourceFileName').innerText(), '画质.csv');
    await page.locator('#aiGenerateForm button[type="submit"]').click();
    await page.waitForFunction(() => document.querySelector('[data-app-toast]')?.textContent.includes('生成 3 条用例'));
    await assertToast('success', 'rgb(22, 101, 52)');
    assert.equal(await page.locator('#aiJobRows tr').count(), 3);
    assert.match(await page.locator('#aiJobRows tr').last().innerText(), /操作步骤 4/);
    const short = await page.locator('#aiJobRows').evaluate(el => {
      const wrap = el.closest('.table-wrap');
      return { lastBottom: el.lastElementChild.getBoundingClientRect().bottom, bottom: wrap.getBoundingClientRect().bottom, height: wrap.clientHeight, scrollHeight: wrap.scrollHeight };
    });
    assert.ok(short.lastBottom <= short.bottom + 1, JSON.stringify(short));
    assert.ok(short.scrollHeight <= short.height + 1, JSON.stringify(short));
    await page.locator('#aiSourceFile').setInputFiles([]);
    assert.equal(await page.locator('#aiSourceFileName').innerText(), '未选择任何文件');
    await page.locator('#aiGenerateForm button[type="submit"]').click();
    await page.waitForFunction(() => document.querySelector('[data-app-toast]')?.textContent.includes('生成 31 条用例'));
    assert.equal(await page.locator('#aiJobRows tr').count(), 30);
    const long = await page.locator('#aiJobRows').evaluate(el => {
      const wrap = el.closest('.table-wrap');
      wrap.scrollTop = wrap.scrollHeight;
      return { overflow: getComputedStyle(wrap).overflowY, scrollTop: wrap.scrollTop, lastBottom: el.lastElementChild.getBoundingClientRect().bottom, bottom: wrap.getBoundingClientRect().bottom };
    });
    assert.equal(long.overflow, 'auto');
    assert.ok(long.scrollTop > 0);
    assert.ok(long.lastBottom <= long.bottom + 1, JSON.stringify(long));
    const remove = page.locator('#deleteAICases');
    assert.ok(await remove.isHidden());
    await page.locator('[data-ai-case-select]').first().check();
    assert.ok(await remove.isHidden());
    await page.locator('[data-ai-select-all]').check();
    assert.equal(await page.locator('[data-ai-case-select]:checked').count(), 30);
    assert.match(await page.locator('#aiSelectionSummary').innerText(), /31 条/);
    assert.ok(await remove.isVisible());
    // Flipping to page 2 preserves full multi-page selection
    await page.locator('#caseGenerationListPagination [data-step="1"]').click();
    assert.equal(await page.locator('[data-ai-case-select]:checked').count(), 1);
    assert.equal(await page.locator('[data-ai-select-all]').isChecked(), true);
    await page.locator('[data-ai-case-select]').last().uncheck();
    assert.ok(await remove.isHidden());
    await page.locator('[data-ai-case-select]').last().check();
    assert.ok(await remove.isVisible());
    await page.locator('#caseGenerationListPagination [data-step="-1"]').click();
    await remove.click();
    await page.getByRole('dialog').getByRole('button', { name: '取消', exact: true }).click();
    assert.equal(deleteRequests, 0);
    await remove.click();
    await page.getByRole('dialog').getByRole('button', { name: '确认删除', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('[data-app-toast]')?.textContent.includes('已删除 31 条'));
    assert.equal(deleteRequests, 1);
    assert.equal(await page.locator('#aiJobRows tr').count(), 0);
    assert.ok(await remove.isHidden());
    assert.equal(navigations, initialNavigations, 'generation must not reload the page');
    let releaseRequest;
    let response = { job: { id: 3, project_id: 1, created_by: user.id, status: 'failed' }, error: '生成任务失败' };
    await page.route('**/ai/test-cases/generate', async route => {
      await new Promise(resolve => { releaseRequest = resolve; });
      await route.fulfill({ status: 502, json: response });
    });
    const generate = page.locator('#aiGenerateForm button[type="submit"]');
    const submitAndHold = async () => {
      await Promise.all([page.waitForRequest('**/ai/test-cases/generate'), generate.click()]);
      await assertToast('progress', 'rgb(29, 78, 216)');
      releaseRequest();
    };
    await submitAndHold();
    await assertToast('failure', 'rgb(154, 73, 16)');
    response = { error: '服务不可用' };
    await submitAndHold();
    await assertToast('error', 'rgb(185, 28, 28)');
    assert.deepEqual(errors, []);
    console.log('PASS: generated cases and all steps appear before success; short tables fit, long tables scroll; job-history failure does not block; repeated selection works; no reload or browser errors.');
  } finally {
    await browser?.close();
    await new Promise(resolve => server.close(resolve));
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
