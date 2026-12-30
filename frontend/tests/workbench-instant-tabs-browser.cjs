const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');

const user = { id: 1, username: 'tester', company_role: 'admin', status: 'active' };
const project = { id: 1, name: '工作台测试项目', owner_id: 1 };
const base = {
  token: 'fixture', user, projects: [project], users: [user], members: [], modules: [], versions: [],
  task_lists: [], task_groups: [], bug_groups: [], test_runs: [], permissions: [], field_configurations: [],
};

function fixture(total) {
  const tasks = Array.from({ length: total }, (_, i) => ({
    id: i + 1, project_id: 1, title: '工作项 ' + (i + 1), status: 'new', assignee_id: 1,
    priority: 'P0', due_date: '2020-01-01', created_by: 1,
  }));
  const activity = {
    id: 10 + total, project_id: 1, target_type: 'task', target_id: total,
    target_title: '项目动态第' + total + '版', action: 'created', actor: user, created_at: '2026-11-04',
  };
  const message = {
    id: 20 + total, project_id: 1, title: '任务指派', content: '个人通知第' + total + '版',
    target_type: 'task', target_id: total, read_at: '2026-11-04', created_at: '2026-11-04',
  };
  const report = {
    project_id: 1, total_work_items: total, open_work_items: total, summary: { tasks_total: total },
    sections: [{ key: 'task_status', title: '任务状态', items: total ? [{ key: 'new', count: total, percent: 100 }] : [] }],
  };
  return {
    'my-work': { tasks, bugs: [], test_cases: [], verify_bugs: [] },
    tasks: { tasks },
    bugs: { bugs: [] },
    'test-cases': { test_cases: [] },
    'activity-logs': { activity_logs: [] },
    report: { report },
    notifications: { notifications: total ? [message] : [] },
    activity: { activity_logs: total ? [activity] : [], has_more: false },
  };
}

