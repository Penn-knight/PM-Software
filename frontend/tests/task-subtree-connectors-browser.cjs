const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');

async function checkTree(page, expectedIDs, screenshotPath) {
  const rows = page.locator('#taskRows tr[data-task-id]');
  await rows.locator('[data-task-tree-toggle] svg').evaluateAll(async icons => {
    await Promise.all(icons.flatMap(icon => icon.getAnimations().map(animation => animation.finished)));
  });
  const geometry = await rows.evaluateAll(elements => elements.map(row => {
    const cell = row.querySelector('.task-title-cell');
    const title = cell.querySelector('[data-task-title-inline-edit]');
    const text = document.createRange();
    text.selectNodeContents(title);
    const arrow = cell.querySelector('[data-task-tree-toggle] path')?.getBoundingClientRect();
    const box = cell.getBoundingClientRect();
    return {
      id: Number(row.dataset.taskId), parent: Number(row.dataset.parentTaskId || 0),
      depth: Number(row.dataset.treeDepth || 0), titleLeft: title.getBoundingClientRect().left,
      left: box.left, top: box.top, bottom: box.bottom,
      text: text.getBoundingClientRect().left, arrow: arrow?.right,
    };
  }));
  assert.deepEqual(geometry.map(row => row.id), expectedIDs);
  const leftByDepth = new Map();
  for (const {id, depth, titleLeft} of geometry) {
    if (leftByDepth.has(depth)) {
      assert.ok(Math.abs(titleLeft - leftByDepth.get(depth)) < 1, 'Task ' + id + ' title must align with its level');
    } else {
      leftByDepth.set(depth, titleLeft);
    }
  }
  const png = await page.screenshot({ path: screenshotPath });
  const result = await page.evaluate(async ({ base64, geometry }) => {
    const image = new Image();
    image.src = 'data:image/png;base64,' + base64;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext('2d');
    context.drawImage(image, 0, 0);
    const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
    const pixel = (x, y) => {
      const offset = (Math.floor(y) * canvas.width + x) * 4;
      return data.subarray(offset, offset + 3);
    };
    // Full-width brackets have a wide side bearing. Measure painted text rather
    // than the start of its CSS box so this also catches misaligned Chinese titles.
    const titleInk = new Map(geometry.map(row => {
      const middle = Math.floor((row.top + row.bottom) / 2);
      const start = Math.max(Math.floor(row.text), Math.ceil((row.arrow ?? 0) + 1));
      for (let x = start; x < row.text + 17; x++) {
        for (let y = middle - 9; y <= middle + 9; y++) {
          if (Math.max(...pixel(x, y)) < 175) return [row.id, x];
        }
      }
      throw new Error('Missing title ink for task ' + row.id);
    }));
    // Locate the rendered branch in the empty upper half of a first-level row.
    const siblings = geometry.filter(row => row.parent === geometry[0].id);
    const first = siblings[0], last = siblings.at(-1);
    const y = Math.floor(first.top + 6);
    let x = Math.ceil(first.left);
    for (; x < first.text; x++) {
      const [r, g, b] = pixel(x, y);
      if (b > r + 55 && g > r + 15) break;
    }
    if (x >= first.text) throw new Error('Missing first-level branch line');
    const ink = pixel(x, y);
    const matches = (x, y) => pixel(x, y).every((v, i) => Math.abs(v - ink[i]) < 30);
    const alignments = geometry.filter(row => row.parent).map(row => {
      const y = Math.floor(row.top + 6);
      for (let x = titleInk.get(row.id) - 1; x >= row.left; x--) {
        if (matches(x, y)) return { id: row.id, line: x, parentInk: titleInk.get(row.parent) };
      }
      throw new Error('Missing incoming line for task ' + row.id);
    });
    let firstGap = null, consecutiveMissing = 0;
    for (let rowY = y; rowY < (last.top + last.bottom) / 2 - 8; rowY++) {
      consecutiveMissing = matches(x, rowY) ? 0 : consecutiveMissing + 1;
      if (consecutiveMissing > 1) { firstGap = rowY; break; }
    }
    let endsAtLastSibling = true;
    for (let y = Math.ceil((last.top + last.bottom) / 2 + 6); y < geometry.at(-1).bottom - 1; y++) {
      if (matches(x, y)) { endsAtLastSibling = false; break; }
    }
    const toggles = geometry.filter(row => row.arrow != null).map(row => {
      const mid = Math.round((row.top + row.bottom) / 2);
      let armEnd = x;
      for (let rowY = mid - 2; rowY <= mid + 2; rowY++) {
        for (let col = x; col < row.text; col++) {
          if (matches(col, rowY)) armEnd = Math.max(col, armEnd);
        }
      }
      return { id: row.id, armEnd: row.parent ? armEnd : null, arrow: row.arrow, text: titleInk.get(row.id) };
    });
    return { firstGap, endsAtLastSibling, toggles, alignments };
  }, { base64: png.toString('base64'), geometry });
  assert.equal(result.firstGap, null, 'An ancestor trunk must continue across expanded descendant rows');
  assert.ok(result.endsAtLastSibling, 'The trunk must stop at the last sibling');
  for (const { id, line, parentInk } of result.alignments) {
    assert.ok(Math.abs(line - parentInk) <= 2, 'Task ' + id + ' line at ' + line + ' must align with parent first glyph at ' + parentInk);
  }
  for (const { id, armEnd, arrow, text } of result.toggles) {
    assert.ok(armEnd === null || armEnd < arrow, 'Task ' + id + ' disclosure must follow its branch');
    assert.ok(text - arrow >= 1 && text - arrow <= 10, 'Task ' + id + ' disclosure-to-title gap: ' + (text - arrow) + 'px');
  }
}

