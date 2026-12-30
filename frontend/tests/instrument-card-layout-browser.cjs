const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const {chromium} = require('playwright');

const origin = 'http://instrument.test';
const desktop = {width:1680,height:1100};
const customName = '风险 <研发 & 测试>';
const savedCards = [
  {id:'original',type:'risk',x:0,y:0,w:3,h:2},
  {id:'renamed',type:'risk',title:customName,x:3,y:0,w:3,h:2},
  {id:'anchor',type:'open-bugs',x:9,y:0,w:3,h:2},
  {id:'left',type:'task-progress',x:0,y:4,w:6,h:5},
  {id:'right',type:'bug-trend',x:6,y:4,w:6,h:5},
  {id:'left-next',type:'case-summary',x:0,y:11,w:6,h:5},
  {id:'right-next',type:'bug-distribution',x:6,y:11,w:6,h:5},
  {id:'pie',type:'task-status-pie',x:0,y:16,w:6,h:5},
  {id:'area',type:'bug-trend-area',x:6,y:16,w:6,h:5},
  {id:'priority',type:'task-priority-bars',x:0,y:21,w:6,h:5},
  {id:'execution',type:'case-execution-columns',x:6,y:21,w:6,h:5},
  {id:'details',type:'risk-table',x:0,y:26,w:12,h:3},
];

async function openDashboard(browser, {user, layout, gate, riskCount}, requests, errors) {
  const page = await browser.newPage({viewport:desktop, reducedMotion:'reduce'});
  page.setDefaultTimeout(8000);
  page.on('pageerror',error => errors.push(error.message));
  await page.addInitScript(user => {
    localStorage.setItem('token','fixture');
    localStorage.setItem('user',JSON.stringify(user));
    localStorage.setItem('activeProjectId','1');
    localStorage.setItem('activeView','dashboard');
    localStorage.setItem('account-theme:'+user.id,'apple');
  },user);
  const tasks = [{id:1,project_id:1,title:'工作台卡片验收',priority:'P2',status:'new',assignee_id:1}];
  const bugs = Array.from({length:riskCount}, (_,i) => ({
    id:i+1,project_id:1,title:'工作台风险 '+(i+1),status:'new',priority:'P0',severity:'major',due_date:'2099-01-01',assignee_id:1,
  }));
  await page.route('**/*',async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== origin) return route.abort();
    const {pathname} = url;
    if (pathname.endsWith('/dashboard-layout')) {
      requests.push(request.method());
      if (gate) await gate.promise;
      return route.fulfill({json:layout});
    }
    if (pathname.startsWith('/api/')) {
      return route.fulfill({json:{
        user,token:'fixture',projects:[{id:1,name:'仪表台验收',owner_id:1}],users:[user],members:[{user_id:user.id}],
        tasks,bugs,test_cases:[],task_groups:[],bug_groups:[],task_lists:[],activity_logs:[],modules:[],versions:[],
        test_runs:[],notifications:[],field_configurations:[],
      }});
    }
    const file = path.join(__dirname,'..',pathname === '/' ? 'index.html' : pathname);
    return route.fulfill({body:await fs.readFile(file),contentType:({
      '.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.svg':'image/svg+xml',
    })[path.extname(file)] || 'application/octet-stream'});
  });
  await page.goto(origin);
  return page;
}

const slots = page => page.locator('#projectInstrument .instrument-card-slot');
const card = (page,type) => page.locator('#projectInstrument [data-card-type="'+type+'"]');
const ready = page => page.locator('#projectInstrument:not([aria-busy]) [data-card-type="task-progress"]').waitFor();
const geometry = page => slots(page).evaluateAll(items => items.map(item => {
  const {x,y} = item.parentElement.getBoundingClientRect();
  const box = item.querySelector('.instrument-card-body').getBoundingClientRect();
  return {id:item.dataset.cardId,x:box.x-x,y:box.y-y,w:box.width,h:box.height};
}));

