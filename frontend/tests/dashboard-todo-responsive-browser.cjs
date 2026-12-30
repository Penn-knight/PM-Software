const assert = require('node:assert/strict');
const path = require('node:path');
const {chromium} = require('playwright');

const common = {project_id:1, created_by:1, assignee_id:1, status:'new', priority:'P1'};
const task = {...common, id:100016, title:'【抓包】抓包文档', due_date:'2020-12-15'};
const bug = {...common, id:100027, title:'【技能】战斗释放技能时第一次攻击能触发连击，连续释放多次技能时只触发一次连击，返回城镇后再次进入副本也会出现相同的问题', severity:'major', priority:'P0', due_date:'2020-12-22'};
const review = {...common, id:3, title:'VerifyLoginWithASessionTokenThatExceedsTheWidthOfTheTitleColumnWithoutSpaces'.repeat(2),
  status:'pending_review', case_code:'TC-RELEASE-2026-STATUS-VALIDATION-123456'};
const stage = '待项目负责人和测试负责人联合确认';
const customStatus = '等待版本发布前最终验收';
const customPriority = '特殊紧急事项';
const user = {id:1, username:'tester', company_role:'admin', status:'active'};
const fixture = {
  user, token:'fixture', projects:[{id:1,name:'测试项目',owner_id:1}], users:[user], members:[],
  tasks:[
    task,
    {...task,id:100017,title:'确认下一版验收标准',task_list_id:1,task_group_id:11,due_date:'2020-12-16T15:30:00Z'},
    {...task,id:100018,title:'发布前复核',priority:'P2',status:'in_progress',due_date:'2020-12-18'},
  ],
  bugs:[bug], test_cases:[review], task_groups:[{project_id:1,task_list_id:1,id:11,name:stage}], bug_groups:[],
  task_lists:[], permissions:[], modules:[], versions:[], test_runs:[], activity_logs:[], notifications:[],
  field_configurations:[
    {target:'task',field_key:'status',version:1,options:[{id:'in_progress',label:customStatus,active:true}]},
    {target:'task',field_key:'priority',version:1,options:[{id:'P2',label:customPriority,active:true}]},
  ],
};

async function openTodo(page) {
  await page.addInitScript(user => {
    localStorage.setItem('token','fixture');
    localStorage.setItem('user',JSON.stringify(user));
    localStorage.setItem('activeProjectId','1');
    localStorage.setItem('activeView','dashboard');
  },user);
  await page.route('**/*', async route => {
    const {origin,pathname} = new URL(route.request().url());
    if (origin !== 'http://todo.test') return route.abort();
    if (pathname.endsWith('/dashboard-layout')) return route.fulfill({json:{version:0,cards:null,can_edit:false}});
    if (pathname.startsWith('/api/')) return route.fulfill({json:fixture});
    return route.fulfill({path:path.join(__dirname,'..',pathname==='/'?'index.html':pathname)});
  });
  await page.goto('http://todo.test/');
  await page.locator('[data-dashboard-widget-tab="work"]').click();
  await page.locator('#dashboardTodo .todo-table').getByText(customStatus,{exact:true}).waitFor({timeout:5000});
  await page.waitForLoadState('networkidle');
}

