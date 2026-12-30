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
          data.report.pass_rate = 100;
          data.report.summary.bug_status_distribution = {in_progress:2,fixed:1};
          data.report.sections[0].items = [{key:'group:21',label:'待上线',count:5,percent:100}];
          data.report.sections[1].items = [{key:'in_progress',label:'处理中',count:2,percent:66.7},{key:'fixed',label:'已修复',count:1,percent:33.3}];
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
    async function exportCSV() {
      const [download] = await Promise.all([
        page.waitForEvent('download'),
        page.getByRole('button',{name:'导出 CSV'}).click(),
      ]);
      assert.equal(download.suggestedFilename(),'项目报表-1.csv');
      return fs.readFileSync(await download.path(),'utf8');
    }
    const csv=await exportCSV();
    assert.match(csv,/"项目概览","工作项总数","8"/);
    assert.match(csv,/"任务状态分布","评审阶段1","3","60%"/);
    assert.match(csv,/"任务状态分布","待处理","2","40%"/);
    assert.match(csv,/"BUG 状态分布","进行中","3","100%"/);
    assert.doesNotMatch(csv,/新建|处理中|不应显示/);
    assert.deepEqual(await cards.first().locator('.report-bar-label span').allTextContents(),['评审阶段1','待处理']);
    assert.deepEqual(await cards.nth(1).locator('.report-bar-label span').allTextContents(),['进行中']);
    assert.deepEqual(await cards.first().locator('.report-bar-label strong').allTextContents(),['3','2']);
    assert.deepEqual(await cards.first().locator('.report-bar-row small').allTextContents(),['60%','40%']);
    assert.equal(await cards.first().locator('.report-section-head > span').innerText(),'5');
    assert.deepEqual(await cards.nth(2).locator('.report-bar-label span').allTextContents(),['特殊级别','普通问题']);
    assert.equal(await cards.getByText('不应显示',{exact:true}).count(),0);
    const styles=await cards.evaluateAll(nodes=>nodes.map(node=>({border:getComputedStyle(node).borderWidth,radius:getComputedStyle(node).borderRadius,cardRadius:getComputedStyle(node).getPropertyValue('--ui-radius-card').trim(),background:getComputedStyle(node.firstElementChild).backgroundImage,height:node.getBoundingClientRect().height})));
    assert(styles.every(style=>style.border==='1px'&&style.radius===style.cardRadius&&style.background==='none'),JSON.stringify(styles));
    assert.equal(styles[0].height,styles[1].height);
    assert.equal(styles[2].height,styles[3].height);
    // The current workspace stays light under both system color preferences.
    for (const mode of ['light','dark']) {
      await page.emulateMedia({reducedMotion:'reduce',colorScheme:mode});
      assert.deepEqual(await page.evaluate(()=>[
        matchMedia('(prefers-color-scheme: dark)').matches,
        document.documentElement.dataset.appearance,document.body.dataset.appearance,
        getComputedStyle(document.documentElement).colorScheme,
      ]),[mode==='dark','light','light','light']);
      const mismatches=await cards.evaluateAll(nodes=>{
        const palette=getComputedStyle(document.body);
        const probe=document.createElement('span');
        probe.hidden=true;
        document.body.append(probe);
        try {
          const samples=[
            ['.report-section','--bg-surface'],
            ['.report-section-head','--bg-surface'],
            ['.report-bar-track','--bg-surface-sunken'],
            ['.report-bar-track span','--accent-primary'],
          ];
          return samples.flatMap(([selector,token])=>{
            const value=palette.getPropertyValue(token).trim();
            if (!CSS.supports('color',value)) throw new Error('Missing or invalid workspace color '+token);
            probe.style.setProperty('color',value,'important');
            const expected=getComputedStyle(probe).color;
            return nodes.flatMap((card,index)=>{
              const element=card.matches(selector)?card:card.querySelector(selector);
              const actual=getComputedStyle(element).backgroundColor;
              return actual===expected?[]:[{index,selector,token,actual,expected}];
            });
          });
        } finally { probe.remove(); }
      });
      assert.deepEqual(mismatches,[],mode+' system preference, report colors');
    }
    await page.emulateMedia({reducedMotion:'reduce',colorScheme:'light'});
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
    assert.deepEqual(await cards.nth(1).locator('.report-bar-label span').allTextContents(),['进行中','已解决']);
    assert.deepEqual(await cards.nth(1).locator('.report-bar-label strong').allTextContents(),['2','1']);
    assert.deepEqual(await cards.nth(3).locator('.report-bar-label strong').allTextContents(),['3']);
    assert.equal(await page.locator('#dashboardProjectReportPassRate').innerText(),'100%');
    const updatedCSV=await exportCSV();
    assert.match(updatedCSV,/"任务状态分布","待上线","5","100%"/);
    assert.match(updatedCSV,/"BUG 状态分布","进行中","2","66\.7%"/);
    assert.match(updatedCSV,/"BUG 状态分布","已解决","1","33\.3%"/);
    assert.doesNotMatch(updatedCSV,/评审阶段|待处理|处理中|已修复|group:21|不应显示/);
    await page.screenshot({path:process.env.REPORT_SCREENSHOT_PATH || '.cache/project-report-cards.png',fullPage:true});
    await page.reload();
    await page.locator('[data-dashboard-widget-tab="reports"]').click();
    await cards.first().getByText('待上线',{exact:true}).waitFor();
    assert.equal(await exportCSV(),updatedCSV,'reloading preserves the latest status labels and counts');
    await page.setViewportSize({width:760,height:900});
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    assert.deepEqual(errors,[]);
    console.log('PASS report config/counts, CSV status consistency, delayed config, refresh, tab return, card colors and responsive layout');
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