async function verifyReadOnly(page) {
  await ready(page);
  assert.equal(await page.locator('[data-instrument-add], #btnManageCards, #manageDashboardModal, .instrument-card-picker').count(),0);
  assert.equal(await page.getByRole('button',{name:'添加卡片',exact:true}).count(),0);
  const controls = page.locator('#projectInstrument').locator([
    '[data-card-move]','[data-card-remove]','[data-metric-more]','[data-metric-rename]','.instrument-metric-menu',
    '.instrument-layout-frame','.ui-resizable-handle','.instrument-card-slot.is-selected','.instrument-card-canvas.is-editable',
  ].join(','));
  const initial = await geometry(page);
  const metric = card(page,'risk').first();
  await metric.hover();
  assert.equal(await controls.count(),0,'hover cannot reveal edit controls');
  await metric.locator('strong').click();
  assert.equal(await page.locator('dialog[data-instrument-drilldown][open]').count(),0);
  for (const key of ['ArrowRight','Shift+ArrowDown','Delete']) await page.keyboard.press(key);
  // Drag from the former move handle and resize corner on both card kinds.
  for (const target of [metric, card(page,'task-progress')]) {
    const box = await target.locator('.instrument-card-body').boundingBox();
    for (const [x,y] of [[box.x+box.width/2,box.y+6],[box.x+box.width-2,box.y+box.height-2]]) {
      await page.mouse.move(x,y);
      await page.mouse.down();
      await page.mouse.move(x+135,y+65,{steps:8});
      assert.equal(await controls.count(),0);
      await page.mouse.up();
    }
  }
  assert.deepEqual(await geometry(page),initial,'pointer and keyboard gestures cannot change the cards');
  assert.equal(await controls.count(),0);
}

async function drillDown(page, trigger) {
  await trigger.click();
  const detail = page.locator('dialog[data-instrument-drilldown][open]');
  await detail.getByRole('button',{name:'工作台卡片验收',exact:true}).waitFor();
  await detail.locator('[data-drilldown-close]').click();
}

