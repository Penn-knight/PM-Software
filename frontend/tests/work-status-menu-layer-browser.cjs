const assert = require('node:assert/strict');
const path = require('node:path');
const {chromium} = require('playwright');

(async () => {
  const browser = await chromium.launch({channel:'msedge', headless:true});
  try {
    const page = await browser.newPage({viewport:{width:1600,height:760}});
    const user = {id:1, username:'tester', company_role:'admin', status:'active'};
    const tasks = Array.from({length:60}, (_, i) => ({
      id:101+i, project_id:1, title:'测试事项 ' + i, status:i%2 ? 'closed' : 'new', priority:'P2', assignee_id:1, created_by:1,
    }));
    const data = {user, token:'fixture', projects:[{id:1,name:'测试项目',owner_id:1}], users:[user],
      members:[{user_id:1,project_id:1}], tasks, bugs:tasks.map(task => ({...task,severity:'major'})),
      task_lists:[], bug_lists:[], field_configurations:[], activity_logs:[], notifications:[], permissions:[], modules:[], versions:[], test_cases:[]};
    await page.addInitScript(user => Object.assign(localStorage, {token:'fixture', user:JSON.stringify(user), activeProjectId:'1'}), user);
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin !== 'http://menus.test') return route.abort();
      if (url.pathname.startsWith('/api/')) return route.fulfill({json:data});
      return route.fulfill({path:path.join(__dirname,'..',url.pathname === '/' ? 'index.html' : url.pathname)});
    });
    await page.goto('http://menus.test/');
    for (const kind of ['task','bug']) {
      await page.locator('.rail-item[data-view="' + kind + 's"]').click();
      await page.locator('[data-' + kind + '-center-filter="all"]').click();
      const table = page.locator('#' + kind + 'Table');
      const trigger = page.locator('#' + kind + 'StatusMenuButton');
      const menu = page.locator('#' + kind + 'StatusMenu');
      const rows = table.locator('tbody tr[data-' + kind + '-id]');
      await rows.first().waitFor();
      const rowIDs = () => rows.evaluateAll((rows,attr) => rows.map(row => Number(row.getAttribute(attr))), 'data-' + kind + '-id');
      const initial = await rowIDs();
      const selections = ['all','open','completed','all'];
      for (const [index, scope] of selections.entries()) {
        if (index) {
          const scrolled = await table.evaluate(table => {
            const wrap = table.closest('.table-wrap');
            wrap.scrollTop = 160;
            return wrap.scrollTop;
          });
          assert.ok(scrolled >= 100, kind + ' table must be scrolled before choosing ' + scope);
        }
        await trigger.click();
        if (index === 0) {
          const order = await menu.getByRole('menuitemradio').evaluateAll((options,attribute) => options
            .sort((a,b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top)
            .map(option => option.getAttribute(attribute)), 'data-' + kind + '-status-scope');
          assert.deepEqual(order, ['all','open','completed']);
        }
        const option = menu.locator('[data-' + kind + '-status-scope="' + scope + '"]');
        await option.waitFor();
        const {x,y,hit} = await option.evaluate(el => {
          const rect = el.getBoundingClientRect();
          const x = rect.x + 20, y = rect.y + rect.height / 2;
          const target = document.elementFromPoint(x, y);
          return {x, y, hit:el.contains(target) ? 'option' : target?.outerHTML.slice(0,180)};
        });
        await page.mouse.click(x,y);
        assert.equal(hit, 'option', kind + '/' + scope + ' click reached ' + hit);
        await menu.waitFor({state:'hidden'});
        assert.equal(await option.getAttribute('aria-checked'), 'true');
        const visibleIDs = await rowIDs();
        if (scope === 'all') {
          assert.deepEqual(visibleIDs, initial, kind + ' all filter restores the original page');
          assert.equal(new Set(visibleIDs.map(id => (id-101)%2)).size, 2);
        } else {
          const parity = scope === 'open' ? 0 : 1;
          assert.ok(visibleIDs.length && visibleIDs.every(id => (id-101)%2 === parity), kind + ' should filter the visible items');
        }
      }
    }
    console.log('PASS task and defect status menu clicks above sticky table headers, before and after scrolling.');
  } finally {
    await browser.close();
  }
})().catch(error => {console.error(error);process.exitCode=1;});
