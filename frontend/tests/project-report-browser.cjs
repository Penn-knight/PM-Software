const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {chromium} = require('playwright');

(async () => {
  const browser = await chromium.launch({channel:process.env.BROWSER_CHANNEL || 'msedge',headless:true});
  try {
    const page = await browser.newPage({viewport:{width:1600,height:1000}});
    const errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    const user={id:1,username:'tester',company_role:'admin',status:'active'};
    let revision=1;
    const config=(target,key,options)=>({target,field_key:key,project_id:1,version:revision,options:options.map(([id,label],position)=>({id,label,position,active:true,color:'blue'}))});
    const report=()=>({project_id:1,total_work_items:8,open_work_items:8,summary:{tasks_total:5,bugs_total:3,
      task_status_distribution:{new:2,custom:3},bug_status_distribution:{in_progress:3},bug_severity_distribution:{major:2,custom_severity:1}},
      sections:[{key:'task_status',title:'任务状态分布',items:[{key:'new',label:'新建',count:2}]},
        {key:'bug_status',title:'BUG 状态分布',items:[{key:'in_progress',label:'处理中',count:3}]},
        {key:'bug_severity',title:'BUG 严重级别',items:[{key:'major',label:'一般',count:2}]},
        {key:'test_result',title:'测试执行结果',items:[{key:'passed',label:'通过',count:0,percent:0}]}]});
    await page.addInitScript(user=>{
      localStorage.setItem('token','fixture');localStorage.setItem('user',JSON.stringify(user));
      localStorage.setItem('activeProjectId','1');localStorage.setItem('activeView','dashboard');
    },user);
    await page.route('http://reports.test/**',async route=>{
      const pathname=new URL(route.request().url()).pathname;
      if(pathname.startsWith('/api/')) {
        if(pathname.endsWith('/field-configurations')) await new Promise(resolve=>setTimeout(resolve,250));
        const data={user,token:'fixture',projects:[{id:1,name:'报表验证',owner_id:1}],users:[user],members:[],tasks:[],bugs:[],task_lists:[],permissions:[],modules:[],versions:[],test_cases:[],test_runs:[],activity_logs:[],notifications:[],report:report(),
          field_configurations:[config('task','status',[['custom',`评审阶段${revision}`],['new','待处理'],['fixed','不应显示']]),
            config('bug','status',[['in_progress','进行中'],['ready_for_test','不应显示']]),
            config('bug','severity',[['custom_severity','特殊级别'],['major','普通问题']])]};
        if (revision === 2) {
          data.report.resolved_fields = true;
          data.report.sections[0].items = [{key:'group:21',label:'待上线',count:5,percent:100}];
          data.report.sections[2].items = [{key:'major',label:'普通问题',count:2,percent:66.7},{key:'custom_severity',label:'特殊级别',count:1,percent:33.3}];
          data.report.sections[3].items = [{key:'passed',label:'通过',count:3,percent:100}];
        }
        return route.fulfill({contentType:'application/json',body:JSON.stringify(data)});
      }
      const file=path.join(process.cwd(),'frontend',pathname==='/'?'index.html':pathname);
      return route.fulfill({contentType:({'.html':'text/html','.js':'application/javascript','.mjs':'application/javascript','.css':'text/css','.svg':'image/svg+xml'})[path.extname(file)]||'application/octet-stream',body:fs.readFileSync(file)});
    });
    await page.goto('http://reports.test/');
    await page.locator('[data-dashboard-widget-tab="reports"]').click();
    const cards=page.locator('#dashboardProjectReportSections .report-section');
    await cards.first().getByText('评审阶段1',{exact:true}).waitFor();
    assert.equal(await cards.count(),4);
    assert.equal(await page.locator('#dashboardProjectReportPassRate').innerText(),'—');
    const downloadEvent=page.waitForEvent('download');
    await page.getByRole('button',{name:'导出 CSV'}).click();
    const download=await downloadEvent;
    assert.equal(download.suggestedFilename(),'项目报表-1.csv');
    const csv=fs.readFileSync(await download.path(),'utf8');
    assert.match(csv,/"项目概览","工作项总数","8"/);
    assert.match(csv,/"任务状态分布","评审阶段1","3","60%"/);
    assert.deepEqual(await cards.first().locator('.report-bar-label span').allTextContents(),['评审阶段1','待处理']);
    assert.deepEqual(await cards.first().locator('.report-bar-label strong').allTextContents(),['3','2']);
    assert.deepEqual(await cards.first().locator('.report-bar-row small').allTextContents(),['60%','40%']);
    assert.equal(await cards.first().locator('.report-section-head > span').innerText(),'5');
    assert.deepEqual(await cards.nth(2).locator('.report-bar-label span').allTextContents(),['特殊级别','普通问题']);
    assert.equal(await cards.getByText('不应显示',{exact:true}).count(),0);
    const styles=await cards.evaluateAll(nodes=>nodes.map(node=>({border:getComputedStyle(node).borderWidth,radius:getComputedStyle(node).borderRadius,cardRadius:getComputedStyle(node).getPropertyValue('--ui-radius-card').trim(),background:getComputedStyle(node.firstElementChild).backgroundImage,height:node.getBoundingClientRect().height})));
    assert(styles.every(style=>style.border==='1px'&&style.radius===style.cardRadius&&style.background==='none'),JSON.stringify(styles));
    assert.equal(styles[0].height,styles[1].height);
    assert.equal(styles[2].height,styles[3].height);
    await page.emulateMedia({reducedMotion:'reduce',colorScheme:'light'});
    for (const mode of ['light','dark']) {
      if (mode==='dark') await page.locator('#appearanceToggle').click();
      const paints=await cards.first().evaluate(card=>[
        getComputedStyle(card).backgroundColor,
        getComputedStyle(card.querySelector('.report-section-head')).backgroundColor,
        getComputedStyle(card.querySelector('.report-bar-track')).backgroundColor,
        getComputedStyle(card.querySelector('.report-bar-track span')).backgroundColor
      ]);
      assert.deepEqual(paints,mode==='light'
        ? ['rgb(255, 255, 255)','rgb(255, 255, 255)','rgb(241, 244, 249)','rgb(37, 99, 235)']
        : ['rgb(17, 21, 31)','rgb(17, 21, 31)','rgb(6, 8, 12)','rgb(79, 134, 247)'],mode+' report colors');
    }
    await page.locator('#appearanceToggle').click();
    for (const width of [2560, 1266, 760]) {
      await page.setViewportSize({width,height:950});
      const offsets = await cards.locator('.report-bar-row').evaluateAll(rows => rows.map(row => {
        const label = row.querySelector('.report-bar-label').getBoundingClientRect();
        const track = row.querySelector('.report-bar-track').getBoundingClientRect();
        return {labelWidth:label.width, gap:track.left-label.right, trackWidth:track.width};
      }));
      assert(offsets.every(({labelWidth,gap,trackWidth}) => labelWidth < 120 && gap === 8 && trackWidth > 0));
    }
    revision=2;
    await page.setViewportSize({width:1600,height:1000});
    await page.locator('[data-dashboard-widget-tab="work"]').click();
    await page.locator('[data-dashboard-widget-tab="reports"]').click();
    await cards.first().getByText('待上线',{exact:true}).waitFor();
    assert.deepEqual(await cards.first().locator('.report-bar-label strong').allTextContents(),['5']);
    assert.deepEqual(await cards.nth(3).locator('.report-bar-label strong').allTextContents(),['3']);
    await page.screenshot({path:'.cache/project-report-cards.png',fullPage:true});
    await page.reload();
    await page.locator('[data-dashboard-widget-tab="reports"]').click();
    await cards.first().getByText('待上线',{exact:true}).waitFor();
    await page.setViewportSize({width:760,height:900});
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    assert.deepEqual(errors,[]);
    console.log('PASS report config/counts, delayed config, refresh, tab return, cards and responsive layout');
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
