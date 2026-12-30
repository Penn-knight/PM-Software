const fs=require('node:fs');
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
(async()=>{const browser=await chromium.launch({channel:process.env.PLAYWRIGHT_CHANNEL || 'msedge',headless:true});try{
 const page=await browser.newPage();
 await page.route('http://history.test/**',route=>route.fulfill({contentType:route.request().url().endsWith('.js')?'text/javascript':'text/html',body:route.request().url().endsWith('.js')?fs.readFileSync('frontend/project-activity-history.js','utf8'):'<style>#scroll{height:500px;overflow:auto}article{height:60px}[data-history-sentinel]{height:1px}[hidden]{display:none}</style><div id="scroll"><div id="history"></div></div>'}));
 await page.goto('http://history.test/');
 await page.evaluate(async()=>{
  const {mountProjectActivityHistory}=await import('/history.js');
  window.context={key:'project:1',projectID:1,valid:true};window.reads=[];window.rejectNext=false;window.delay=0;window.active=0;window.maxActive=0;
  const logs=Array.from({length:125},(_,index)=>({id:125-index,target_type:'task',created_at:'2026-10-22'}));
  window.prependLog=id=>logs.unshift({id,target_type:'task',created_at:'2026-10-23'});
  window.panel=mountProjectActivityHistory(document.querySelector('#history'),{
   getContext:()=>window.context,
   readPage:async(filters,context)=>{
    window.reads.push({...filters,projectID:context.projectID});window.active++;window.maxActive=Math.max(window.maxActive,window.active);
    try {
     await new Promise(resolve=>setTimeout(resolve,window.delay));
     if(window.rejectNext){window.rejectNext=false;throw new Error('网络异常');}
     const selected=(context.projectID===1?logs:[{id:900,target_type:'task',created_at:'2026-10-22'}]).filter(log=>!filters.before_id||log.id<filters.before_id);
     return {activity_logs:selected.slice(0,50),has_more:selected.length>50,next_cursor:selected.length>50?selected[49].id:0};
    }finally{window.active--;}
   },
   renderTimeline:rows=>rows.map(row=>`<article data-id="${row.id}">${row.created_at} ${row.target_type}</article>`).join(''),bindLinks:()=>{},
  });window.panel.ensure();
 });
 const waitCount=count=>page.waitForFunction(count=>document.querySelectorAll('article').length===count,count);
 const bottom=()=>page.locator('#scroll').evaluate(node=>node.scrollTop=node.scrollHeight);
 await waitCount(50);await page.waitForTimeout(150);
 assert.equal(await page.evaluate(()=>window.reads.length),1,'only the first page loads before scrolling');
 assert.equal(await page.locator('form,select,input[type="date"],[data-history-more],[data-history-count]').count(),0);
 await page.evaluate(()=>window.delay=150);await bottom();await waitCount(100);
 assert.equal(await page.evaluate(()=>window.maxActive),1,'no duplicate in-flight reads');
 assert((await page.locator('#scroll').evaluate(node=>node.scrollTop))>2000,'retains scroll position');
 await bottom();await waitCount(125);await bottom();await page.waitForTimeout(200);
 assert.equal(await page.evaluate(()=>window.reads.length),3,'stop after final page');
 assert.equal(new Set(await page.locator('article').evaluateAll(nodes=>nodes.map(node=>node.dataset.id))).size,125);
 await page.locator('#scroll').evaluate(node=>node.scrollTop=0);
 await page.evaluate(()=>{window.prependLog(126);window.panel.ensure(true);});await waitCount(126);
 assert.equal(await page.locator('article').first().getAttribute('data-id'),'126','fresh head joins the loaded history');
 await page.evaluate(()=>{window.delay=0;window.context.key='project:1:refresh';window.panel.ensure();});await waitCount(50);
 await page.evaluate(()=>window.rejectNext=true);await bottom();await page.getByText('读取失败：网络异常',{exact:true}).waitFor();
 const failedReads=await page.evaluate(()=>window.reads.length);await page.waitForTimeout(200);
 assert.equal(await page.evaluate(()=>window.reads.length),failedReads,'no automatic retry loop');
 assert.equal(await page.locator('article').count(),50,'failure preserves loaded rows');
 await page.getByRole('button',{name:'重试',exact:true}).click();await waitCount(100);
 await page.evaluate(()=>window.delay=400);await bottom();await page.waitForFunction(()=>window.active===1);
 await page.evaluate(()=>{window.delay=0;window.context={key:'project:2',projectID:2,valid:true};window.panel.ensure();});
 await page.locator('article[data-id="900"]').waitFor();await page.waitForTimeout(450);
 assert.equal(await page.locator('article').count(),1,'discard old project response');
 await page.evaluate(()=>window.panel.destroy());
 console.log('PASS automatic scroll paging, no filters/footer, no duplicate reads, scroll retention, retry, final-page stop and stale project isolation');
}finally{await browser.close()}})().catch(error=>{console.error(error);process.exitCode=1;});
