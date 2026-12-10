const fs=require('fs');const {chromium}=require('playwright');const assert=require('node:assert/strict');
(async()=>{const b=await chromium.launch({channel:'chrome',headless:true});try{const p=await b.newPage({viewport:{width:1600,height:1000}});const user={id:1,username:'alice',display_name:'测试用户',company_role:'admin',status:'active'};const task={id:10019,title:'迁移验证任务',project_id:1,status:'new',priority:'P2',created_by:1,assignee_id:1,description:'原有描述',created_at:'2026-09-08',follower_ids:[1]};const detail={task,subtasks:[{...task,id:10020,parent_task_id:10019,title:'子任务验证'}],comments:Array.from({length:4},(_,i)=>({id:i+1,author_id:1,content:"评论"+i,created_at:"2026-09-08"})),attachments:Array.from({length:6},(_,i)=>({id:i+1,file_name:"文档"+i+".txt",content_type:"text/plain",uploaded_by:1,created_at:"2026-09-08"}))};await p.addInitScript(({user})=>{localStorage.setItem('token','fixture');localStorage.setItem('user',JSON.stringify(user));localStorage.setItem('activeProjectId','1');localStorage.setItem('activeView','dashboard');},{user});await p.route('**/api/**',async route=>{const path=new URL(route.request().url()).pathname;if(path==='/api/v1/tasks/10020' && route.request().method()==='DELETE'){detail.subtasks=[];await route.fulfill({contentType:'application/json',body:JSON.stringify({task:{id:10020}})});return;} if(path.includes('/attachments/') && path.endsWith('/download')) {await route.fulfill({contentType:'text/plain',body:'文档预览内容'});return;} if(path==='/api/v1/tasks/10019/comments' && route.request().method()==='POST'){const comment={id:9,author_id:1,created_at:'2026-09-08',...route.request().postDataJSON()};detail.comments.push(comment);await route.fulfill({contentType:'application/json',body:JSON.stringify({comment})});return;}let data={user,token:'fixture',projects:[{id:1,name:'测试项目',owner_id:1}],users:[user],members:[{user_id:1}],tasks:[task],bugs:[{id:2,bug_code:'100001',title:'趋势验证缺陷',status:'in_progress',priority:'P1',severity:'major',created_at:new Date().toISOString(),project_id:1,assignee_id:1},{id:3,due_date:'2020-01-01',title:'编号回归缺陷',status:'new',priority:'P0',severity:'major',created_at:new Date().toISOString(),project_id:1,assignee_id:1}],test_cases:['draft','pending_review','approved','rejected','in_library','execution_pending','execution_completed','deprecated'].map((status,i)=>({id:50+i,project_id:1,title:'用例状态验证 '+status,status,execution_result:status==='execution_completed'?'passed':''})).concat([{id:60,project_id:1,title:'执行失败验证',status:'execution_completed',execution_result:'failed'}]),activity_logs:[{target_type:'bug',target_id:2,action:'status_changed',old_value:'fixed',new_value:'closed',created_at:new Date().toISOString()}],task_lists:[],versions:[],modules:[],permissions:[],comments:[],attachments:[]};if(path==='/api/v1/tasks/10019')data=detail;if(path==='/api/v1/bugs/3')data={...data,bug:data.bugs.find(item=>item.id===3)};await route.fulfill({contentType:'application/json',body:JSON.stringify(data)});});await p.route('http://detail.test/**',async route=>{const path=require('path');const pathname=new URL(route.request().url()).pathname;if(pathname.startsWith('/api/'))return route.fallback();const file=path.join(process.cwd(),'frontend',pathname==='/'?'index.html':pathname);await route.fulfill({contentType:({'.html':'text/html','.js':'application/javascript','.mjs':'application/javascript','.css':'text/css','.svg':'image/svg+xml'})[path.extname(file)]||'text/plain',body:fs.readFileSync(file)});});const errors=[];p.on('pageerror',e=>errors.push(e.message));await p.goto('http://detail.test/');
const instrument=p.locator('#projectInstrument');
const detailDialog=p.locator('dialog[data-instrument-drilldown][open]');
const closeDetail=()=>detailDialog.locator('[data-drilldown-close]').click();
const tab=name=>p.locator('[data-dashboard-widget-tab="'+name+'"]');
const risk=instrument.locator('[data-card-type="risk"] .instrument-metric-card');
const risks=instrument.locator('[data-card-type="risk-table"]');
await risk.waitFor();
assert.deepEqual(await p.locator('[data-dashboard-widget-tab]').allTextContents(),['仪表台','我的待办','消息中心','报表']);
assert.equal(await risk.locator('strong').innerText(),'1');
await instrument.locator('.instrument-columns button').first().click();
assert.match(await detailDialog.innerText(),/迁移验证任务/);
await closeDetail();
await tab('work').click();
await p.locator('#dashboardTodo').waitFor({state:'visible'});
await tab('instrument').click();
await risk.waitFor();
assert.equal(await instrument.locator('.instrument-trend polyline').count(),2);
await p.emulateMedia({reducedMotion:'reduce',colorScheme:'light'});
const dayHit = instrument.locator('.instrument-trend-day').first();
const chartTip = instrument.locator('.instrument-trend-tooltip');
for (const mode of ['light','dark']) {
 if (mode === 'dark') await p.locator('#appearanceToggle').click();
 await dayHit.hover();
 assert.equal(await chartTip.getAttribute('aria-hidden'),'false');
 assert.equal(await chartTip.textContent(),await dayHit.getAttribute('aria-label'));
 const expected = mode === 'light'
   ? ['#ffffff','#dae2e1','#2563eb','#16a34a','#eef7f6','#4b5366','#ecfdf3','#15803d','#fef2f2','#b91c1c','#dc2626','#d5e4ff','#090b10']
   : ['#11151f','#1e2533','#4f86f7','#34d399','#06080c','#949eb2','#0f2e22','#6ee7b7','#351418','#fca5a5','#f87171','#1e366e','#f8f9fc'];
 const [surface,border,accent,success,sunken,secondary,goodBg,goodText,badBg,badText,badIcon,accentBg,primary] = expected;
 const samples = [
   ['[data-card-type="risk"] .instrument-metric-card','backgroundColor',surface],
   ['[data-card-type="risk"] .instrument-metric-card','borderTopColor',border],
   ['[data-card-type="risk"] .instrument-metric-icon','color',badIcon],
   ['[data-card-type="pending-cases"] .instrument-metric-icon','backgroundColor',accentBg],
   ['[data-card-type="pending-cases"] .instrument-metric-icon','color',accent],
   ['[data-card-type="task-progress"] .instrument-card','backgroundColor',surface],
   ['.instrument-card-head','backgroundColor',surface],['.instrument-card-head h3','color',primary],
   ['.instrument-column','backgroundColor',accent],['.instrument-donut strong','backgroundColor',surface],
   ['.instrument-trend polyline','stroke',accent],['.instrument-trend polyline:last-of-type','stroke',success],
   ['.instrument-trend path','stroke',border],['.instrument-trend > text','fill',secondary],
   ['.instrument-trend-tooltip rect','fill',surface],['.instrument-trend-tooltip text','fill',primary],
   ['.instrument-details th','backgroundColor',sunken],['.instrument-details th','color',secondary],
   ['.instrument-details .status-new','backgroundColor',goodBg],['.instrument-details .status-new','color',goodText],
   ['.instrument-details .instrument-alert-pill.is-urgent','backgroundColor',badBg],['.instrument-details .instrument-alert-pill.is-urgent','color',badText]
 ];
 const mismatches = await instrument.evaluate((root,samples)=>{
   return samples.flatMap(([selector,key,hex])=>{
     const actual=getComputedStyle(root.querySelector(selector))[key];
     const expected='rgb('+hex.slice(1).match(/../g).map(byte=>parseInt(byte,16)).join(', ')+')';
     return actual===expected?[]:[{selector,key,expected,actual}];
   });
 },samples);
 assert.deepEqual(mismatches,[],mode+' dashboard colors');
}
await dayHit.focus();
await p.keyboard.press('ArrowRight');
assert.equal(await chartTip.textContent(),await instrument.locator('.instrument-trend-day').nth(1).getAttribute('aria-label'));
await p.keyboard.press('Escape');
assert.equal(await chartTip.getAttribute('aria-hidden'),'true');
await p.locator('#appearanceToggle').click();
assert.equal((await instrument.locator('.instrument-donut strong').innerText()).replace(/\s/g,''),'2缺陷总数');
await p.locator('#projectInstrument:not([aria-busy]) .instrument-trend').waitFor();
const filterRequests = [];
const recordFilterRequest = request => {
 const {pathname, search} = new URL(request.url());
 if (/^\/api\/v1\/projects\/1\/(tasks|bugs|test-cases|activity-logs|task-groups|bug-groups|dashboard-layout)$/.test(pathname)) {
   filterRequests.push(pathname + search);
 }
};
p.on('request', recordFilterRequest);
async function watchCardIdentity(activeType) {
 return instrument.evaluateHandle((root, activeType) => {
   const canvas = root.querySelector('.instrument-card-canvas');
   const grid = canvas.gridstack;
   if (!grid) throw new Error('Expected a mounted instrument GridStack');
   const cards = Array.from(canvas.querySelectorAll('[data-card-id]'), slot => {
     const selectors = slot.dataset.cardType === activeType
       ? '[data-distribution-mode], [data-range], [data-range-picker]'
       : '.instrument-card-body *';
     return {slot, nodes:[...slot.querySelectorAll(selectors)]};
   });
   return () => {
     const changed = cards.filter(({slot, nodes}) =>
       !root.contains(slot) || nodes.some(node => !slot.contains(node))
     ).map(({slot}) => slot.dataset.cardId);
     if (root.querySelector('.instrument-card-canvas')?.gridstack !== grid) changed.push('GridStack');
     return changed;
   };
 }, activeType);
}
const distribution = instrument.locator('[data-card-type="bug-distribution"]');
const expectedGroups = {
 severity:[['一般', ['趋势验证缺陷', '编号回归缺陷']]],
 priority:[['高', ['趋势验证缺陷']], ['紧急', ['编号回归缺陷']]],
};
const distributionIdentity = await watchCardIdentity('bug-distribution');
for (const [mode, key] of [['severity', null], ['priority', 'Enter'], ['severity', 'Space']]) {
 const toggle = distribution.locator('[data-distribution-mode="' + mode + '"]');
 if (key) await toggle.press(key);
 else await toggle.click();
 assert.equal(await toggle.evaluate(button => button === document.activeElement), true, 'Distribution control retains focus');
 assert.deepEqual(await distribution.locator('[data-distribution-mode][aria-pressed="true"]').allTextContents(), [mode === 'priority' ? '优先级' : '严重程度']);
 const legend = distribution.locator('.instrument-distribution-legend button');
 const groups = expectedGroups[mode];
 assert.deepEqual((await legend.allTextContents()).sort(), groups.map(([label, titles]) => label + titles.length).sort());
 for (const [label, titles] of groups) {
   await legend.filter({hasText:label}).click();
   assert.equal(await detailDialog.locator('[data-drilldown-title]').innerText(), label);
   assert.deepEqual((await detailDialog.locator('tbody [data-open]').allTextContents()).sort(), [...titles].sort());
   await closeDetail();
 }
 assert.deepEqual(await distributionIdentity.evaluate(inspect => inspect()), [], 'Distribution switch preserves sibling cards and GridStack');
}
await distributionIdentity.dispose();
await instrument.locator('.instrument-bars').getByRole('button', {name:'失败：1项', exact:true}).click();
assert.deepEqual(await detailDialog.locator('tbody [data-open]').allTextContents(), ['执行失败验证']);
await closeDetail();
const trendIdentity = await watchCardIdentity('bug-trend');
const trend = instrument.locator('[data-card-type="bug-trend"]');
for (const days of [7, 30]) {
 const shortcut = trend.locator('[data-range="' + days + '"]');
 await shortcut.press('Enter');
 assert.equal(await shortcut.evaluate(button => button === document.activeElement), true, 'Date shortcut retains focus');
 assert.deepEqual(await trend.locator('[data-range][aria-pressed="true"]').allTextContents(), ['近' + days + '天']);
 assert.equal(await trend.locator('.instrument-trend-day').count(), days);
 assert.deepEqual(await trendIdentity.evaluate(inspect => inspect()), [], 'Date switch preserves sibling cards and GridStack');
}
await trendIdentity.dispose();
p.off('request', recordFilterRequest);
assert.deepEqual(filterRequests, [], 'Local chart filters must not reload dashboard data or layout');
await tab('notifications').click();
await p.locator('[data-message-mode="all"]').waitFor();
await tab('instrument').click();
await risk.waitFor();
const caseLabels=['全部','待评审','未通过','待执行','通过','失败','已完成'];
const caseCounts=[5,1,1,1,1,1,2];
assert.deepEqual(await instrument.locator('.instrument-bars button > span:first-child').allTextContents(),caseLabels);
await risk.click();
assert.equal(await detailDialog.count(),0);
assert.match(await risks.locator('h3').innerText(),/风险事项/);
assert.deepEqual(await risks.locator('tbody button').allTextContents(),['编号回归缺陷']);
for(const [index,label] of caseLabels.entries()){
 const count=caseCounts[index];
 await instrument.locator('.instrument-bars').getByRole('button',{name:label+'：'+count+'项',exact:true}).click();
 assert.equal(await detailDialog.locator('[data-drilldown-title]').innerText(),label);
 assert.equal(await detailDialog.locator('[data-drilldown-count]').innerText(),count+' 项');
 assert.equal(await detailDialog.locator('tbody tr').count(),count);
 if(label==='通过')assert.match(await detailDialog.innerText(),/用例状态验证 execution_completed/);
 if(label==='失败')assert.match(await detailDialog.innerText(),/执行失败验证/);
 await closeDetail();
}
await p.setViewportSize({width:900,height:900});
assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
await instrument.locator('.instrument-columns button').first().click();
await closeDetail();
assert.match(await instrument.locator('.instrument-table-wrap').innerText(),/100002/);
await instrument.locator('[data-card-type="open-bugs"] .instrument-metric-card').click();
assert.equal(await detailDialog.count(),0);
assert.deepEqual(await risks.locator('tbody button').allTextContents(),['编号回归缺陷']);
await Promise.all([
 p.waitForRequest(r=>new URL(r.url()).pathname==='/api/v1/bugs/3'),
 risks.getByRole('button',{name:'编号回归缺陷',exact:true}).click(),
]);
await p.waitForFunction(()=>document.querySelector('#bugDetailDrawerNumber')?.textContent.includes('100002'));
assert.deepEqual(errors,[]);
console.log('PASS dashboard navigation, isolated chart filters, real fixture totals, drilldown, responsive layout');
}finally{await b.close()}})().catch(e=>{console.error(e);process.exitCode=1});
