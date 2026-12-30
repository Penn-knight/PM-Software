const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {chromium}=require('playwright');

async function verifyPendingCases(page) {
 const metric=page.locator('[data-card-type="pending-cases"] .instrument-metric-card');
 assert.equal(await metric.locator('strong').innerText(),'636');
 assert.equal(await page.locator('[data-instrument-add]:visible').count(),0);
 const dashboardScroll=button=>{
  let el=button.parentElement;
  while(el && !(el.scrollHeight>el.clientHeight && /auto|scroll/.test(getComputedStyle(el).overflowY))) el=el.parentElement;
  if (!el) throw Error('Expected a scrolling dashboard');
  return el.scrollTop;
 };
 const detail=page.locator('dialog[data-instrument-drilldown][open]');
 await metric.click();
 assert.equal(await detail.count(),0);
 const risks=page.locator('[data-card-type="risk-table"]');
 assert.equal(await risks.locator('tbody tr').count(),2);
 const pending=page.locator('[data-card-type="case-summary"]').getByRole('button',{name:'待评审：636项',exact:true});
 await pending.scrollIntoViewIfNeeded();
 const originalScroll=await pending.evaluate(dashboardScroll);
 await pending.click();
 assert.equal(await detail.locator('[data-drilldown-title]').innerText(),'待评审');
 assert.equal(await detail.locator('[data-drilldown-count]').innerText(),'636 项');
 assert.deepEqual(await detail.locator('thead th').allTextContents(),['类型 / ID','标题','状态','优先级']);
 const rows=detail.locator('tbody tr');
 assert.equal(await rows.count(),30);
 const visible=await rows.evaluateAll(rows=>rows.filter(row=>{
  const rect=row.getBoundingClientRect();
  const hit=document.elementFromPoint(rect.left+rect.width/2,rect.top+rect.height/2);
  return hit && row.contains(hit);
 }).length);
 assert(visible>=6,'only '+visible+' rows visible in the dialog');
 const first=await rows.first().locator('[data-open]').innerText();
 const next=detail.locator('[data-drilldown-next]');
 await next.click();
 const second=await rows.first().locator('[data-open]').innerText();
 assert.notEqual(second,first);
 const prev=detail.locator('[data-drilldown-prev]');
 await prev.click();
 assert.equal(await rows.first().locator('[data-open]').innerText(),first);
 assert(await prev.isDisabled());
 for(let i=1;i<22;i++) await next.click();
 assert.equal(await rows.count(),6,'final page contains all remaining cases');
 assert(await next.isDisabled());
 await page.keyboard.press('Escape');
 assert.equal(await detail.count(),0);
 assert(await pending.evaluate(el=>document.activeElement===el),'focus returns to the chart series');
 const restoredScroll=await pending.evaluate(dashboardScroll);
 assert.equal(restoredScroll,originalScroll);
 await pending.click();
 await next.click();
 const chosen=rows.first().locator('[data-open]');
 const title=await chosen.innerText();
 assert.equal(title,second);
 const id=Number(title.slice(-4));
 const response=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/v1/test-cases/'+id);
 await chosen.click();
 assert((await response).ok());
 await detail.waitFor({state:'hidden'});
 const reviewRow=page.locator('tr[data-review-case-id="'+id+'"]');
 await reviewRow.waitFor({state:'visible'});
 assert.match(await reviewRow.innerText(),new RegExp(title));
 assert(await reviewRow.evaluate(row=>row===document.activeElement),'selected case receives focus in review');
 await page.locator('.rail-item[data-view="dashboard"]').click();
 await metric.waitFor();
 console.log('PASS Chrome pending-review detail: 636 cases, 30 per page, '+visible+' rows visible, last page 6, exact case opens and dashboard scroll is preserved.');
}

