const { chromium } = require('playwright');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');

(async () => {
  const root = path.resolve(__dirname, '..');
  const source = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  const helpers = source.slice(source.indexOf('var tableRowExtensionObservers;'), source.indexOf('function setBugTableRowExtensionHover'));
  const keys = [...fs.readFileSync(path.join(root, 'index.html'), 'utf8').matchAll(/data-global-column-resize-table="([^"]+)"/g)].map(match => match[1]);
  const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || 'msedge', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1400, height: 1000 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.setContent('<body class="ui-a-theme"><div class="table-wrap"><table><thead><tr><th>标题</th><th>状态</th></tr></thead><tbody><tr><td>短内容</td><td>新建</td></tr><tr><td>可换行的长内容</td><td>进行中</td></tr></tbody></table></div></body>');
    for (const file of ['styles.css', 'styles-v2.css', 'styles-ui-system.css', 'styles-mac-colors.css']) await page.addStyleTag({ content: fs.readFileSync(path.join(root, file), 'utf8') });
    await page.addStyleTag({ content: '.table-wrap { width:900px!important; padding:0!important; border:0!important; overflow:auto!important; } table { width:600px!important; min-width:0!important; border-collapse:collapse!important; } th,td { height:42px; border-bottom:1px solid #e0e7f0!important; }' });
    await page.evaluate(helpers => {
      window.$ = (selector, root = document) => root.querySelector(selector);
      window.$$ = (selector, root = document) => [...root.querySelectorAll(selector)];
      (0, eval)(helpers);
    }, helpers);
    const verify = async () => {
      await page.waitForFunction(() => {
        const wrap = document.querySelector('.table-wrap'), layer = wrap.querySelector('.bug-table-row-line-extensions');
        if (!layer) return false;
        const rect = wrap.getBoundingClientRect(), line = layer.getBoundingClientRect();
        return Math.abs(line.right - rect.left - wrap.clientWidth) < 1
          && [...wrap.querySelectorAll('tbody > tr')].every((row, index) => layer.children[index]
            && Math.abs(row.getBoundingClientRect().bottom - layer.children[index].getBoundingClientRect().bottom) <= 1);
      });
      const result = await page.evaluate(() => {
        const table = document.querySelector('table'), wrap = table.parentElement, layer = wrap.querySelector('.bug-table-row-line-extensions');
        return {
          width: layer.getBoundingClientRect().width,
          rows: [...table.tBodies[0].rows].map((row, i) => {
            const line = layer.children[i];
            return { delta: Math.abs(row.getBoundingClientRect().bottom - line.getBoundingClientRect().bottom), border: getComputedStyle(line).borderBottomWidth, style: getComputedStyle(line).borderBottomStyle };
          }),
          header: getComputedStyle(layer, '::before').borderBottomWidth,
          overflow: wrap.scrollWidth > wrap.clientWidth,
        };
      });
      assert(result.width > 0);
      assert(result.rows.every(row => row.delta <= 1 && row.border === '1px' && row.style === 'solid'), JSON.stringify(result));
      assert.equal(result.header, '1px');
      assert.equal(result.overflow, false);
    };
    for (const key of keys) {
      await page.evaluate(key => {
        const table = document.querySelector('table');
        table.dataset.globalColumnResizeTable = key;
        table.id = key === 'bugs' ? 'bugTable' : key === 'tasks' ? 'taskTable' : '';
        document.body.dataset.activeView = key === 'bugs' ? 'bugs' : key === 'tasks' ? 'tasks' : key === 'projects' ? 'projects' : 'testcases';
        synchronizeBugTableRowLineExtensions(table);
      }, key);
      await verify();
    }
    // Container changes do not dispatch a window resize event (e.g. rail collapse).
    await page.evaluate(() => document.querySelector('.table-wrap').style.setProperty('width', '1100px', 'important'));
    await verify();
    await page.evaluate(() => document.querySelector('tbody td').style.height = '120px');
    await verify();
    await page.evaluate(() => document.querySelector('.table-wrap').style.setProperty('width', '400px', 'important'));
    await page.waitForFunction(() => document.querySelector('.bug-table-row-line-extensions').getBoundingClientRect().width === 0);
    // A narrow strip can remain between the last column and the scrollbar.
    // Its header fill and bottom rule must stay aligned with the sticky thead.
    await page.evaluate(() => {
      const table = document.querySelector('table'), wrap = table.parentElement;
      document.body.dataset.activeView = 'testcases';
      table.dataset.globalColumnResizeTable = 'case-review-v3';
      wrap.style.setProperty('width', '625px', 'important');
      wrap.style.setProperty('max-height', '160px', 'important');
      for (let i = 0; i < 15; i++) table.tBodies[0].append(table.rows[1].cloneNode(true));
      synchronizeBugTableRowLineExtensions(table);
    });
    await verify();
    const clip = await page.evaluate(() => {
      const rect = document.querySelector('thead').getBoundingClientRect();
      return { x: Math.ceil(rect.right) + 1, y: Math.ceil(rect.top), width: 4, height: Math.floor(rect.height) };
    });
    const headerEnd = await page.screenshot({ clip });
    for (const offset of [8, 100, 10000]) {
      await page.locator('.table-wrap').evaluate((wrap, top) => { wrap.scrollTop = top; }, offset);
      assert.ok(await page.locator('.table-wrap').evaluate(wrap => wrap.scrollTop > 0));
      assert.ok(headerEnd.equals(await page.screenshot({ clip })), 'header extension moved during vertical scroll');
    }
    // Match the app's stylesheet order so the group and extension use the same theme tokens.
    for (const file of ['mac-interface.css', 'account-theme.css']) {
      await page.addStyleTag({ content: fs.readFileSync(path.join(root, file), 'utf8') });
    }
    for (const [view, rowClass] of [['tasks', 'task-group-heading-row'], ['bugs', 'bug-group-row']]) {
      await page.evaluate(({view, rowClass}) => {
        const table = document.querySelector('table');
        document.body.dataset.activeView = view;
        table.dataset.globalColumnResizeTable = view;
        table.id = view === 'tasks' ? 'taskTable' : 'bugTable';
        table.parentElement.style.setProperty('width', '1100px', 'important');
        table.tBodies[0].innerHTML = '<tr><th colspan="2">待开始</th></tr><tr><td>任务</td><td>新建</td></tr>';
        table.tBodies[0].rows[0].className = rowClass;
        synchronizeBugTableRowLineExtensions(table);
      }, {view, rowClass});
      for (const appearance of ['light', 'dark']) {
        const colors = await page.evaluate(appearance => {
          document.body.dataset.appearance = appearance;
          const layer = document.querySelector('.bug-table-row-line-extensions');
          return {
            cell: getComputedStyle(document.querySelector('tbody th')).backgroundColor,
            group: getComputedStyle(layer.children[0]).backgroundColor,
            detail: getComputedStyle(layer.children[1]).backgroundColor,
          };
        }, appearance);
        assert.equal(colors.group, colors.cell, view + ' ' + appearance);
        assert.notEqual(colors.group, colors.detail);
      }
      await verify();
    }
    assert.deepEqual(errors, []);
    console.log(`PASS: ${keys.length} registered tables continue header/row lines; container resizing and row-height changes update them; overflow has no spare extension.`);
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