(async () => {
  const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'chrome', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 2560, height: 1271 } });
    const user = { id: 1, username: 'tester', company_role: 'admin', status: 'active' };
    const tasks = [
      [100000, 0, '【引导】-接入新手引导功能'], [100004, 100000, '【策划】-功能设计'],
      [100003, 100000, '【服务器】-功能接入'], [100005, 100003, '联调'], [100007, 100005, '验收'],
      [100002, 100000, '【客户端】-功能制作'], [100006, 100002, '联调'], [100001, 100000, '【2D】-效果图'],
    ].map(([id, parent_task_id, title]) => ({ id, parent_task_id, title, project_id: 1, task_list_id: 8, task_group_id: 1, created_by: 1, status: 'new', priority: 'P2' }));
    const taskLists = [{ id: 7, name: '版本' }, { id: 8, parent_id: 7, name: '测试计划' }]
      .map(list => ({ ...list, project_id: 1, created_by: 1 }));
    const groups = [{ id: 1, project_id: 1, task_list_id: 8, created_by: 1, name: '待开始' }];
    await page.addInitScript(user => Object.assign(localStorage, {
      token: 'fixture', user: JSON.stringify(user), activeProjectId: '1', activeView: 'tasks',
    }), user);
    const disclosures = new Map();
    await page.route('http://tree.test/**', route => {
      const pathname = new URL(route.request().url()).pathname;
      if (pathname.endsWith('/task-disclosures')) {
        if (route.request().method() === 'PUT') {
          const entry = route.request().postDataJSON();
          const key = [entry.kind, entry.list_id, entry.item_id].join(':');
          if (entry.expanded) disclosures.set(key, entry);
          else disclosures.delete(key);
          return route.fulfill({status:204});
        }
        return route.fulfill({json:{expanded:[...disclosures.values()]}});
      }
      if (pathname.startsWith('/api/')) return route.fulfill({ json: {
        user, token: 'fixture', users: [user], projects: [{ id: 1, name: '测试项目', owner_id: 1 }], members: [user], tasks,
        bugs: [], task_lists: taskLists, task_groups: groups, modules: [], versions: [], field_configurations: [], activity_logs: [], notifications: [],
        permissions: [], test_cases: [], test_runs: [],
      } });
      return route.fulfill({ path: path.join(__dirname, '..', pathname === '/' ? 'index.html' : pathname) });
    });
    await page.goto('http://tree.test/');
    await page.locator('[data-task-center-filter="all"]').click();
    const toggle = id => page.locator('[data-task-tree-toggle][data-task-id="' + id + '"]');
    async function expandTree() {
      const closedGroup = page.locator('[data-task-group-toggle="1"][aria-expanded="false"]');
      if (await closedGroup.count()) await closedGroup.click();
      for (const id of [100000, 100003, 100005, 100002]) {
        await toggle(id).waitFor();
        if (await toggle(id).getAttribute('aria-expanded') !== 'true') await toggle(id).click();
      }
      await page.mouse.move(1, 1);
    }
    await expandTree();
    const all = tasks.map(task => task.id);
    await checkTree(page, all, process.env.TASK_TREE_SCREENSHOT);
    await toggle(100003).click();
    await page.locator('#taskRows tr[data-task-id="100005"]').waitFor({ state: 'detached' });
    await checkTree(page, all.filter(id => ![100005, 100007].includes(id)));
    await toggle(100003).press('Enter');
    await page.locator('#taskRows tr[data-task-id="100005"]').waitFor();
    await checkTree(page, all);
    await page.locator('button.task-tree-item[data-task-list-id="8"]').click();
    const group = page.locator('[data-task-group-toggle="1"]');
    await group.waitFor();
    assert.equal(await group.getAttribute('aria-expanded'), 'false');
    await group.click();
    await expandTree();
    await checkTree(page, all);
    // When an expanded parent becomes the final sibling, its descendants no
    // longer carry the ancestor trunk; only their own branch is visible.
    tasks.pop();
    await page.reload();
    await expandTree();
    await checkTree(page, all.slice(0, -1));
    console.log('PASS compact task disclosures and parent-glyph alignment at each level, grouped and ungrouped views, continuous sibling trunks and nested collapse/reopen.');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