(async () => {
  const browser = await chromium.launch({channel:'chrome',headless:true});
  const errors = [], requests = [];
  try {
    // A legacy server may still grant the owner edit permission.
    const user = {id:1,username:'owner',company_role:'admin',status:'active'};
    const owner = await openDashboard(browser,{
      user,
      layout:{version:0,cards:null,can_edit:true},riskCount:1,
    },requests,errors);
    await verifyReadOnly(owner);
    assert.equal(await owner.locator('body').getAttribute('data-appearance'),'light');
    assert.equal(await slots(owner).count(),13);
    const metrics = owner.locator('#projectInstrument .instrument-metric-card');
    assert.equal(await metrics.count(),8);
    assert.equal(await metrics.locator('button,a,[data-drill]').count(),0);
    const readsBeforeFilters = requests.length;
    const trend = card(owner,'bug-trend');
    await trend.locator('[data-range="7"]').click();
    assert.equal(await trend.locator('.instrument-trend-day').count(),7);
    const severity = card(owner,'bug-distribution').locator('[data-distribution-mode="severity"]');
    await severity.click();
    assert.equal(await severity.getAttribute('aria-pressed'),'true');
    assert.equal(requests.length,readsBeforeFilters,'chart filters are independent of the read-only layout');
    await drillDown(owner,card(owner,'task-progress').locator('[data-drill]').first());
    const details = card(owner,'risk-table');
    assert.deepEqual(await details.locator('tbody button').allTextContents(),['工作台风险 1']);
    const bottomGap = await details.evaluate(slot => slot.querySelector('.instrument-card').getBoundingClientRect().bottom
      - slot.querySelector('tbody tr:last-child').getBoundingClientRect().bottom);
    assert.ok(Math.abs(bottomGap) <= 2,'one-row table should fit its content');
    assert.ok(requests.length > 0);
    await owner.close();

    // A project that removed all its cards before editing was retired must remain usable.
    const empty = await openDashboard(browser,{
      user,layout:{version:6,cards:[],can_edit:false},riskCount:0,
    },requests,errors);
    await ready(empty);
    assert.equal(await slots(empty).count(),13);
    assert.equal(await card(empty,'risk-table').locator('.instrument-empty').innerText(),'暂无风险事项');
    await empty.close();

    const gate = Promise.withResolvers();
    const member = await openDashboard(browser,{
      user:{id:2,username:'member',company_role:'member',status:'active'},
      layout:{version:8,cards:savedCards,can_edit:false},riskCount:31,gate,
    },requests,errors);
    await member.waitForFunction(() => performance.getEntriesByType('resource').some(e => e.name.includes('/activity-logs?view=instrument')));
    assert.equal(await slots(member).count(),0,'do not flash default cards before the saved layout arrives');
    gate.resolve();
    await verifyReadOnly(member);
    assert.equal(await slots(member).count(),savedCards.length);
    assert.deepEqual(await card(member,'risk').locator('.instrument-metric-label').allInnerTexts(),['风险事项',customName]);
    assert.ok(await card(member,'task-status-pie').getByRole('img',{name:'任务总数 1'}).isVisible());
    assert.equal(await card(member,'bug-trend-area').locator('polygon').count(),2);
    assert.equal(await card(member,'case-execution-columns').locator('.instrument-columns button').count(),3);
    await drillDown(member,card(member,'task-priority-bars').getByRole('button',{name:'中：1项'}));

    const risks = card(member,'risk-table');
    assert.equal(await risks.locator('tbody tr').count(),30);
    const expanded = (await risks.boundingBox()).height;
    await risks.locator('[data-details-next]').click();
    assert.equal(await risks.locator('tbody tr').count(),1);
    await member.waitForFunction(height =>
      document.querySelector('[data-card-type="risk-table"]').getBoundingClientRect().height < height, expanded);
    await risks.locator('[data-details-prev]').click();
    assert.equal(await risks.locator('tbody tr').count(),30);
    await member.waitForFunction(height =>
      document.querySelector('[data-card-type="risk-table"]').getBoundingClientRect().height === height, expanded);

    const saved = await geometry(member);
    const byID = id => saved.find(card => card.id === id);
    for (const [upper,lower] of [['anchor','right'],['left','left-next'],['right','right-next']]) {
      const top = byID(upper);
      assert.equal(Math.round(byID(lower).y-top.y-top.h),2*58+12,'preserve two empty rows between saved cards');
    }
    await member.setViewportSize({width:560,height:840});
    await member.waitForFunction(() => {
      const canvas = document.querySelector('.instrument-card-canvas');
      return Array.from(canvas.children).every(slot => slot.clientWidth === canvas.clientWidth);
    });
    const stacked = await geometry(member);
    for (let i=1; i<stacked.length; i++) assert.ok(stacked[i].y >= stacked[i-1].y + stacked[i-1].h);
    const anchor = stacked.find(card => card.id === 'anchor');
    assert.equal(Math.round(stacked.find(card => card.id === 'left').y-anchor.y-anchor.h),2*58+12);
    await member.setViewportSize(desktop);
    await member.waitForFunction(() => document.querySelector('[data-card-id="anchor"]').getBoundingClientRect().left >
      document.querySelector('[data-card-id="original"]').getBoundingClientRect().right);
    assert.deepEqual(await geometry(member),saved,'desktop positions return after narrow-screen viewing');
    await member.reload();
    await ready(member);
    assert.deepEqual(await geometry(member),saved,'saved positions survive reload');
    assert.ok(requests.every(method => method === 'GET'),'layout requests: '+requests.join(', '));
    assert.deepEqual(errors,[]);
    console.log('PASS Chrome: read-only cards, legacy layouts, chart drilldown, risk table sizing and narrow screens.');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode=1; });
