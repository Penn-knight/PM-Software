const fs=require('fs'); const assert=require('assert/strict'); const {chromium}=require('playwright');
(async()=>{const browser=await chromium.launch({channel:process.env.PLAYWRIGHT_CHANNEL || 'msedge',headless:true});try{
const page=await browser.newPage({viewport:{width:1200,height:850}});
await page.route('http://todo.test/**', route => {
  const file=new URL(route.request().url()).pathname;
  return route.fulfill(file==='/' ? {contentType:'text/html', body:'<!DOCTYPE html><body></body>'} :
    {contentType:'application/javascript',body:fs.readFileSync('frontend'+file)});
});
await page.goto('http://todo.test/');
await page.setContent('<body class="ui-a-theme"><section style="padding:24px"><h2>我的待办</h2><span id="dashboardWorkSummary"></span><div id="dashboardTodo"></div></section></body>');
for(const file of ['styles.css','styles-v2.css','styles-ui-system.css','styles-mac-colors.css'])await page.addStyleTag({content:fs.readFileSync('frontend/'+file,'utf8')});
await page.evaluate(async ()=>{const mod=await import('/dashboard-todo.js'); window.todoModule=mod;
const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai'}).format(new Date());
window.work={projects:[{id:1,name:'项目 A'},{id:2,name:'项目 B'}],tasks:[{id:1,project_id:1,title:'完成接口联调',status:'in_progress',priority:'P1',due_date:today},{id:2,project_id:2,title:'整理上线清单',status:'new',priority:'P2'}],bugs:[{id:3,project_id:1,title:'登录异常',status:'fixed',priority:'P0',due_date:'2020-01-01'}],verify_bugs:[{id:3,project_id:1,title:'登录异常',status:'fixed',priority:'P0',due_date:'2020-01-01'}],test_cases:[{id:4,project_id:1,title:'登录模块用例评审',status:'pending_review',priority:'P2'}]};
window.opts={escape:s=>String(s??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;'),status:i=>({in_progress:'处理中',new:'新建',fixed:'已解决',pending_review:'待审核'})[i.status],priority:p=>({P0:'紧急',P1:'高',P2:'中'})[p],open:i=>window.opened=i.id};mod.mountTodo(document.querySelector('#dashboardTodo'),work,opts);
});
assert.doesNotMatch(await page.locator('tbody').innerText(),/待我验证|已修复|新建/);
assert.equal(await page.locator('tbody tr').count(),4);
assert.match(await page.locator('tbody tr').first().innerText(),/登录异常/);
await page.locator('[data-todo-sort="priority"]').click();
assert.equal(await page.locator('th[aria-sort="ascending"] button').getAttribute('data-todo-sort'),'priority');
await page.locator('[data-todo-sort="priority"]').click();
assert.match(await page.locator('tbody tr').first().innerText(),/整理上线清单|登录模块用例评审/);
await page.locator('[data-todo-sort="due"]').click();
assert.match(await page.locator('tbody tr').first().innerText(),/登录异常/);
await page.locator('[data-todo-open="bug:3"]').click();assert.equal(await page.evaluate(()=>window.opened),3);
await page.locator('[data-todo-bucket="overdue"]').click();assert.equal(await page.locator('tbody tr').count(),1);
assert.deepEqual(await page.locator('.todo-stats button > span').allTextContents(),['全部待办','进行中','今日到期','已逾期','未设截止时间']);
await page.locator('[data-todo-bucket="in_progress"]').click();assert.equal(await page.locator('tbody tr').count(),1);assert.match(await page.locator('tbody').innerText(),/完成接口联调/);
await page.evaluate(()=>{work.tasks[0].status='new';todoModule.mountTodo(document.querySelector('#dashboardTodo'),work,opts)});assert.equal(await page.locator('.todo-empty').count(),1);
assert.equal(await page.locator('.todo-tabs, [data-todo-kind], .todo-toolbar, [data-todo-project], [data-todo-search]').count(),0);
await page.locator('[data-todo-reset]').click();
await page.screenshot({path:'.cache/dashboard-todo-preview.png'});
await page.setViewportSize({width:600,height:850});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
await page.evaluate(()=>{work.tasks=[];work.bugs=[];work.verify_bugs=[];work.test_cases=[];todoModule.mountTodo(document.querySelector('#dashboardTodo'),work,opts)});assert.match(await page.locator('.todo-empty').innerText(),/暂无待办/);
console.log('PASS: deduplication, order, detail callback, date filters, removed toolbar and type tabs, reset, narrow layout, empty state');
}finally{await browser.close()}})().catch(e=>{console.error(e);process.exitCode=1});
