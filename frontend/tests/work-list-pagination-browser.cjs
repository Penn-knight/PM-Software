const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');

async function measureFooter(pager, label, controlCount = 3, wrapped = false) {
  const layout = await pager.evaluate(nav => {
    const rect = nav.getBoundingClientRect();
    const footerStyle = getComputedStyle(nav);
    let previous = nav.previousElementSibling;
    while (previous && !previous.getClientRects().length) previous = previous.previousElementSibling;
    const listStyle = previous ? getComputedStyle(previous) : null;
    const controls = [...nav.querySelectorAll('.compact-dropdown__trigger, button[data-step]')].map(button => {
      const box = button.getBoundingClientRect();
      return { height: box.height, above: box.top - rect.top, below: rect.bottom - box.bottom };
    });
    return {
      height: rect.height, bottomGap: innerHeight - rect.bottom, controls,
      topBorder: footerStyle.borderTopWidth, footerShadow: footerStyle.boxShadow,
      listBottomBorder: listStyle?.borderBottomWidth, listShadow: listStyle?.boxShadow,
    };
  });
  assert.equal(layout.topBorder, '0px', label + ' footer top border');
  assert.equal(layout.footerShadow, 'none', label + ' footer shadow');
  assert.equal(layout.listBottomBorder, '0px', label + ' list bottom border');
  assert.equal(layout.listShadow, 'none', label + ' list shadow');
  assert.equal(layout.height, wrapped ? 88 : 52, label + ' footer height');
  assert.equal(layout.controls.length, controlCount, label + ' visible pagination controls');
  for (const { height, above, below } of layout.controls) {
    assert.ok(height > 0 && above > 0 && below > 0, label + ' controls should be visible inside the footer');
    if (!wrapped) assert.equal(below, above, label + ' space below and above the control');
  }
  assert.equal(Math.min(...layout.controls.map(c => c.above)), 12, label + ' padding above the controls');
  assert.equal(Math.min(...layout.controls.map(c => c.below)), 12, label + ' padding below the controls');
  assert.equal(layout.bottomGap, 0, label + ' footer should reach viewport bottom');
  return layout;
}

async function checkPagerEntry(trigger, pager) {
  await pager.waitFor({ state: 'hidden' });
  const id = await pager.getAttribute('id');
  await trigger.evaluate((button, id) => {
    button.addEventListener('click', () => {
      window.pagerEntryFrames = new Promise(resolve => {
        const gaps = [];
        const start = performance.now();
        function sample(now) {
          const rect = document.getElementById(id)?.getBoundingClientRect();
          if (rect?.height) gaps.push(innerHeight - rect.bottom);
          if (now - start < 400) requestAnimationFrame(sample);
          else resolve(gaps);
        }
        requestAnimationFrame(sample);
      });
    }, { once: true, capture: true });
  }, id);
  await trigger.click();
  const gaps = await trigger.page().evaluate(() => window.pagerEntryFrames);
  assert.ok(gaps.length >= 2, 'pagination should have visible frames');
  assert.deepEqual([...new Set(gaps)], [0], id + ' should appear at its final position on every visible frame');
}