(async () => {
  const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || 'chrome', headless: true });
  let hold = Promise.withResolvers();
  try {
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(user => {
      localStorage.setItem('token', 'fixture');
      localStorage.setItem('user', JSON.stringify(user));
      localStorage.setItem('activeView', 'dashboard');
      localStorage.setItem('activeProjectId', '1');
    }, user);
    let data = fixture(1);
    await page.route('**/*', async route => {
      const { origin, pathname } = new URL(route.request().url());
      if (origin !== 'http://tabs.test') return route.abort();
      if (!pathname.startsWith('/api/')) {
        return route.fulfill({ path: path.join(__dirname, '..', pathname === '/' ? 'index.html' : pathname) });
      }
      if (pathname.endsWith('/dashboard-layout')) return route.fulfill({ json: { version: 0, cards: null, can_edit: false } });
      const resource = pathname.split('/').at(-1);
      const reply = data[resource] || base;
      if (['tasks', 'bugs', 'test-cases', 'report', 'activity', 'notifications'].includes(resource)) await hold.promise;
      return route.fulfill({ json: reply });
    });
    const metric = '#projectInstrument [data-card-type="open-tasks"] .instrument-metric-card strong';
    const reportTotal = '#dashboardProjectReportTotal';
    const messages = '#instrumentActivity';
    const bell = '#notificationBellList';
    const tab = name => page.locator('[data-dashboard-widget-tab="' + name + '"]');
    const bellButton = page.locator('#notificationBellButton');

    // Check both the synchronous frame and a browser paint. A later network
    // response cannot hide a bad first frame from these assertions.
    const switchTabs = () => page.evaluate(async ({ metric, reportTotal, messages, bell }) => {
      const click = name => document.querySelector('[data-dashboard-widget-tab="' + name + '"]').click();
      const read = selector => {
        const el = document.querySelector(selector);
        return el?.checkVisibility() ? el.innerText : '';
      };
      const first = {}, painted = {};
      const capture = async fields => {
        for (const [key, selector] of Object.entries(fields)) first[key] = read(selector);
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        for (const [key, selector] of Object.entries(fields)) painted[key] = read(selector);
      };
      click('work');
      click('instrument');
      await capture({ tasks: metric, instrument: '#projectInstrument' });
      click('reports');
      await capture({ total: reportTotal, report: '#dashboardProjectReportMetrics' });
      click('notifications');
      await capture({ activity: messages });
      document.getElementById('notificationBellButton').click();
      await capture({ personal: bell });
      return [first, painted];
    }, { metric, reportTotal, messages, bell });

    function assertUnknown(frame) {
      assert.notEqual(frame.tasks, '0');
      assert.doesNotMatch(frame.instrument, /暂无|没有数据/);
      assert.doesNotMatch(frame.report, /(?:^|\s)0(?:h|m|%|分钟)?(?:\s|$)/);
      assert.doesNotMatch(frame.activity, /暂无|没有数据/);
      assert.doesNotMatch(frame.personal, /暂无|没有数据/);
    }

    function assertImmediate(frame, total) {
      assert.equal(frame.tasks, String(total));
      assert.equal(frame.total, String(total));
      assert(frame.activity.includes('项目动态第' + total + '版'), frame.activity || 'Missing project activity');
      assert(frame.personal.includes('个人通知第' + total + '版'), frame.personal || 'Missing personal message');
    }

    async function confirmResult(total) {
      hold.resolve();
      await page.locator(bell).filter({ hasText: total ? '个人通知第' + total + '版' : '暂无新通知' }).waitFor();
      await bellButton.click();
      await page.locator(messages).filter({ hasText: total ? '项目动态第' + total + '版' : '暂无项目动态' }).waitFor();
      await tab('reports').click();
      await page.locator(reportTotal).filter({ hasText: new RegExp('^' + total + '$') }).waitFor();
      await tab('instrument').click();
      await page.locator(metric).filter({ hasText: new RegExp('^' + total + '$') }).waitFor();
      await page.waitForLoadState('networkidle');
    }

    await page.goto('http://tabs.test/');
    await page.locator(metric).waitFor();
    for (const frame of await switchTabs()) assertUnknown(frame);
    await confirmResult(1);

    // All visible surfaces should keep the confirmed result while refreshing.
    hold = Promise.withResolvers();
    data = fixture(2);
    for (const frame of await switchTabs()) assertImmediate(frame, 1);
    await confirmResult(2);

    // A confirmed empty response is distinct from a pending request.
    data = fixture(0);
    await switchTabs();
    await confirmResult(0);
    hold = Promise.withResolvers();
    data = fixture(3);
    for (const frame of await switchTabs()) assertUnknown(frame);
    await confirmResult(3);

    // No tab visits in the new document. Allow prefetches to finish, then
    // withhold every revalidation so the first clicks must use their results.
    await page.evaluate(() => sessionStorage.clear());
    data = fixture(4);
    data.notifications.notifications[0].read_at = null;
    await page.reload();
    await page.locator(metric).filter({ hasText: /^4$/ }).waitFor();
    await page.waitForLoadState('networkidle');
    hold = Promise.withResolvers();
    data = fixture(5);
    const marked = page.waitForRequest('**/notifications/24/read');
    for (const frame of await switchTabs()) assertImmediate(frame, 4);
    await marked;
    // A read acknowledgement must not throw away the mounted dashboard.
    await bellButton.click();
    await tab('instrument').click();
    assert.equal(await page.locator(metric).innerText(), '4');
    await tab('notifications').click();
    await bellButton.click();
    await confirmResult(5);

    // Restoring the same session can use aggregate snapshots before the
    // first request completes, but inbox messages are kept only in memory.
    hold = Promise.withResolvers();
    data = fixture(6);
    await page.reload();
    await page.locator(metric).waitFor();
    for (const frame of await switchTabs()) {
      assert.equal(frame.tasks, '5');
      assert.equal(frame.total, '5');
      assert.doesNotMatch(frame.activity, /暂无|项目动态第5版/);
      assert.doesNotMatch(frame.personal, /暂无|个人通知第5版/);
    }
    await confirmResult(6);

    // A late access failure on the previous tab invalidates its cache. The
    // selected tab must re-check access instead of getting stuck on a dash.
    const instrumentTasks = url => url.pathname === '/api/v1/projects/1/tasks' && url.searchParams.get('view') === 'instrument';
    await page.route(instrumentTasks, async route => {
      await hold.promise;
      await route.fulfill({ status: 403, json: { error: '无权读取任务' } });
    }, { times: 1 });
    hold = Promise.withResolvers();
    await Promise.all([page.waitForRequest(request => instrumentTasks(new URL(request.url()))), tab('instrument').click()]);
    await Promise.all([page.waitForRequest('**/api/v1/projects/1/report'), tab('reports').click()]);
    const refreshed = page.waitForRequest('**/api/v1/projects/1/report');
    data = fixture(7);
    hold.resolve();
    await refreshed;
    await page.locator(reportTotal).filter({ hasText: /^7$/ }).waitFor();
    assert.equal(await page.locator('#dashboardProjectReportSections').getAttribute('aria-busy'), 'false');

    assert.deepEqual(errors, []);
    console.log('PASS workbench first frames, warm refresh, confirmed empty and newly populated tabs');
  } finally {
    hold.resolve();
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
