const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
(async()=>{
 const browser=await chromium.launch({channel:'msedge',headless:true});
 try {
  const page=await browser.newPage({viewport:{width:1600,height:1000}});
  const user={id:1,username:'tester',display_name:'测试成员',company_role:'admin',status:'active'};
  const colleague={id:2,username:'other',display_name:'项目同事'};
  const projects=[{id:1,name:'测试项目',owner_id:1},{id:2,name:'其他项目',owner_id:1}];
  const notifications=[
   {id:1,title:'任务指派',content:'请 @测试组 跟进',target_type:'task',target_id:101},
   {id:2,title:'待办提醒',content:'普通已读通知',target_type:'task',target_id:102,read_at:'2026-10-22T10:00:00Z'},
   {id:3,title:'评论提到了你',content:'你在评论中被提及',target_type:'task',target_id:103,target_title:'发布核对',comment_content:'111 请复核'},
   {id:4,title:'评论提到了你',content:'你在评论中被提及',target_type:'bug',target_id:104,target_title:'复测缺陷',comment_content:'**核对复测**\n- 刷新页面',read_at:'2026-10-22T10:00:00Z'},
   {id:7,title:'评论提到了你',content:'你在评论中被提及',target_type:'task',target_id:107,read_at:'2026-10-22T10:00:00Z'},
   {id:5,title:'评论提到了你',content:'你在评论中被提及',project_id:2,target_type:'task',target_id:105,target_title:'二期任务',comment_content:'只在其他项目可见'},
   {id:6,title:'评论提到了你',content:'发给其他成员的提及',receiver_id:2,target_type:'task',target_id:106},
  ].map(item=>({project_id:1,receiver_id:1,actor:colleague,created_at:'2026-10-22T01:00:00Z',...item}));
  const task={id:103,title:'发布核对',project_id:1,status:'new',priority:'P2',created_by:1};
  const bug={...task,id:104,title:'复测缺陷',severity:'major'};
  const history=[
   {id:21,project_id:1,target_type:'task',target_id:201,target_title:'同事维护的发布任务',actor:colleague,action:'due_date_changed',old_value:'2026-10-25',new_value:'2026-10-28'},
   {id:22,project_id:1,target_type:'bug',target_id:202,target_title:'我的回归缺陷',actor:user,action:'status_changed',old_value:'in_progress',new_value:'closed'},
   {id:23,project_id:2,target_type:'task',target_id:203,target_title:'其他项目的任务',actor:colleague,action:'created'},
  ].map(item=>({...item,actor_id:item.actor.id,created_at:'2026-10-22T01:00:00Z'}));
  const reads=[];
  const errors=[];page.on('pageerror',error=>errors.push(error.message));
  await page.addInitScript(user=>{localStorage.setItem('token','fixture');localStorage.setItem('user',JSON.stringify(user));if(!localStorage.getItem('activeProjectId'))localStorage.setItem('activeProjectId','1');localStorage.setItem('activeView','dashboard');},user);
  await page.route('http://messages.test/**',async route=>{
   const url=new URL(route.request().url()), pathname=url.pathname;
   if(pathname.startsWith('/api/')){
    const read=pathname.match(/^\/api\/v1\/notifications\/(\d+)\/read$/);
    if(read && route.request().method()==='POST'){
     const id=Number(read[1]);
     notifications.find(item=>item.id===id).read_at='2026-10-22T10:00:00Z';
     reads.push(id);
     return route.fulfill({json:{ok:true}});
    }
    const project=Number(url.searchParams.get('project_id'));
    if(pathname==='/api/v1/dashboard/activity') {
     return route.fulfill({json:{activity_logs:history.filter(log=>log.project_id===project),has_more:false,next_cursor:0}});
    }
    if(pathname==='/api/v1/notifications') {
     return route.fulfill({json:{notifications:notifications.filter(item=>item.receiver_id===user.id&&item.project_id===project)}});
    }
    if(pathname==='/api/v1/tasks/103')return route.fulfill({json:{task,comments:[],attachments:[],subtasks:[]}});
    if(pathname==='/api/v1/bugs/104')return route.fulfill({json:{bug,comments:[],attachments:[]}});
    return route.fulfill({json:{user,token:'fixture',projects,users:[user,colleague],members:[],tasks:[task],bugs:[bug],task_lists:[],permissions:[],modules:[],versions:[],activity_logs:[],test_cases:[],test_runs:[],field_configurations:[],notifications:[]}});
   }
   const file=path.join(process.cwd(),'frontend',pathname==='/'?'index.html':pathname);
   return route.fulfill({body:fs.readFileSync(file),contentType:({'.html':'text/html','.js':'application/javascript','.mjs':'application/javascript','.css':'text/css','.svg':'image/svg+xml'})[path.extname(file)]||'application/octet-stream'});
  });
  const openCenter=()=>page.locator('[data-dashboard-widget-tab="notifications"]').click();
  const tabs=page.locator('[gs-id="notifications"] .message-tabs');
  const all=tabs.getByRole('button',{name:'全部通知',exact:true});
  const unread=tabs.getByRole('button',{name:'未读',exact:true});
  const mentions=tabs.getByRole('button',{name:'@我的',exact:true});
  const list=page.locator('#dashboardNotificationList');
  const activity=page.locator('#instrumentActivity');
  const ids=()=>list.locator('[data-notification-open]').evaluateAll(buttons=>buttons.map(button=>Number(button.dataset.notificationOpen)).sort((a,b)=>a-b));
  async function expectSelected(button){
   assert.equal(await button.getAttribute('aria-pressed'),'true');
   assert.equal(await tabs.locator('[aria-pressed="true"]').count(),1);
  }
  async function expectTwoLines(root,title,body){
   const link=root.getByRole('button',{name:title,exact:true}).first();
   await link.click({trial:true});
   const copy=link.locator('xpath=ancestor::div[contains(@class,"task-activity-copy")][1]');
   const lines=await copy.evaluate(node=>{
    const [heading,detail]=node.children;
    const first=heading.getBoundingClientRect(),second=detail.getBoundingClientRect();
    const label=heading.querySelector('.task-activity-title-label'),link=heading.querySelector('.task-activity-task-link');
    const badge=label?.getBoundingClientRect(),title=link?.getBoundingClientRect();
    return {title:link?.innerText,label:label?.innerText?.trim()||'',hasIcon:!!label?.querySelector('svg'),body:detail.innerText.replace(/\s+/g,' '),
     beside:!!(badge?.width && title?.width && label.checkVisibility({visibilityProperty:true,opacityProperty:true})
      && heading.firstElementChild===label && label.nextElementSibling===link && title.left>=badge.right-1 && title.left-badge.right<=10
      && Math.min(title.bottom,badge.bottom)>Math.max(title.top,badge.top)),
     badgeBounds:badge?.toJSON(),titleBounds:title?.toJSON(),
     separate:first.height>0&&second.height>0&&second.top>=first.bottom-1};
   });
   assert.equal(lines.title,title);
   assert.equal(lines.label,'');
   assert.ok(lines.hasIcon,'activity/notification heading should display a UI icon');
   assert.ok(lines.beside,'the visible label must sit immediately left of '+title+' '+JSON.stringify([lines.badgeBounds,lines.titleBounds]));
   assert.match(lines.body,body);
   assert.ok(lines.separate,'operator and change details should appear on the second line');
   return copy;
  }
  async function expectMentionBody(title,firstWords) {
   const copy=await expectTwoLines(list,title,/项目同事\s*@了我，发表了评论：/);
   const positions=await copy.evaluate((node,firstWords)=>{
    const detail=node.children[1];
    const walker=document.createTreeWalker(detail,NodeFilter.SHOW_TEXT);
    const nodes=[];
    while(walker.nextNode())nodes.push(walker.currentNode);
    const text=nodes.map(n=>n.data).join('');
    function glyph(offset){
     if(offset<0)return null;
     for(const part of nodes){
      if(offset<part.length){
       const range=document.createRange();
       range.setStart(part,offset);range.setEnd(part,offset+1);
       const box=range.getBoundingClientRect();
       return {left:box.left,right:box.right,y:box.top+box.height/2};
      }
      offset-=part.length;
     }
    }
    return {colon:glyph(text.indexOf('：')),first:glyph(text.indexOf(firstWords)),text};
   },firstWords);
   assert.ok(positions.colon&&positions.first,positions.text);
   assert.ok(Math.abs(positions.first.y-positions.colon.y)<=2,'the original comment starts on the same line as the colon');
   const gap=positions.first.left-positions.colon.right;
   assert.ok(gap>=-1&&gap<=8,'the comment starts immediately after the prefix');
   assert.ok(!positions.text.includes('你在评论中被提及'));
   return copy;
  }
  async function switchProject(id){
   await page.locator('[aria-controls="globalProjectMenu"]').click();
   await page.locator('[data-switch-project="'+id+'"]').click();
  }
  await page.goto('http://messages.test/');
  await openCenter();
  await expectTwoLines(activity,'同事维护的发布任务',/项目同事.*截止.*2026-10-25.*2026-10-28/);
  await expectTwoLines(activity,'我的回归缺陷',/测试成员.*状态.*进行中.*已关闭/);
  assert.deepEqual(await tabs.getByRole('button').allInnerTexts(),['全部通知','未读','@我的']);
  for(const button of [all,unread,mentions]) {
   await button.waitFor();
   assert.ok(await button.evaluate(node=>node.classList.contains('ghost-button')));
  }
  assert.equal(await page.locator('#dashboardMarkAllNotificationsReadButton').count(),0);
  await expectSelected(all);
  assert.equal(await list.isVisible(),false);
  assert.equal(await activity.locator('.task-activity-item').count(),2);
  assert.equal(await unread.getAttribute('title'),'2 条未读通知');
  await mentions.click();
  await expectSelected(mentions);
  assert.equal(await activity.isVisible(),false);
  assert.deepEqual(await ids(),[3,4,7]);
  await expectMentionBody('任务 · 发布核对','111 请复核');
  const rich=await expectMentionBody('缺陷 · 复测缺陷','核对复测');
  assert.equal(await rich.getByText('核对复测',{exact:true}).evaluate(node=>node.tagName),'STRONG');
  assert.deepEqual(await rich.locator('ul > li').allInnerTexts(),['刷新页面']);
  const legacy=await expectTwoLines(list,'任务 #107',/项目同事\s*@了我（历史评论正文未记录）/);
  assert.doesNotMatch(await legacy.innerText(),/你在评论中被提及|发表了评论：\s*$/);
  await list.locator('[data-notification-read="3"]').click();
  await list.locator('[data-notification-read="3"]').waitFor({state:'detached'});
  assert.deepEqual(await ids(),[3,4,7],'read mentions remain in the mentions tab');
  assert.equal(await unread.getAttribute('title'),'1 条未读通知');
  await unread.click();
  await expectSelected(unread);
  assert.deepEqual(await ids(),[1]);
  await expectTwoLines(list,'任务指派',/项目同事.*@测试组/);
  await list.locator('[data-notification-read="1"]').click();
  await list.getByText(/暂无.*未读/).waitFor();
  assert.deepEqual(await ids(),[]);
  assert.equal(await unread.getAttribute('title'),'0 条未读通知');
  await all.click();
  await activity.getByRole('button',{name:'同事维护的发布任务',exact:true}).waitFor();
  assert.equal(await activity.locator('.task-activity-item').count(),2,'marking private notifications read must not remove project activity');
  assert.deepEqual(reads,[3,1]);
  await mentions.click();
  for(const [title,kind,id] of [['任务 · 发布核对','task',103],['缺陷 · 复测缺陷','bug',104]]){
   const link=list.getByRole('button',{name:title,exact:true});
   assert.equal(await link.getAttribute('data-target-id'),String(id));
   const detail=page.waitForResponse(response=>new URL(response.url()).pathname==='/api/v1/'+kind+'s/'+id&&response.ok());
   await link.click();
   await detail;
   const drawer=page.locator('#'+kind+'DetailDrawer.is-open');
   if(await drawer.isVisible())await drawer.locator('[data-'+kind+'-detail-close]').first().click();
   await page.locator('.rail-item[data-view="dashboard"]').click();
   await openCenter();
   await mentions.click();
  }
  await all.click();
  await switchProject(2);
  await activity.getByRole('button',{name:'其他项目的任务',exact:true}).waitFor();
  assert.equal(await activity.locator('.task-activity-item').count(),1);
  await mentions.click();
  await list.locator('[data-notification-open="5"]').waitFor();
  assert.deepEqual(await ids(),[5]);
  await expectMentionBody('任务 · 二期任务','只在其他项目可见');
  notifications.splice(2,3);
  await switchProject(1);
  await page.reload();
  await openCenter();
  await expectSelected(all);
  await activity.getByRole('button',{name:'同事维护的发布任务',exact:true}).waitFor();
  await mentions.click();
  await list.getByText('暂无提及你的通知',{exact:true}).waitFor();
  assert.deepEqual(await ids(),[],'regular notifications and mentions for other members/projects must not fill an empty mentions tab');
  history.length=0;
  await page.reload();
  await openCenter();
  await expectSelected(all);
  await activity.getByText('暂无项目动态',{exact:true}).waitFor();
  assert.equal(await list.isVisible(),false,'an empty project history must not be replaced with private notifications');
  assert.deepEqual(errors,[]);
  console.log('PASS project history, personal mentions and unread notifications, two-line layout, project switching and empty states');
 } finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
