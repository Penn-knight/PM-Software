const fs = require('fs');
const path = require('path');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch({channel:'chrome', headless:true});
  try {
    const page = await browser.newPage({viewport:{width:1600,height:1000}});
    const user = {id:1,username:'admin',display_name:'测试管理员',company_role:'admin',status:'active'};
    let slow = false;
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(user => {
      if (!localStorage.getItem('token')) {
        localStorage.setItem('token','fixture');localStorage.setItem('user',JSON.stringify(user));
        localStorage.setItem('activeProjectId','1');localStorage.setItem('activeView','dashboard');
      }
    },user);
    await page.route('https://**',route=>route.abort());
    await page.route('http://startup.test/**',async route=>{
      const pathname=new URL(route.request().url()).pathname;
      if(pathname.startsWith('/api/')) {
        if(slow)await new Promise(r=>setTimeout(r,1800));
        if(pathname.endsWith('/dashboard-layout')) return route.fulfill({json:{version:0,cards:null,can_edit:true}});
        const data={user,token:'fixture',projects:[{id:1,name:'启动性能项目',owner_id:1}],users:[user],members:[{user_id:1}],tasks:[{id:1,title:'刷新验证任务',project_id:1,status:'new',priority:'P2',created_by:1,assignee_id:1}],bugs:[{id:2,title:'刷新验证缺陷',project_id:1,status:'new',priority:'P2',severity:'major',created_by:1,assignee_id:1}],task_lists:[],permissions:[],modules:[],versions:[],test_cases:[],test_runs:[],activity_logs:[],notifications:[],field_configurations:[]};
        return route.fulfill({contentType:'application/json',body:JSON.stringify(data)});
      }
      const file=path.join(process.cwd(),'frontend',pathname==='/'?'index.html':pathname);
      return route.fulfill({contentType:({'.html':'text/html','.js':'application/javascript','.mjs':'application/javascript','.css':'text/css','.svg':'image/svg+xml'})[path.extname(file)]||'text/plain',body:fs.readFileSync(file)});
    });

    const measure=async selector=>page.locator(selector).evaluate(el=>{
      const r=el.getBoundingClientRect(),style=getComputedStyle(el);
      return {top:r.top,height:r.height,padding:style.padding};
    });
    await page.goto('http://startup.test/');
    await page.locator('.instrument-metrics').first().waitFor();
    await page.waitForFunction(()=>localStorage.getItem('workspace-bootstrap:1:1:v3'));
    await page.locator('#projectInstrument:not([aria-busy]) [data-card-type="risk"]').waitFor();
    assert.equal(await page.getByRole('button',{name:'添加卡片',exact:true}).count(),0);
    const waitForRailWidth = width => page.waitForFunction(expected => document.querySelector('#primaryRail').getBoundingClientRect().width === expected, width);
    async function checkRailDivider(width) {
      await waitForRailWidth(width);
      const rail = await page.locator('#primaryRail').boundingBox();
      const logo = await page.locator('#globalProjectSwitcher').boundingBox();
      const border = await page.locator('#primaryRail').evaluate(el => parseFloat(getComputedStyle(el).borderRightWidth));
      assert.equal(logo.x + logo.width, rail.x + rail.width - border);
      // Each themed surface can tint its divider differently. Check that
      // the two bottom edges meet at the actual one-pixel rail border.
      const header = await page.locator('.side-panel .side-brand').boundingBox();
      assert.equal(header.x,rail.x+rail.width);
      assert.ok(Math.abs(logo.y+logo.height-header.y-header.height)<=1,'header and switcher dividers align');
    }
    await page.locator('#navToggleButton').click();
    await checkRailDivider(72);
    await page.locator('#navToggleButton').click();
    await checkRailDivider(220);
    await page.setViewportSize({width:1200,height:1000});
    await checkRailDivider(72);
    await page.setViewportSize({width:1600,height:1000});
    await waitForRailWidth(220);
    const navigationBox = selector => page.locator(selector).evaluate(el => {
      const box = el.getBoundingClientRect(), icon = el.querySelector('.menu-icon').getBoundingClientRect();
      return {left:box.left, width:box.width, height:box.height, iconInset:icon.left-box.left, radius:getComputedStyle(el).borderRadius};
    });
    const dashboardRow = await navigationBox('[data-dashboard-widget-tab="instrument"]');
    const cardStyle = selector => page.locator(selector).first().evaluate(el => {
      const css = getComputedStyle(el);
      return [css.height,css.borderRadius,css.padding,css.backgroundColor,getComputedStyle(el,'::after').content];
    });
    const metricCard = await cardStyle('.instrument-metric-card');
    assert.deepEqual(metricCard.slice(0,3),['104px','10px','14px 16px'],'default metric geometry matches the existing dashboard theme');
    assert.equal(metricCard[4],'none','read-only metrics have no chevron');
    await page.locator('[data-dashboard-widget-tab="work"]').click();
    const todoCard = await cardStyle('.todo-stats button');
    assert.equal(todoCard[3],metricCard[3],'both card types retain the current surface');
    assert.notEqual(todoCard[4],'none','interactive to-do cards retain their chevron');
    await page.locator('[data-todo-bucket="overdue"]').click();
    assert.match(await page.locator('#todoDetailHeading').innerText(),/已逾期/);
    assert(await page.locator('#todoDetailHeading').evaluate(el => document.activeElement === el));
    await page.locator('[data-dashboard-widget-tab="instrument"]').click();
    for (const [view,attribute] of [['tasks','data-task-center-filter'],['bugs','data-bug-center-filter']]) {
      await page.locator(`.rail-item[data-view="${view}"]`).click();
      for (const key of ['all','responsible','created','following','completed','activity']) {
        assert.deepEqual(await navigationBox(`[${attribute}="${key}"]`),dashboardRow,view+' '+key);
      }
    }
    await page.locator('.rail-item[data-view="projects"]').click();
    const reference=await measure('#projectsView .panel-head');
    await page.locator('.rail-item[data-view="dashboard"]').click();
    assert.deepEqual(await measure('.instrument-heading'),reference);
    // Hold requests long enough to observe the first uncached loading frame.
    await page.evaluate(()=>sessionStorage.clear());
    slow=true;
    await page.reload({waitUntil:'domcontentloaded'});
    await page.locator('.instrument-heading').waitFor();
    assert.deepEqual(await measure('.instrument-heading'),reference);
    assert.equal(await page.locator('#projectInstrument .panel-head').count(),0);
    await page.evaluate(()=>window.originalHeading=document.querySelector('.instrument-heading'));
    await page.locator('#projectInstrument[aria-busy="true"]').waitFor();
    await page.locator('.instrument-metrics').first().waitFor();
    assert.deepEqual(await measure('.instrument-heading'),reference);
    assert(await page.evaluate(()=>window.originalHeading===document.querySelector('.instrument-heading')));
    // A cached reload and subsequent background update retain the same frame.
    await page.reload({waitUntil:'domcontentloaded'});
    await page.locator('.instrument-metrics').first().waitFor();
    assert.deepEqual(await measure('.instrument-heading'),reference);
    await page.evaluate(()=>window.originalHeading=document.querySelector('.instrument-heading'));
    await page.locator('#projectInstrument:not([aria-busy]) [data-card-type="risk"]').waitFor();
    assert.equal(await page.locator('[data-instrument-add]').count(),0);
    await page.locator('[data-dashboard-widget-tab="instrument"]').click();
    await page.locator('#projectInstrument[aria-busy="true"]').waitFor();
    assert.deepEqual(await measure('.instrument-heading'),reference);
    await page.locator('#projectInstrument:not([aria-busy]) [data-card-type="risk"]').waitFor();
    assert(await page.evaluate(()=>window.originalHeading===document.querySelector('.instrument-heading')));
    await page.locator('.instrument-metric-card').first().click();
    assert(await page.evaluate(()=>window.originalHeading===document.querySelector('.instrument-heading')));
    assert.equal(await page.locator('dialog[data-instrument-drilldown][open]').count(),0);
    for(const tab of ['work','notifications','reports','instrument']) {
      await page.locator(`[data-dashboard-widget-tab="${tab}"]`).click();
      assert.deepEqual(await measure(`[gs-id="${tab}"] .panel-head`),reference);
    }
    for(const width of [2560,1440]){
      await page.setViewportSize({width,height:1000});
      const instrument=await measure('.instrument-heading');
      await page.locator('.rail-item[data-view="projects"]').click();
      assert.deepEqual(instrument,await measure('#projectsView .panel-head'));
      await page.locator('.rail-item[data-view="dashboard"]').click();
    }
    // Observe every painted frame, not only the settled layout after a click.
    slow=false;
    // A long dashboard must actually overflow, and smooth scrolling must have
    // time to finish; a height-only/immediate assertion misses the lost padding.
    await page.setViewportSize({width:1254,height:884});
    await page.addStyleTag({content:':is(#projectInstrument,#dashboardTodo > [data-todo-content],#instrumentActivity,.dashboard-report-body)::after { content:""; display:block; height:1600px; flex:none; }'});
    for (const [tab, selector] of Object.entries({instrument:'#projectInstrument',work:'#dashboardTodo > [data-todo-content]',notifications:'#instrumentActivity',reports:'.dashboard-report-body'})) {
      await page.locator(`[data-dashboard-widget-tab="${tab}"]`).click();
      const bar = `[gs-id="${tab}"] .panel-head`;
      const before = await measure(bar);
      const body = page.locator(selector);
      await body.hover({position:{x:3,y:8}});
      await page.mouse.wheel(0,480);
      await page.waitForFunction(s => document.querySelector(s)?.scrollTop > 100,selector,{timeout:4000}).catch(async () => {
        assert.fail(tab+' did not scroll '+JSON.stringify(await body.evaluate(el => ({
          top:el.scrollTop, height:el.clientHeight, content:el.scrollHeight, overflow:getComputedStyle(el).overflowY,
        }))));
      });
      assert.deepEqual(await measure(bar),before);
      assert.equal(await page.locator('.content-area').evaluate(el=>el.scrollTop),0);
    }
    await page.locator('[data-dashboard-widget-tab="work"]').click();
    await page.locator('[data-dashboard-widget-tab="instrument"]').click();
    await page.evaluate(()=>new Promise(resolve=>{let frames=30;const tick=()=>--frames?requestAnimationFrame(tick):resolve();requestAnimationFrame(tick);}));
    assert.equal(await page.locator('.content-area').evaluate(el=>el.scrollTop),0,'tab return must retain the content frame padding');
    assert.deepEqual(await measure('.instrument-heading'),reference);
    await page.evaluate(()=>{
      window.headingFrameHeights=[];
      window.headingFrameTops=[];
      window.observeHeading=true;
      const sample=()=>{
        const heading=document.querySelector('.instrument-heading');
        if(heading?.getClientRects().length && document.body.dataset.activeView==='dashboard'){
          window.headingFrameHeights.push(heading.getBoundingClientRect().height);
          window.headingFrameTops.push(heading.getBoundingClientRect().top);
        }
        if(window.observeHeading)requestAnimationFrame(sample);
      };
      requestAnimationFrame(sample);
    });
    for(let round=0;round<3;round++){
      for(const tab of ['work','notifications','reports']){
        await page.locator(`[data-dashboard-widget-tab="${tab}"]`).click();
        await page.locator('[data-dashboard-widget-tab="instrument"]').click();
        assert.deepEqual(await measure('.instrument-heading'),reference);
      }
      for(const view of ['projects','tasks','bugs','settings']){
        await page.locator(`.rail-item[data-view="${view}"]`).click();
        await page.locator('.rail-item[data-view="dashboard"]').click();
        assert.deepEqual(await measure('.instrument-heading'),reference);
      }
    }
    const heights=await page.evaluate(()=>{window.observeHeading=false;return window.headingFrameHeights;});
    assert(heights.length>0);
    assert.deepEqual([...new Set(heights)],[reference.height]);
    assert.deepEqual(await page.evaluate(()=>[...new Set(window.headingFrameTops)]),[reference.top]);
    assert.deepEqual(errors,[]);
    console.log('PASS header matches Project Management during uncached/cached reload, refresh, metric clicks, tab changes and desktop resizing; original header DOM preserved');
  } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