(async()=>{const browser=await chromium.launch({channel:'chrome',headless:true});try{
 const page=await browser.newPage({viewport:{width:1600,height:1000}}),errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 const user={id:7,username:'member',display_name:'另一成员',status:'active',company_role:'member'};
 const task={id:101,project_id:1,title:'其他人负责的风险任务',status:'new',priority:'P0',assignee_id:2,created_by:2,description:'任务详情正文',due_date:'2020-01-01'};
 const bug={id:202,project_id:1,bug_code:'100202',title:'其他人负责的风险缺陷',status:'new',priority:'P0',severity:'major',assignee_id:2,created_by:2,description:'缺陷详情正文',due_date:'2020-01-01'};
 const cases=Array.from({length:636},(_,i)=>({id:i+1,project_id:1,title:'待评审用例 '+String(i+1).padStart(4,'0'),status:'pending_review',created_by:2}));
 let forbidden=false;
 await page.addInitScript(user=>{localStorage.setItem('token','fixture');localStorage.setItem('user',JSON.stringify(user));localStorage.setItem('activeProjectId','1');localStorage.setItem('activeView','dashboard');},user);
 await page.route('http://risk.test/**',async route=>{
  const p=new URL(route.request().url()).pathname;
  if(p.startsWith('/api/')){
   if(p==='/api/v1/projects/1/dashboard-layout')return route.fulfill({json:{cards:null,version:0,can_edit:false}});
   if(p==='/api/v1/projects/1/test-cases')return route.fulfill({json:{test_cases:cases}});
   if(/^\/api\/v1\/test-cases\/\d+$/.test(p)){
    const row=cases[Number(p.split('/').pop())-1];
    return route.fulfill({json:{test_case:row,steps:[],comments:[],attachments:[]}});
   }
   if(p==='/api/v1/tasks/101' || p==='/api/v1/bugs/202'){
    if(forbidden)return route.fulfill({status:403,json:{error:'无权访问该事项'}});
    return route.fulfill({json:{...(p.includes('/tasks/')?{task}:{bug}),comments:[],attachments:[],subtasks:[],work_logs:[]}});
   }
   return route.fulfill({json:{user,token:'fixture',projects:[{id:1,name:'当前项目',owner_id:2}],users:[user,{id:2,display_name:'负责人'}],members:[{user_id:7,project_id:1}],tasks:[task],bugs:[bug],test_cases:[],task_lists:[],bug_lists:[],task_groups:[],bug_groups:[],activity_logs:[],permissions:[],effective_permissions:{},account_permissions:{},field_configurations:[],task_custom_fields:[],notifications:[],versions:[],modules:[],test_runs:[],jobs:[],work_logs:[]}});
  }
  const file=path.join(process.cwd(),'frontend',p==='/'?'index.html':p);
  return route.fulfill({body:fs.readFileSync(file),contentType:({'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.svg':'image/svg+xml'})[path.extname(file)]||'application/octet-stream'});
 });
 await page.goto('http://risk.test/');await page.waitForLoadState('networkidle');assert.deepEqual(errors,[]);
 await verifyPendingCases(page);
 await page.locator('.instrument-table-wrap').getByRole('button',{name:task.title,exact:true}).click();
 await page.locator('#taskDetailDrawer.is-open').waitFor();
 assert.match(await page.locator('#taskDetailDrawerBody').innerText(),/其他人负责的风险任务/);
 assert.equal(await page.locator('[data-task-center-filter="all"]').getAttribute('class').then(x=>x.includes('active')),true);
 await page.locator('#taskDetailDrawer [data-task-detail-close]').click();
 await page.locator('.rail-item[data-view="dashboard"]').click();
 await page.locator('.instrument-table-wrap').getByRole('button',{name:bug.title,exact:true}).click();
 await page.locator('#bugDetailDrawer.is-open').waitFor();assert.match(await page.locator('#bugDetailDrawer').innerText(),/其他人负责的风险缺陷/);
 assert.equal(await page.locator('[data-bug-center-filter="all"]').getAttribute('class').then(x=>x.includes('active')),true);
 await page.locator('#bugDetailDrawer [data-bug-detail-close]').click();
 await page.locator('.rail-item[data-view="dashboard"]').click();
 // A chart drilldown and a metric click both preserve the live risk-table page.
 const extraRisks=Array.from({length:31},(_,i)=>({...task,id:300+i,title:'分页风险任务 '+i,due_date:'2021-01-01'}));
 await page.route('**/projects/1/tasks?view=instrument',route=>route.fulfill({json:{tasks:[task,...extraRisks]}}));
 await page.locator('[data-dashboard-widget-tab="instrument"]').click();
 const risks=page.locator('[data-card-type="risk-table"]');
 await risks.getByRole('button',{name:'下一页'}).click();
 const titles=risks.locator('tbody [data-open]');
 const finalPage=[...extraRisks.slice(-2).map(row=>row.title), bug.title];
 assert.deepEqual(await titles.allTextContents(),finalPage);
 await page.waitForFunction(()=>{
  const slot=document.querySelector('[data-card-type="risk-table"]');
  const card=slot.querySelector('.instrument-card').getBoundingClientRect();
  const row=slot.querySelector('tbody tr:last-child').getBoundingClientRect();
  return Math.abs(card.bottom-row.bottom)<=2;
 },null,{timeout:3000});
 await page.locator('[data-card-type="open-tasks"] .instrument-metric-card').click();
 assert.deepEqual(await titles.allTextContents(),finalPage);
 await page.locator('[data-card-type="case-summary"]').getByRole('button',{name:'待评审：636项'}).click();
 await page.getByRole('button',{name:'关闭明细'}).click();
 assert.deepEqual(await titles.allTextContents(),finalPage);
 await risks.getByRole('button',{name:'上一页'}).click();
 assert.equal(await titles.count(),30);
 assert.ok(await risks.locator('.instrument-table-wrap').evaluate(wrap=>{
  wrap.scrollTop=wrap.scrollHeight;
  return wrap.scrollTop>0 && Math.abs(wrap.getBoundingClientRect().bottom-wrap.querySelector('tbody tr:last-child').getBoundingClientRect().bottom)<=2;
 }),'a full risk page scrolls to the final row');
 forbidden=true;await page.reload();await page.waitForLoadState('networkidle');
 await page.locator('.instrument-table-wrap').getByRole('button',{name:task.title,exact:true}).click();
 await page.locator('[data-app-toast]').filter({hasText:'无权访问该事项'}).waitFor();
 assert.equal(await page.locator('#taskDetailDrawer').isVisible(),false);
 assert.deepEqual(errors,[]);
 console.log('PASS project member opens another owner’s exact task and defect details from risks; all navigation selected');
}finally{await browser.close();}})().catch(e=>{console.error(e);process.exitCode=1;});