async function inspect(page, width, fit = true) {
  await page.setViewportSize({width,height:1267});
  const layout = await page.locator('#dashboardTodo .todo-table').evaluate(async table => {
    await document.fonts.ready;
    // Resizing and toggling the rail change the shell's grid tracks with a transition.
    await new Promise(resolve => requestAnimationFrame(resolve));
    await Promise.allSettled(document.querySelector('.app-shell').getAnimations().map(a => a.finished));
    const wrapper = table.closest('.todo-table-wrap');
    const issues = [];
    for (const row of table.rows) {
      for (const cell of row.cells) {
        const box = cell.getBoundingClientRect();
        const tag = 'row ' + row.rowIndex + ', col ' + cell.cellIndex;
        // Check actual glyph positions as well as element boxes. A fixed-width
        // button can fit its cell while its non-wrapping text paints over the next.
        const range = document.createRange();
        range.selectNodeContents(cell);
        const fragments = Array.from(range.getClientRects());
        if (!fragments.length || fragments.some(r => r.left < box.left - 1 || r.right > box.right + 1 ||
            r.top < box.top - 1 || r.bottom > box.bottom + 1)) issues.push(tag + ' out of bounds');
        for (const el of [cell, ...cell.querySelectorAll('button,span')]) {
          if (el.clientWidth && (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1))
            issues.push(tag + ' content clipped: ' + (el.className || el.tagName));
        }
      }
    }
    for (const label of document.querySelectorAll('#dashboardTodo .todo-stats button > span')) {
      if (label.scrollWidth > label.clientWidth + 1) issues.push('clipped filter: ' + label.textContent);
    }
    const {left,right,top} = wrapper.getBoundingClientRect();
    if (top < 0 || top >= innerHeight) issues.push('selected todo table not in view');
    const columns = Array.from(table.rows[0].cells, cell => cell.offsetWidth);
    return {issues, columns, left, right, documentWidth:document.documentElement.scrollWidth, rail:document.querySelector('#primaryRail').offsetWidth,
      visible:wrapper.clientWidth, total:wrapper.scrollWidth, overflow:getComputedStyle(wrapper).overflowX};
  });
  assert.deepEqual(layout.issues,[],JSON.stringify({width,...layout}));
  assert(layout.documentWidth <= width + 1, 'page overflow: ' + JSON.stringify({width,...layout}));
  assert(layout.visible > 0 && layout.left >= -1 && layout.right <= width + 1,
    'the table wrapper must stay in the viewport at ' + width);
  if (fit) {
    assert(layout.total <= layout.visible + 1, 'unexpected horizontal scroll: ' + JSON.stringify(layout));
    assert(layout.columns[2] >= 2 * layout.columns[0], 'title too narrow: ' + JSON.stringify(layout));
  } else if (layout.total > layout.visible) {
    assert.match(layout.overflow,/auto|scroll/);
  }
  return layout;
}

(async () => {
  const browser = await chromium.launch({channel:process.env.PLAYWRIGHT_CHANNEL || 'chrome',headless:true});
  try {
    const page = await browser.newPage({viewport:{width:1263,height:1267}});
    const errors = [];
    page.on('pageerror', error=>errors.push(error.message));
    await openTodo(page);
    const table = page.locator('#dashboardTodo .todo-table');
    const text = await table.innerText();
    for (const value of [task.title, bug.title, review.title, review.case_code, stage, customStatus, customPriority, '2020-12-15', '紧急'])
      assert(text.includes(value),'missing text: ' + value);
    assert.doesNotMatch(text, /已逾期/);
    const overdue = page.locator('#dashboardTodo [data-todo-bucket="overdue"]');
    assert.match(await overdue.innerText(), /已逾期/);
    assert.equal(await overdue.locator('strong').innerText(), '4');
    const redDates = table.locator('td.todo-overdue');
    assert.equal(await redDates.count(), 4);
    assert.deepEqual((await redDates.allTextContents()).sort(), ['2020-12-15', '2020-12-16 15:30:00', '2020-12-18', '2020-12-22']);
    assert.ok(await redDates.evaluateAll(cells => {
      const probe = document.createElement('span');
      probe.style.color = 'var(--ui-danger)';
      document.body.append(probe);
      const red = getComputedStyle(probe).color;
      probe.remove();
      return cells.every(cell => getComputedStyle(cell).color === red);
    }), 'overdue dates should use the danger text color');

    await page.screenshot({path:'.cache/todo-responsive-after.png'});
    const original = await inspect(page,1263);
    console.log('1263px viewport',original.visible,'px visible /',original.total,'px total, column widths:',original.columns);
    await table.locator('[data-todo-sort="priority"]').click();
    assert.equal(await table.locator('th[aria-sort="ascending"] button').getAttribute('data-todo-sort'),'priority');
    await table.locator('[data-todo-sort="due"]').click();
    assert.equal(await table.locator('th[aria-sort="ascending"] button').getAttribute('data-todo-sort'),'due');

    const wide = await inspect(page,1920);
    assert(wide.rail > original.rail,'wider window should show expanded navigation');
    await inspect(page,1280);
    await page.locator('#navToggleButton').click();
    const collapsed = await inspect(page,1280);
    assert(collapsed.rail < wide.rail,'sidebar should collapse');
    await inspect(page,1024);
    await inspect(page,860);
    await inspect(page,600,false);
    await inspect(page,393,false);
    await inspect(page,1263);
    console.log('PASS todo table: long titles, codes, statuses, priorities and due dates, sort controls, resizing and both sidebar widths');
    assert.deepEqual(errors,[]);
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
