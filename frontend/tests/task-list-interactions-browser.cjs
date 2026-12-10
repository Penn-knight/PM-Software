const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');

(async () => {
  const root = path.resolve(__dirname, '..');
  const server = http.createServer((req, res) => {
    const file = path.join(root, new URL(req.url, 'http://localhost').pathname === '/' ? 'index.html' : new URL(req.url, 'http://localhost').pathname);
    const type = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' }[path.extname(file)];
    try { res.setHeader('Content-Type', type || 'application/octet-stream'); res.end(fs.readFileSync(file)); }
    catch { res.statusCode = 404; res.end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await chromium.launch({ channel: 'msedge', headless: true });
    const page = await browser.newPage({ viewport: { width: 1800, height: 1000 } });
    const user = { id: 1, username: 'alice', display_name: '测试用户', company_role: 'admin' };
    const tasks = [
      { id: 101, title: '父任务', parent_task_id: 0, project_id: 1, status: 'new', priority: 'P2', created_by: 1, assignee_id: 1, task_list_id: 7 },
      { id: 102, title: '上方子任务', parent_task_id: 101, project_id: 1, status: 'new', priority: 'P2', created_by: 1, assignee_id: 1, task_list_id: 7 },
      { id: 103, title: '下方子任务', parent_task_id: 101, project_id: 1, status: 'new', priority: 'P2', created_by: 1, assignee_id: 1, task_list_id: 0 },
    ];
    const patches = [];
    const colleague = { id: 2, username: "member", display_name: "项目成员" };
    let collaborators = [user];
    const bugs = [{ id: 201, project_id: 1, title: '用于核对每列表头的缺陷', status: 'new', priority: 'P2', severity: 'major', type: 'bug', is_reproducible: true, platforms: ['PC'], assignee_id: 1, created_by: 1, start_date: '2026-10-13', due_date: '2026-10-20', attachments: [] }];
    await page.addInitScript(user => {
      localStorage.setItem('token', 'fixture'); localStorage.setItem('user', JSON.stringify(user));
      localStorage.setItem('activeProjectId', '1'); localStorage.setItem('activeView', 'tasks');
    }, user);
    await page.route('**/api/**', async route => {
      const pathname = new URL(route.request().url()).pathname;
      let data = { user, token: 'fixture', projects: [{ id: 1, name: '测试项目', owner_id: 1 }], users: [user], members: [user], tasks, bugs, task_lists: [{ id: 7, name: 'QA', project_id: 1 }], versions: [], modules: [], permissions: [], comments: [], attachments: [] };
      if (pathname.endsWith('/task-lists/7/collaborators')) {
        if (route.request().method() === 'POST') {
          assert.deepEqual(route.request().postDataJSON(), { user_ids: [2] });
          collaborators = [user, colleague];
        }
        data = { candidates: [user, colleague], collaborators, can_edit: true };
      }
      const match = pathname.match(/\/tasks\/(\d+)(\/fields)?$/);
      if (pathname === '/api/v1/bugs/201') data = { bug: bugs[0], comments: [], attachments: [] };
      if (match) {
        const task = tasks.find(task => task.id === Number(match[1]));
        if (match[2] && route.request().method() === 'PATCH') {
          patches.push({ id: task.id, ...route.request().postDataJSON() });
          Object.assign(task, route.request().postDataJSON());
        }
        data = { task, subtasks: tasks.filter(item => item.parent_task_id === task.id), comments: [], attachments: [] };
      }
      await route.fulfill({ contentType: 'application/json', body: JSON.stringify(data) });
    });
    await page.route(/^https:\/\//, route => route.abort());
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForTimeout(700);
    const navigation = await page.evaluate(() => {
      const logo = document.querySelector('.rail-logo');
      const item = document.querySelector('.rail-item');
      return {
        iconDelta: logo.querySelector('.rail-brand-mark').getBoundingClientRect().left - item.querySelector('.rail-symbol').getBoundingClientRect().left,
        textDelta: logo.querySelector('.rail-brand-name').getBoundingClientRect().left - item.querySelector('.rail-label').getBoundingClientRect().left,
      };
    });
    assert(Math.abs(navigation.iconDelta) <= .5 && Math.abs(navigation.textDelta) <= .5, JSON.stringify(navigation));
    const radii = await page.evaluate(() => {
      const generated = ['document-folder-dialog', 'document-rename-dialog', 'project-member-picker', 'task-field-edit-card'].map(className => {
        const node = document.createElement(className === 'task-field-edit-card' ? 'section' : 'dialog');
        node.className = className; document.body.append(node); return node;
      });
      const result = [...document.querySelectorAll('.modal-box'), ...generated].map(node => {
        const style = getComputedStyle(node);
        return { name: node.className, corners: [style.borderTopLeftRadius, style.borderTopRightRadius, style.borderBottomLeftRadius, style.borderBottomRightRadius] };
      });
      generated.forEach(node => node.remove());
      return result;
    });
    for (const modal of radii) assert.deepEqual(modal.corners, ['16px', '16px', '16px', '16px'], modal.name);
    console.log(`PASS navigation logo/text align; ${radii.length} modal variants share four 16px corners`);
    await page.locator('#taskCustomFieldModal').evaluate(node => { node.hidden = false; });
    await page.waitForTimeout(200);
    const cornerHits = await page.locator('#taskCustomFieldModal .modal-box').evaluate(box => {
      const rect = box.getBoundingClientRect();
      return [[rect.left + 1, rect.top + 1], [rect.right - 1, rect.top + 1],
        [rect.left + 1, rect.bottom - 1], [rect.right - 1, rect.bottom - 1]]
        .map(([x, y]) => box.contains(document.elementFromPoint(x, y)));
    });
    assert.deepEqual(cornerHits, [false, false, false, false], 'header/footer must not square off rounded corners');
    await page.screenshot({ path: '.cache/modal-corners-navigation.png' });
    await page.locator('#taskCustomFieldModal').evaluate(node => { node.hidden = true; });
    await page.locator('#taskCustomFieldModal').waitFor({ state: 'hidden' });
    const cell = page.locator('.task-title-cell[data-task-id="101"]');
    await cell.waitFor();
    const box = await cell.boundingBox();
    console.log('blank area hit:', await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.outerHTML, { x: box.x + box.width * .6, y: box.y + box.height / 2 }));
    await page.mouse.click(box.x + box.width * .6, box.y + box.height / 2);
    await page.locator('.task-detail-modern.is-open').waitFor({ timeout: 3000 });
    const checkDrawerAlignment = async (drawerSelector, badgeSelector, titleSelector) => {
      for (const width of [1800, 1000]) {
        await page.setViewportSize({ width, height: 1000 });
        await page.waitForTimeout(150);
        const delta = await page.locator(drawerSelector).evaluate((drawer, { badgeSelector, titleSelector }) => {
          const badge = drawer.querySelector(badgeSelector);
          const title = drawer.querySelector(titleSelector);
          const range = document.createRange(); range.selectNodeContents(title);
          return badge.getBoundingClientRect().left - range.getBoundingClientRect().left;
        }, { badgeSelector, titleSelector });
        assert(Math.abs(delta) <= .5, `${drawerSelector}: status/title offset ${delta}px at ${width}px`);
      }
      await page.setViewportSize({ width: 1800, height: 1000 });
    };
    await checkDrawerAlignment('#taskDetailDrawer', 'header .task-status-badge', '[data-task-detail-title]');
    await page.locator('#taskDetailDrawer > header [data-task-detail-header-status]').click();
    await checkDrawerAlignment('#taskDetailDrawer', 'header .task-detail-header-status-current .task-status-badge', '[data-task-detail-title]');
    await page.keyboard.press('Escape');
    console.log('PASS task detail status aligns with title, including status editing');
    console.log('PASS title blank area opens task detail');
    await page.locator('[data-task-detail-close]').click();
    const toggle = page.locator('[data-task-tree-toggle][data-task-id="101"]');
    await toggle.waitFor();
    if (await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click();
    for (const id of [102, 103, 102, 103]) {
      await page.locator(`[data-task-inline-field="task-list"][data-task-id="${id}"]`).click();
      await page.locator('.compact-dropdown__menu:visible [data-value="7"]').click();
      await page.locator(`[data-task-inline-field="task-list"][data-task-id="${id}"]`).waitFor();
      for (const check of [101, 102, ...(id === 103 ? [103] : [])]) {
        assert.equal((await page.locator(`[data-task-inline-field="task-list"][data-task-id="${check}"]`).innerText()).trim(), 'QA');
      }
    }
    assert.deepEqual(patches, [{ id: 103, task_list_id: 7 }]);
    await page.reload();
    await page.waitForTimeout(500);
    assert(tasks.every(task => task.task_list_id === 7));
    console.log('PASS selecting QA preserves parent and sibling task lists, including reload');
    await page.locator('button.menu-item[data-task-list-id="7"]').click();
    assert.equal(await page.locator('#taskListCollaborateButton').count(), 0);
    assert.equal(await page.locator('.task-list-share-dialog').count(), 0);
    await page.goto(`http://127.0.0.1:${server.address().port}/?taskListProject=1&taskList=7`);
    await page.waitForLoadState('networkidle');
    assert.equal(await page.locator('#taskListTitle').innerText(), 'QA');
    assert.equal(await page.locator('#taskListCollaborateButton').count(), 0);
    console.log('PASS project list navigation without collaboration entry');
    const qaCell = page.locator('.task-title-cell[data-task-id="101"]');
    // Exercise the cell fallback as well as the overlay hit area above.
    await qaCell.dispatchEvent('click');
    await page.locator('.task-detail-modern.is-open').waitFor({ timeout: 3000 });
    await page.locator('[data-task-detail-close]').click();
    await page.locator('.rail .rail-item[data-view="projects"]').click();
    const table = page.locator('.project-list-table');
    await table.waitFor();
    const handle = table.locator('.global-column-resize-handle').first();
    const rect = await handle.boundingBox();
    await page.mouse.move(rect.x + rect.width / 2, rect.y + rect.height / 2);
    await page.mouse.down();
    await page.mouse.move(rect.x - 180, rect.y + rect.height / 2, { steps: 5 });
    await page.mouse.up();
    const geometry = await table.evaluate(table => {
      const wrap = table.closest('.table-wrap');
      const layer = wrap.querySelector('.bug-table-row-line-extensions');
      const row = table.querySelector('tbody tr');
      const line = layer.firstElementChild;
      return { width: layer.getBoundingClientRect().width,
        right: layer.getBoundingClientRect().right, wrapRight: wrap.getBoundingClientRect().right,
        rowBottom: row.getBoundingClientRect().bottom, lineBottom: line.getBoundingClientRect().bottom,
        background: getComputedStyle(wrap).backgroundImage,
        border: getComputedStyle(line).borderBottomWidth,
        headerColor: getComputedStyle(table.querySelector('th')).backgroundColor };
    });
    assert(geometry.width > 0, JSON.stringify(geometry));
    assert(Math.abs(geometry.right - geometry.wrapRight) <= 1);
    assert(Math.abs(geometry.rowBottom - geometry.lineBottom) <= 1);
    assert.match(geometry.background, /linear-gradient/);
    assert.equal(geometry.border, '1px');
    assert(geometry.background.includes(geometry.headerColor));
    await page.screenshot({ path: '.cache/project-list-extension-regression.png' });
    console.log('PASS QA title cell opens detail; project header and row lines extend to wrapper edge after column resize');
    await page.setViewportSize({ width: 3200, height: 1000 });
    for (const [view, selector] of [['tasks', '#taskTable'], ['bugs', '#bugTable']]) {
      await page.locator(`.rail .rail-item[data-view="${view}"]`).click();
      const list = page.locator(selector);
      await list.waitFor();
      await page.waitForTimeout(200);
      const alignment = await list.evaluate(table => {
        const wrap = table.closest('.table-wrap');
        const layer = wrap.querySelector('.bug-table-row-line-extensions');
        const rows = [...table.querySelectorAll('tbody > tr')];
        const header = table.querySelector('thead');
        return {
          width: layer.getBoundingClientRect().width,
          rightGap: wrap.getBoundingClientRect().right - layer.getBoundingClientRect().right,
          headerHeight: header.getBoundingClientRect().height,
          extensionHeaderHeight: parseFloat(wrap.style.getPropertyValue('--list-header-height')),
          headerColor: getComputedStyle(header.querySelector('th')).backgroundColor,
          background: getComputedStyle(wrap).backgroundImage,
          rows: rows.map((row, index) => ({
            top: row.getBoundingClientRect().top - layer.children[index].getBoundingClientRect().top,
            bottom: row.getBoundingClientRect().bottom - layer.children[index].getBoundingClientRect().bottom,
            border: getComputedStyle(row.lastElementChild).borderBottom,
            extensionBorder: getComputedStyle(layer.children[index]).borderBottom,
          })),
        };
      });
      const measureColumns = table => [...table.querySelectorAll('thead th')].filter(e => !e.hidden).flatMap((head, index) => {
        return [...table.querySelectorAll('tbody tr[data-task-id], tbody tr[data-bug-id]')].map(row => {
          const cell = [...row.children].filter(e => !e.hidden)[index];
          const anchor = cell?.querySelector('.task-title-inline-edit, .task-table-member-tag, .task-status-badge, .task-priority-badge, .bug-field-badge, .status-pill, .configured-field-badge, .empty-date-icon, .bug-list-attachment-strip, .bug-list-name-text');
          let contentLeft = anchor?.getBoundingClientRect().left;
          if (anchor?.matches('.task-title-inline-edit')) {
            const range = document.createRange(); range.selectNodeContents(anchor);
            contentLeft = range.getBoundingClientRect().left;
          }
          if (cell && contentLeft === undefined) {
            const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
            while (walker.nextNode()) {
              if (!walker.currentNode.textContent.trim()) continue;
              const range = document.createRange(); range.selectNodeContents(walker.currentNode);
              if (range.getBoundingClientRect().width) { contentLeft = range.getBoundingClientRect().left; break; }
            }
          }
          const titleRange = document.createRange(); titleRange.selectNodeContents(head.firstChild);
          const headerLeft = titleRange.getBoundingClientRect().left;
          return { title: head.textContent.trim(), delta: contentLeft - headerLeft,
            nestedTitle: index === 0 && row.hasAttribute('data-parent-task-id') };
        });
      });
      for (const width of [3200, 1800, 1440]) {
        await page.setViewportSize({ width, height: 1000 });
        await page.waitForTimeout(100);
        const columns = await list.evaluate(measureColumns);
        assert(columns.length > 0, `${view}: must verify actual data rows`);
        for (const column of columns) {
          if (!column.nestedTitle) assert(Math.abs(column.delta) <= .5, `${view} at ${width}px: ${JSON.stringify(column)}`);
        }
        if (width === 1800) await page.screenshot({ path: `.cache/${view}-alignment-review.png` });
      }
      await page.setViewportSize({ width: 3200, height: 1000 });
      assert(alignment.width > 0, `${view}: expected spare width`);
      assert(Math.abs(alignment.rightGap) <= 1);
      assert.equal(alignment.headerHeight, alignment.extensionHeaderHeight);
      assert(alignment.background.includes(alignment.headerColor));
      for (const row of alignment.rows) {
        assert(Math.abs(row.top) <= .5 && Math.abs(row.bottom) <= .5, JSON.stringify(row));
        assert.equal(row.border, row.extensionBorder);
      }
      console.log(`PASS ${view}: each column header aligns with actual data at 1440, 1800 and 3200px; row extensions align`);
    }
    await page.setViewportSize({ width: 1800, height: 1000 });
    await page.locator('#bugCreateButton').click();
    const platformSummary = page.locator('#bugCreatePlatforms [data-bug-platform-summary]');
    await platformSummary.waitFor();
    const platformAppearance = () => platformSummary.evaluate(node => {
      const style = getComputedStyle(node);
      return { color: style.color, background: style.backgroundColor, text: node.textContent };
    });
    assert.deepEqual(await platformAppearance(), { color: 'rgb(82, 101, 124)', background: 'rgb(238, 242, 246)', text: '请选择平台' });
    await page.screenshot({ path: '.cache/platform-placeholder-readable.png' });
    await page.locator('#bugCreatePlatforms > summary').click();
    await page.locator('#bugCreatePlatforms input[value="PC"]').check();
    assert.equal((await platformAppearance()).color, 'rgb(64, 89, 173)');
    await page.locator('#bugCreatePlatforms input[value="PC"]').uncheck();
    assert.equal((await platformAppearance()).color, 'rgb(82, 101, 124)');
    await page.locator('#bugCreateModal .modal-close').click();
    await page.locator('#bugCreateModal').waitFor({ state: 'hidden' });
    console.log('PASS platform placeholder and selected summary remain readable after selection and clearing');
    await page.locator('[data-bug-detail-trigger][data-bug-id="201"]').click();
    await page.locator('#bugDetailDrawer.is-open').waitFor();
    await checkDrawerAlignment('#bugDetailDrawer', '#bugDetailDrawerNumber .bug-detail-semantic-tag', '.bug-detail-title');
    await page.screenshot({ path: '.cache/detail-header-alignment.png' });
    await page.locator('[data-bug-detail-close]').click();
    console.log('PASS defect detail status aligns with title');
    await page.locator('.rail .rail-item[data-view="documents"]').click();
    await page.locator('.document-content-table').waitFor();
    const gap = await page.evaluate(() => document.querySelector('.document-content-table').getBoundingClientRect().top
      - document.querySelector('.documents-workbench-shell > .panel-head').getBoundingClientRect().bottom);
    assert(Math.abs(gap) <= .5, `document toolbar gap: ${gap}`);
    await page.screenshot({ path: '.cache/document-toolbar-gap-regression.png' });
    console.log('PASS document toolbar directly meets table header');
  } finally {
    await browser?.close();
    await new Promise(resolve => server.close(resolve));
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