(async () => {
  const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'chrome', headless: true });
  try {
    const page = await browser.newPage();
    const origin = 'http://pager.test';
    const user = { id: 1, username: 'tester', company_role: 'admin', status: 'active' };
    const projects = Array.from({ length: 55 }, (_, i) => ({ id: i + 1, name: '项目 ' + (i + 1), owner_id: 1 }));
    const lists = [
      { id: 7, project_id: 1, name: 'QA', created_by: 1 },
      { id: 8, project_id: 1, parent_id: 7, name: '验收清单', created_by: 1 },
    ];
    const group = { id: 9, project_id: 1, name: '待开始', sort_order: 0, created_by: 1 };
    const items = projects.map(({ id }) => ({
      id, project_id: 1, title: '事项 ' + id, status: 'new', priority: 'P2', assignee_id: 1, created_by: 1,
    }));
    const tasks = items.map(item => ({ ...item, task_list_id: 8, task_group_id: 9 }));
    const data = {
      user, token: 'fixture', projects, users: [user], members: [{ project_id: 1, user_id: 1 }],
      documents: items.map(({ id }) => ({ id, project_id: 1, document_path: 'project', file_name: id + '.txt' })),
      tasks, bugs: items.map(item => ({ ...item, severity: 'major', bug_list_id: 8, bug_group_id: 9 })),
      task_lists: lists, task_groups: [{ ...group, task_list_id: 8 }],
      bug_lists: lists, bug_groups: [{ ...group, bug_list_id: 8 }],
      field_configurations: [], versions: [], modules: [],
      activity_logs: [], permissions: [], test_cases: [], notifications: [],
    };
    await page.addInitScript(user => Object.assign(localStorage, {
      token: 'fixture', user: JSON.stringify(user), activeProjectId: '1',
    }), user);
    let delayWorkResponses = false;
    await page.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (url.pathname === '/api/v1/projects/1/tasks/board') {
        return route.fulfill({ json: { columns: [{ status: 'new', count: tasks.length, tasks }] } });
      }
      if (url.pathname.startsWith('/api/')) {
        if (delayWorkResponses && /\/projects\/1\/(bugs|tasks)$/.test(url.pathname)) {
          await new Promise(resolve => setTimeout(resolve, 180));
        }
        return route.fulfill({ json: data });
      }
      return route.fulfill({ path: path.join(__dirname, '..', url.pathname === '/' ? 'index.html' : url.pathname) });
    });
    await page.goto(origin);
    for (const size of [{ width: 1600, height: 900 }, { width: 820, height: 640 }]) {
      await page.setViewportSize(size);
      let projectLayout;
      for (const kind of ['project', 'task', 'bug']) {
        await page.locator('.rail-item[data-view="' + kind + 's"]').click();
        const pager = page.locator('#' + kind + 'ListPagination');
        await pager.waitFor();
        const label = kind + ' at ' + size.width;
        const previous = pager.locator('[data-step="-1"]');
        if (await previous.isEnabled()) await previous.click();
        const layout = await measureFooter(pager, label);
        if (kind === 'project') projectLayout = layout;
        else assert.deepEqual(layout, projectLayout, label + ' must match the project footer');
        const pageCounter = pager.locator('[aria-live="polite"]');
        assert.equal((await pageCounter.innerText()).trim(), '1 / 2', label);
        await pager.locator('[data-step="1"]').click();
        assert.equal((await pageCounter.innerText()).trim(), '2 / 2', label);
        assert.deepEqual(await measureFooter(pager, label + ' last page'), projectLayout);

        if (kind === 'task') {
          const modes = page.locator('[data-work-display-switch="task"]');
          await modes.locator('[data-display-mode="board"]').click();
          await page.locator('#taskInlineBoardPane').waitFor();
          await pager.waitFor({ state: 'hidden' });
          await modes.locator('[data-display-mode="list"]').click();
          await pager.waitFor();
          assert.deepEqual(await measureFooter(pager, label + ' return to list'), projectLayout);
        }
        if (kind !== 'project' && size.width === 1600) {
          await page.locator('button[data-' + kind + '-list-id="8"]').click();
          await page.locator('#' + kind + 'ListPagination:not([data-work-view])').waitFor();
          for (const pageNumber of [1, 2]) {
            if (pageNumber === 2) await pager.locator('[data-step="1"]').click();
            assert.equal((await pageCounter.innerText()).trim(), pageNumber + ' / 2');
            const specific = await measureFooter(pager, label + ' child list page ' + pageNumber, 2);
            assert.equal(specific.height, projectLayout.height);
            assert.deepEqual(specific.controls, projectLayout.controls.slice(1));
          }
          await page.locator('[data-' + kind + '-center-filter="all"]').click();
        }
      }
    }
    await page.locator('.rail-item[data-view="documents"]').click();
    const documentPager = page.locator('#documentListPagination');
    await documentPager.locator('[data-step="1"]:enabled').waitFor();
    await measureFooter(documentPager, 'documents at 820px');
    await page.setViewportSize({ width: 390, height: 740 });
    const documentLayout = await measureFooter(documentPager, 'narrow documents', 3, true);
    await documentPager.locator('[data-step="1"]').click();
    assert.equal((await documentPager.locator('[aria-live="polite"]').innerText()).trim(), '2 / 2');
    assert.deepEqual(await measureFooter(documentPager, 'narrow documents last page', 3, true), documentLayout);
    tasks.splice(1);
    data.bugs.splice(1);
    delayWorkResponses = true;
    await page.setViewportSize({ width: 1600, height: 900 });
    await page.reload();
    for (const kind of ['task', 'bug']) {
      await page.locator('.rail-item[data-view="' + kind + 's"]').click();
      const pager = page.locator('#' + kind + 'ListPagination');
      const all = page.locator('[data-' + kind + '-center-filter="all"]');
      await all.click();
      await pager.getByText('共 1 条', { exact: true }).waitFor();
      for (let i = 0; i < 2; i++) {
        await page.locator('button[data-' + kind + '-list-id="8"]').click();
        await checkPagerEntry(all, pager);
      }
    }
    console.log('PASS pagination geometry, short-list entry frames, page changes, board return and narrow document pagination.');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
