const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
(async()=>{
 const browser=await chromium.launch({channel:process.env.PLAYWRIGHT_CHANNEL || 'msedge',headless:true});
 try {
  const page=await browser.newPage({viewport:{width:1600,height:1000}});
  const user={id:1,username:'tester',company_role:'admin',status:'active'};
  let calls=0, read=false, reject=false, empty=false;
 const assignee={id:6,username:'yangxu',display_name:'杨旭'};
 const bug={id:2,bug_code:'100001',project_id:1,title:'真实缺陷标题',status:'new',priority:'P2',created_by:1,assignee_id:6};
 const logs=[{id:1,project_id:1,target_type:'task',target_id:100019,actor_id:1,action:'assignee_changed',new_value:'6',created_at:'2026-10-22T01:00:00Z'},{id:2,project_id:1,target_type:'bug',target_id:2,actor_id:1,action:'status_changed',new_value:'new',created_at:'2026-10-22T01:00:00Z'},{id:3,project_id:1,target_type:'task',target_id:100019,actor_id:1,action:'assignee_changed',new_value:'0',created_at:'2026-10-22T01:00:00Z'}];
 const aiJob={id:24,project_id:1,created_by:user.id,status:'failed',prompt_input:JSON.stringify({requirement_title:'装备的测试用例',module_name:'装备'})};
 logs.push(...['created','status_changed'].map((action,index)=>({id:4+index,project_id:1,target_type:'ai_generation_job',target_id:24,actor_id:1,action,new_value:index?'failed':'running',created_at:'2026-10-22T01:00:00Z'})));
 logs.push({id:10,project_id:1,target_type:'bug',target_id:2,target_title:'附件测试缺陷',actor_id:6,actor:assignee,action:'commented',new_value:'**另一成员评论正文**\n- 检查日志\n- 复现问题',created_at:'2026-10-22T02:00:00Z',comment_attachments:[{id:70,file_name:'日志.txt',content_type:'text/plain'}]},
 {id:11,project_id:1,target_type:'task',target_id:100019,target_title:'截图测试任务',actor_id:6,actor:assignee,action:'attached',new_value:'截图.png',created_at:'2026-10-22T02:01:00Z',attachment:{id:71,file_name:'截图.png',content_type:'image/png'}});
 for(const [kind,id,title] of [['task',100019,'任务短评论'],['bug',2,'缺陷短评论']]){
  logs.push({id:kind==='task'?12:13,project_id:1,target_type:kind,target_id:id,target_title:title,
   actor_id:6,actor:assignee,action:'commented',new_value:'111',created_at:'2026-10-22T02:02:00Z',[kind]:{id,title}});
 }
 let aiReads=0, aiDetailReads=0;
  const errors=[];page.on('pageerror',error=>errors.push(error.message));
  await page.addInitScript(user=>{localStorage.setItem('token','fixture');localStorage.setItem('user',JSON.stringify(user));localStorage.setItem('activeProjectId','1');localStorage.setItem('activeView','dashboard');},user);
  await page.route('http://messages.test/**',async route=>{
   const pathname=new URL(route.request().url()).pathname;
   if(pathname==='/api/v1/attachments/71/download')return route.fulfill({contentType:'image/png',body:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jBz0AAAAASUVORK5CYII=','base64')});
   if(pathname==='/api/v1/attachments/70/download')return route.fulfill({contentType:'text/plain',body:'附件内容'});
   const history=pathname.match(/\/(task|bug)-activity-logs$/);
   if(history)return route.fulfill({json:{activity_logs:logs.filter(log=>log.target_type===history[1]).map(log=>({
    ...log,[history[1]]:{id:log.target_id,title:log.target_title||'动态对象'},
   }))}});
   if(pathname.startsWith('/api/')){
    if(pathname==='/api/v1/projects/1/ai/jobs') {aiReads++; await new Promise(resolve=>setTimeout(resolve,300));return route.fulfill({contentType:'application/json',body:JSON.stringify({jobs:[aiJob]})});}
    if(pathname==='/api/v1/ai/jobs/24') {aiDetailReads++;return route.fulfill({contentType:'application/json',body:JSON.stringify({job:aiJob})});}
    if(pathname==='/api/v1/users'||pathname==='/api/v1/projects/1/bugs')await new Promise(resolve=>setTimeout(resolve,300));
    if(pathname==='/api/v1/bugs/2')return route.fulfill({contentType:'application/json',body:JSON.stringify({bug,comments:[],attachments:[]})});
    if(pathname.endsWith('/notifications/read-all')){
     calls++;await new Promise(resolve=>setTimeout(resolve,200));
     if(reject)return route.fulfill({status:500,contentType:'application/json',body:'{"error":"test failure"}'});
     read=true;
    }
    return route.fulfill({contentType:'application/json',body:JSON.stringify({user,token:'fixture',projects:[{id:1,name:'测试项目',owner_id:1}],users:[user,assignee],members:[],tasks:[],bugs:[bug],task_lists:[],permissions:[],modules:[],versions:[],activity_logs:logs,test_cases:[],test_runs:[],field_configurations:[],notifications:empty?[]:[{id:1,title:'待阅读消息',content:'内容',created_at:'2026-10-22T01:00:00Z',...(read?{read_at:'2026-10-22T02:00:00Z'}:{})},{id:2,title:'已阅读消息',content:'内容',created_at:'2026-10-21T01:00:00Z',read_at:'2026-10-21T02:00:00Z'}]})});
   }
   const file=path.join(process.cwd(),'frontend',pathname==='/'?'index.html':pathname);
   return route.fulfill({body:fs.readFileSync(file),contentType:({'.html':'text/html','.js':'application/javascript','.mjs':'application/javascript','.css':'text/css','.svg':'image/svg+xml'})[path.extname(file)]||'application/octet-stream'});
  });
  await page.goto('http://messages.test/');
  await page.waitForLoadState('networkidle');
  assert.deepEqual(errors,[]);

  async function expectInlineComment(timeline,title,body){
   const copy=timeline.locator('.task-activity-copy').filter({has:page.getByText(title,{exact:true})});
   await copy.waitFor();
   const geometry=await copy.evaluate((node,body)=>{
    // Measure glyph ranges, including when the Markdown parser wraps the body in a <strong>.
    const walker=document.createTreeWalker(node,NodeFilter.SHOW_TEXT);
    const nodes=[];
    while(walker.nextNode())nodes.push(walker.currentNode);
    const text=nodes.map(item=>item.data).join('');
    const label='发表了评论：';
    const prefix=text.indexOf(label);
    const content=text.indexOf(body,prefix+label.length);
    function glyph(offset){
     for(const item of nodes){
      if(offset<item.length){
       const range=document.createRange();
       range.setStart(item,offset);
       range.setEnd(item,offset+1);
       const rect=range.getBoundingClientRect();
       return {left:rect.left,right:rect.right,centerY:rect.top+rect.height/2};
      }
      offset-=item.length;
     }
    }
    if(prefix<0||content<0)return {text};
    return {text,colon:glyph(prefix+label.length-1),first:glyph(content)};
   },body);
   assert.ok(geometry.colon&&geometry.first, 'missing comment label or body: '+geometry.text);
   assert.equal(geometry.text.split(body).length,2,'the comment body appears exactly once');
   const gap=geometry.first.left-geometry.colon.right;
   assert.ok(Math.abs(geometry.first.centerY-geometry.colon.centerY)<=2 && gap>=-1 && gap<=8,
    title+' should begin directly after the colon: '+JSON.stringify(geometry));
  }
  async function expectMarkdownAndAttachment(timeline){
   await expectInlineComment(timeline,'附件测试缺陷','另一成员评论正文');
   assert.equal(await timeline.getByText('另一成员评论正文',{exact:true}).evaluate(node=>node.tagName),'STRONG');
   const comment=timeline.locator('.task-activity-copy').filter({has:page.getByText('附件测试缺陷',{exact:true})});
   assert.deepEqual(await comment.locator('ul > li').allInnerTexts(),['检查日志','复现问题']);
   const [download]=await Promise.all([
    page.waitForEvent('download'),timeline.getByRole('button',{name:'附件：日志.txt',exact:true}).click(),
   ]);
   assert.equal(download.suggestedFilename(),'日志.txt');
  }
  await page.locator('[data-dashboard-widget-tab="notifications"]').click();
  const activity=page.locator('#instrumentActivity');
  const assigneeChange = name => activity.locator('.task-activity-copy > p').filter({hasText:'tester'}).filter({hasText:'负责人'}).filter({hasText:name});
  await assigneeChange('杨旭').waitFor();
  assert.equal(await activity.getByText('缺陷 #100001',{exact:true}).count(),1);
  assert.equal(await assigneeChange('未分配').count(),1);
  assert(!/将负责人改为6|BUG #2|缺陷 #2/.test(await activity.innerText()));
  assert.equal(await activity.getByText('装备的测试用例 · AI 生成 #24',{exact:true}).count(),2);
  assert.equal(await activity.getByText('tester 发起了用例生成：装备的测试用例',{exact:true}).count(),1);
  assert.equal(await activity.getByText('tester 将生成状态改为失败',{exact:true}).count(),1);
  assert(!/AI 任务 #24|将状态改为新建/.test(await activity.locator('article').filter({has:page.locator('[data-message-target="ai_generation_job"]')}).allTextContents().then(rows=>rows.join(' '))));
  await expectInlineComment(activity,'任务短评论','111');
  await expectInlineComment(activity,'缺陷短评论','111');
  await expectMarkdownAndAttachment(activity);
  await activity.locator('img[data-attachment-id="71"]').waitFor({state:'visible'});
  await page.waitForFunction(()=>document.querySelector('#instrumentActivity img[data-attachment-id="71"]').naturalWidth===1);
  assert.equal(await activity.getByText('杨旭 添加了附件',{exact:true}).count(),1);
  assert(aiReads <= 2,'startup and project timeline each read AI references at most once');
  await page.reload();await page.locator('[data-dashboard-widget-tab="notifications"]').click();
  await assigneeChange('杨旭').waitFor();
  await activity.getByRole('button',{name:'装备的测试用例 · AI 生成 #24',exact:true}).first().click();
  await page.waitForFunction(()=>document.body.dataset.activeView==='ai');
  assert.equal(aiDetailReads,1);
  await page.locator('.rail-item[data-view="dashboard"]').click();
  await page.locator('[data-dashboard-widget-tab="notifications"]').click();
  const link=activity.getByRole('button',{name:'缺陷 #100001',exact:true});
  assert.equal(await link.getAttribute('data-message-id'),'2');
  await link.click();
  await page.locator('#bugDetailDrawer.is-open').waitFor();
  assert((await page.locator('#bugDetailDrawer').innerText()).includes('真实缺陷标题'));
  await page.locator('#bugDetailDrawer [data-bug-detail-close]').first().click();
  for(const [kind,title] of [['task','任务短评论'],['bug','缺陷短评论']]){
   await page.locator('.rail-item[data-view="'+kind+'s"]').click();
   await page.locator('[data-'+kind+'-center-filter="activity"]').click();
   const timeline=page.locator('#'+kind+'ActivityTimeline');
   await expectInlineComment(timeline,title,'111');
   if(kind==='bug')await expectMarkdownAndAttachment(timeline);
  }
  assert.deepEqual(errors,[]);
  console.log('PASS real-reference lookup after delayed fetch and reload; business code display retains internal detail target');
 } finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
