const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  let releaseSlowProject;
  const slowProjectGate = new Promise(resolve => {releaseSlowProject = resolve;});
  const cold = process.argv.includes('--cold');
  try {
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    const stress = process.argv.includes('--stress');
    if (stress) {
      const session = await page.context().newCDPSession(page);
      await session.send('Emulation.setCPUThrottlingRate', {rate: 4});
    }
    const user = { id: 1, username: 'admin', display_name: '测试成员', company_role: 'admin', status: 'active' };
    const task = { id: 101, title: '动态任务', project_id: 1, status: 'new', priority: 'P2', assignee_id: 1, created_by: 1 };
    const bug = { ...task, id: 201, title: '动态缺陷', severity: 'major', attachments: [] };
    const count = 3000;
    const logs = kind => Array.from({ length: count }, (_, i) => ({
      id: i + 1, project_id: 1, target_type: kind, target_id: kind === 'task' ? 101 : 201,
      actor_id: 1, actor: user, action: kind === 'task' && i % 5 === 0 ? 'attached' : i % 4 ? 'updated' : 'commented',
      attachment: kind === 'task' && i % 5 === 0 ? {id: i + 1, content_type: 'image/svg+xml', file_name: 'preview.svg'} : undefined,
      new_value: i % 4 ? '' : '**评论内容** ' + i,
      created_at: new Date(Date.UTC(2026, 9, 21) - i * 60000).toISOString(),
      [kind]: kind === 'task' ? { ...task, task_list_name: 'QA' } : { ...bug, project_name: '测试项目' },
    }));
    const taskLogs = logs('task'), bugLogs = logs('bug');
    const requests = [], errors = [];
    let imageReads = 0, activeImages = 0, peakImages = 0;
    let slowFeed = false;
    await page.addInitScript(user => {
      localStorage.setItem('token', 'fixture');
      localStorage.setItem('user', JSON.stringify(user));
      localStorage.setItem('activeProjectId', '1');
      localStorage.setItem('activeView', 'tasks');
      window.feedMeasures = [];
      const actualNow = Date.now.bind(Date);
      window.feedClockOffset = 0;
      Date.now = () => actualNow() + window.feedClockOffset;
      document.addEventListener('click', event => {
        const button = event.target.closest('[data-task-center-filter="activity"], [data-bug-center-filter="activity"]');
        if (!button) return;
        const start = performance.now();
        requestAnimationFrame(() => requestAnimationFrame(() => window.feedMeasures.push(performance.now() - start)));
      }, true);
    }, user);
    await page.route('http://activity.test/**', async route => {
      const pathname = new URL(route.request().url()).pathname;
      if (pathname.startsWith('/api/')) {
        requests.push(pathname);
        if (cold && /^\/api\/v1\/projects\/2\/(task|bug)-activity-logs$/.test(pathname)) {
          await slowProjectGate;
          return route.fulfill({contentType: 'application/json', body: JSON.stringify({activity_logs: []})});
        }
        if (/\/attachments\/\d+\/download$/.test(pathname)) {
          imageReads++; activeImages++; peakImages = Math.max(peakImages, activeImages);
          await new Promise(resolve => setTimeout(resolve, 50));
          activeImages--;
          return route.fulfill({contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="40"><rect width="80" height="40" fill="blue"/></svg>'});
        }
        if (slowFeed && pathname.endsWith('-activity-logs')) await new Promise(resolve => setTimeout(resolve, 700));
        const data = {
          user, token: 'fixture', projects: [{ id: 1, name: '测试项目', owner_id: 1 }, ...(cold ? [{id:2,name:'慢项目',owner_id:1}] : [])], users: [user], members: [{ user_id: 1 }],
          tasks: stress ? Array.from({length: 300}, (_, i) => ({...task, id: 101 + i})) : [task],
          bugs: stress ? Array.from({length: 300}, (_, i) => ({...bug, id: 201 + i})) : [bug], task_lists: [], versions: [], modules: [], notifications: [],
          permissions: [], test_cases: [], comments: [], attachments: [],
          activity_logs: pathname.endsWith('/task-activity-logs') ? taskLogs : pathname.endsWith('/bug-activity-logs') ? bugLogs : [],
        };
        return route.fulfill({ contentType: 'application/json', body: JSON.stringify(data) });
      }
      const file = path.join(process.cwd(), 'frontend', pathname === '/' ? 'index.html' : pathname);
      return route.fulfill({ contentType: ({ '.html': 'text/html', '.js': 'application/javascript', '.mjs': 'application/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' })[path.extname(file)] || 'text/plain', body: fs.readFileSync(file) });
    });
    await page.route(/^https:\/\//, route => route.abort());
    page.on('pageerror', error => errors.push(error.message));
    await page.goto('http://activity.test/');
    await page.locator('.rail-item[data-view="tasks"]').click();
    await page.locator('#taskRows tr[data-task-id="101"]').waitFor({timeout:5000}).catch(async error => { console.log({errors,requests,ui:await page.locator('body').innerText()});throw error; });
    await page.waitForTimeout(800);
    requests.length = 0;
    slowFeed = true;
    const baseline = process.argv.includes('--baseline');
    const results = [];
    for (const [kind, view, timeline] of [['task', 'tasks', '#taskActivityTimeline'], ['bug', 'bugs', '#bugActivityTimeline']]) {
      await page.locator(`.rail-item[data-view="${view}"]`).click();
      if (!baseline) {
        assert.equal(await page.locator(`${timeline} .task-activity-item`).count(), 0, 'hidden histories must not parse rows or images during startup');
        await page.locator(`#${view}View table`).first().evaluate(el => {window.retainedColumnHandle = el.querySelector('.global-column-resize-handle');});
      }
      await page.locator(`[data-${kind}-center-filter="activity"]`).click();
      await page.locator(`${timeline} .task-activity-item`).first().waitFor();
      await page.waitForTimeout(850);
      const initialRows = await page.locator(`${timeline} .task-activity-item`).count();
      results.push({ kind, initialRows });
      if (!baseline) {
        assert.equal(initialRows, 100);
        assert(await page.locator(`#${view}View table`).first().evaluate(el => el.querySelector('.global-column-resize-handle') === window.retainedColumnHandle), 'entering activity must not rebuild the hidden table');
        if (kind === 'task') {
          assert(imageReads > 0 && imageReads < 20, 'only visible activity images should load');
          assert(peakImages <= 4, 'image downloads must have bounded concurrency');
        }
        for (const width of [1600, 900]) {
          await page.setViewportSize({ width, height: 1000 });
          const heading = page.locator(`#${view}View .is-task-activity-mode > .panel-head`);
          const before = await heading.boundingBox();
          await page.locator(timeline).evaluate(el => { el.scrollTop = 600; });
          await page.waitForTimeout(80);
          assert(await page.locator(timeline).evaluate(el => el.scrollTop > 0), `${kind} stream must scroll at ${width}px`);
          assert.equal((await heading.boundingBox()).y, before.y, `${kind} heading must stay frozen`);
          assert(await page.locator(timeline).evaluate(el => {
            for (let parent = el.parentElement; parent; parent = parent.parentElement) {
              if (parent.scrollTop || parent.scrollHeight > parent.clientHeight + 2 && getComputedStyle(parent).overflowY === 'auto') return false;
            }
            return true;
          }), `${kind} must not scroll its outer page`);
        }
        await page.setViewportSize({ width: 1600, height: 1000 });
        await page.locator(`${timeline} [data-activity-more]`).click();
        assert.equal(await page.locator(`${timeline} .task-activity-item`).count(), 200);
        if (kind === 'bug') {
          await page.locator(`${timeline} [data-activity-more]`).click();
          assert.equal(await page.locator(`${timeline} .task-activity-item`).count(), 300, 'older defect activity must remain accessible');
        }
        await page.locator(timeline).evaluate(el => { window.retainedFeedRow = el.querySelector('.task-activity-item'); });
      }
      await page.locator(`[data-${kind}-center-filter="assigned"]`).click();
      await page.locator(`[data-${kind}-center-filter="activity"]`).click();
      await page.waitForTimeout(850);
      if (!baseline) {
        assert(await page.locator(timeline).evaluate(el => el.querySelector('.task-activity-item') === window.retainedFeedRow), 'returning to unchanged feed preserves DOM');
        assert.equal(await page.locator(`${timeline} .task-activity-item`).count(), kind === 'bug' ? 300 : 200);
      }
    }
    const feedRequests = requests.filter(url => url.endsWith('-activity-logs'));
    if (!baseline && !stress) {
      assert.equal(feedRequests.filter(url => url.endsWith('/task-activity-logs')).length, 2, 'task activity revalidates when entered');
      assert.equal(feedRequests.filter(url => url.endsWith('/bug-activity-logs')).length, 2, 'defect activity revalidates when entered');
    }
    releaseSlowProject();
    if (!baseline && !stress) {
      await page.waitForTimeout(100);
      for (const [kind, view, timeline] of [['task','tasks','#taskActivityTimeline'],['bug','bugs','#bugActivityTimeline']]) {
        await page.locator(`.rail-item[data-view="${view}"]`).click();
        await page.locator(timeline).evaluate(el => {window.retainedFeedRow = el.querySelector('.task-activity-item'); el.scrollTop = 150;});
        await page.locator(`[data-${kind}-center-filter="assigned"]`).click();
        await page.evaluate(() => {window.feedClockOffset += 20000;});
        const beforeRequests = requests.filter(url => url.endsWith(`/${kind}-activity-logs`)).length;
        await page.locator(`[data-${kind}-center-filter="activity"]`).click();
        await page.waitForTimeout(1000);
        assert(requests.filter(url => url.endsWith(`/${kind}-activity-logs`)).length > beforeRequests, 'expired cache must revalidate');
        assert(await page.locator(timeline).evaluate(el => el.querySelector('.task-activity-item') === window.retainedFeedRow), 'unchanged response must preserve mounted content');
        assert.equal(await page.locator(`${timeline} .task-activity-item`).count(), kind === 'task' ? 200 : 300);
        assert.equal(await page.locator(timeline).evaluate(el => el.scrollTop), 150);
        const source = kind === 'task' ? taskLogs : bugLogs;
        source[0][kind].title = '后台更新后的标题';
        await page.locator(`[data-${kind}-center-filter="assigned"]`).click();
        await page.evaluate(() => {window.feedClockOffset += 20000;});
        await page.locator(`[data-${kind}-center-filter="activity"]`).click();
        await page.waitForFunction(selector => document.querySelector(selector)?.textContent.includes('后台更新后的标题'), `${timeline} .task-activity-task-link`);
      }
    }
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ countPerFeed: count, results, feedRequests: feedRequests.length, clickToPaintMs: await page.evaluate(() => window.feedMeasures.map(Math.round)) }, null, 2));
  } finally {
    releaseSlowProject();
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
