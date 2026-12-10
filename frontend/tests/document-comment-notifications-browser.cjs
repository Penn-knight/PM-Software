const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');

(async () => {
  const browser = await chromium.launch({channel:'chrome'});
  try {
    const page = await browser.newPage({viewport:{width:1500,height:900}});
    page.setDefaultTimeout(6000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('https://doc-comments.test/**', route => {
      const name = new URL(route.request().url()).pathname;
      if (name === '/') return route.fulfill({contentType:'text/html',body:
        '<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/document-office.css"><main></main>'});
      return route.fulfill({path:path.join(__dirname,'..',name)});
    });
    await page.goto('https://doc-comments.test/');
    await page.evaluate(async () => {
      const {createWordEditor} = await import('/document-word.js');
      window.editor = await createWordEditor({root:document.querySelector('main'),readOnly:false,author:'作者',onChange(){},
        content:{html:'<p data-block-id="p1">正文</p>',comments:[
          {id:'root',text:'原文评论',author:'楼主',isGlobal:true},
          {id:'reply',text:'跟帖',parentId:'root',author:'跟帖作者',isGlobal:true},
        ]},
        teamContext:{accountID:1,listMembers:async()=>[
          {id:2,name:'同名',username:'first'}, {id:3,name:'同名',username:'second'},
        ]}});
    });
    const global = page.getByRole('textbox',{name:'全文评论内容'});
    await global.fill('@');
    await page.getByRole('option').filter({hasText:'first'}).click();
    await global.press('End');
    await global.pressSequentially('@');
    await page.getByRole('option').filter({hasText:'second'}).click();
    await global.evaluate(el=>el.setSelectionRange(0,'@同名 '.length));
    await global.press('Backspace');
    await global.press('End');
    await global.pressSequentially('check');
    await global.press('Enter');
    let comment = await page.evaluate(()=>editor.getContent().comments.at(-1));
    assert.equal(comment.authorId,1);
    assert.deepEqual(comment.mentions,[{userId:3,name:'同名',start:0}]);
    const created = comment.id;
    await page.evaluate(()=>editor.setContent(editor.getContent()));
    assert.deepEqual(await page.evaluate(id=>editor.getContent().comments.find(n=>n.id===id).mentions,created),
      [{userId:3,name:'同名',start:0}]);
    const row = page.locator('[data-msg-id="'+created+'"]');
    await row.hover();
    await row.getByRole('button',{name:'更多操作'}).click();
    await page.getByRole('menuitem',{name:'编辑'}).click();
    const edit = page.getByRole('textbox',{name:'编辑评论内容'});
    await edit.fill('不再提及成员');
    await page.getByRole('button',{name:'保存',exact:true}).click();
    await page.waitForFunction(id=>editor.getContent().comments.find(n=>n.id===id)?.text==='不再提及成员',created);
    assert.equal(await page.evaluate(id=>editor.getContent().comments.find(n=>n.id===id).mentions,created),undefined);
    const original = page.locator('[data-msg-id="reply"]');
    await original.hover();
    await original.getByRole('button',{name:'回复',exact:true}).click();
    const reply = page.locator('.word-comment-reply-wrap textarea');
    await reply.fill('回复跟帖作者');
    await reply.press('Enter');
    comment = await page.evaluate(()=>editor.getContent().comments.at(-1));
    assert.equal(comment.parentId,'reply');
    assert.equal(comment.authorId,1);

    await page.evaluate(()=>editor.destroy());
    const openOffice = async ({revision='first', legacy=false, recent=false, newest=false, accountID=3, documentID=1, guest=false}) => {
      const {openDocumentOffice} = await import('/document-office.js');
      window.remoteRevision = revision;
      window.markedRead = [];
      window.badgeRequests = [];
      const content = {html:'<p>正文</p>',comments:[]};
      const actor = {id:17,display_name:'郅朋'};
      window.notices = [
        {id:7,actor_id:17,actor,title:'评论提到了你',comment_content:'@惠光奇 请核对交付日期。',content:'有人提到了你'},
        {id:8,actor_id:18,title:'文档评论回复了你',content:'周三完成复核。'},
        {id:9,actor_id:17,actor,title:'文档更新',content:'讨论.docx 有新版本'},
        {id:10,actor_id:17,actor,title:'文档评论',content:'请确认范围。'},
        {id:11,actor_id:0,title:'文档日期提醒',content:'会议日期已到'},
        {id:12,actor_id:27,title:'评论提到了你',content:'请查收。'},
        {id:13,actor_id:17,actor,title:'历史通知标题',content:'历史通知正文'},
      ];
      if(recent)notices.push(
        {id:14,title:'文档评论',content:'新评论一'},
        {id:15,title:'文档评论',content:'新评论二'},
        {id:16,title:'文档更新',content:'已经读过',read_at:'2026-12-01T10:22:03Z'},
      );
      if(legacy)notices.push({id:19,title:'文档协作邀请',content:'邀请在协作面板处理'});
      if(newest)notices.push({id:17,title:'文档评论',content:'关闭面板后到达'});
      await openDocumentOffice({
        attachment:{id:documentID,file_name:'讨论.docx'},projectID:1,accountID,guest,author:'同名',
        userName:id=>id===18?'惠光奇':'',
        current:()=>true,refresh(){},
        request:async (url,options={}) => {
          if(url.endsWith('/notification-mute'))return {subscribed:false};
          const endpoint = new URL(url,location.href);
          if(endpoint.pathname.endsWith('/notifications')){
            const rows = remoteRevision==='first'?[]:notices;
            if(endpoint.searchParams.get('view')==='badge'){
              const after = Number(endpoint.searchParams.get('after_id'));
              badgeRequests.push(after);
              if(legacy)return {notifications:structuredClone(rows)};
              return {count:rows.filter(row=>!row.read_at && row.id>after).length,
                latest_id:rows.reduce((id,row)=>Math.max(id,row.id),0)};
            }
            if(options.method==='POST'){
              window.markedRead.push(...options.body.ids);
              for(const row of rows)if(options.body.ids.includes(row.id))row.read_at=true;
              return {ok:true};
            }
            if(window.holdList)await new Promise(resolve=>{window.resumeList=resolve;});
            return {notifications:structuredClone(rows)};
          }
          return {kind:'document',revision:remoteRevision,content,can_edit:true,can_share:false};
        }});
    };
    await page.evaluate(openOffice,{});
    const trigger = page.getByRole('button',{name:'消息通知',exact:true});
    const badge = page.locator('.office-notification-badge');
    await trigger.click();
    const bell = page.getByRole('dialog',{name:'当前文档通知'});
    await bell.getByText('暂无通知',{exact:true}).waitFor();
    await page.evaluate(()=>{remoteRevision='second';window.dispatchEvent(new Event('focus'));});
    const rows = bell.locator('.office-notification-list button');
    await bell.getByText('@惠光奇 请核对交付日期。',{exact:true}).waitFor();
    assert.deepEqual(await rows.locator('strong').allTextContents(),[
      '郅朋在文档评论中提到了你','惠光奇回复了你的评论','郅朋更新了文档',
      '郅朋发表了文档评论','文档日期提醒','成员 #27在文档评论中提到了你','历史通知标题',
    ]);
    assert.deepEqual(await rows.locator('span').allTextContents(),[
      '@惠光奇 请核对交付日期。','周三完成复核。','讨论.docx 有新版本',
      '请确认范围。','会议日期已到','请查收。','历史通知正文',
    ]);
    await rows.first().click();
    await bell.locator('.office-notification-list button[data-unread="false"]').first().waitFor();
    assert.deepEqual(await page.evaluate(()=>window.markedRead),[7]);
    assert.equal(await rows.first().getAttribute('data-unread'),'false');
    assert.equal(await rows.nth(1).getAttribute('data-unread'),'true');

    await page.reload();
    await page.evaluate(openOffice,{revision:'second',recent:true,legacy:true});
    await badge.filter({hasText:/^2$/}).waitFor();
    async function checkBellGeometry() {
      const [badgeBox, button, icon, outline, mode, more] = await Promise.all([
        badge.boundingBox(),trigger.boundingBox(),trigger.locator('svg').boundingBox(),trigger.locator('svg path').boundingBox(),
        page.locator('[data-office-mode]').boundingBox(),page.locator('[data-office-more]').boundingBox(),
      ]);
      assert.equal(button.height,mode.height);
      assert.equal(button.width,32);
      assert.equal(button.height,32);
      assert.ok(Math.abs(icon.width-button.width*0.68)<0.05,'Bell width is 68% of the button');
      assert.ok(Math.abs(icon.height-button.height*0.68)<0.05,'Bell height is 68% of the button');
      assert.ok(outline.height>=icon.height*0.8,'Bell drawing fills the icon');
      assert.ok(badgeBox.x+badgeBox.width/2>outline.x+outline.width/2);
      assert.ok(badgeBox.y+badgeBox.height/2<outline.y+outline.height/2);
      assert.ok(outline.x+outline.width-badgeBox.x>=4 && badgeBox.y+badgeBox.height-outline.y>=4,
        'Badge overlaps the upper-right part of the bell');
      assert.ok(badgeBox.x+badgeBox.width<more.x,'Badge leaves the next button clear');
    }
    await checkBellGeometry();
    const [r,g,b] = await badge.evaluate(el=>getComputedStyle(el).backgroundColor.match(/[\d.]+/g).map(Number));
    assert.ok(r>g && r>b);
    await page.evaluate(()=>{window.holdList=true;});
    await trigger.click();
    await page.waitForFunction(()=>typeof window.resumeList==='function');
    assert.equal(await badge.isVisible(),false);
    await page.evaluate(()=>{window.holdList=false;window.resumeList();});
    await bell.getByText('新评论二',{exact:true}).waitFor();
    assert.deepEqual(await page.evaluate(()=>window.markedRead),[]);
    assert.equal(await rows.filter({hasText:'新评论二'}).getAttribute('data-unread'),'true');
    await trigger.click();
    assert.equal(await badge.isVisible(),false);
    await page.evaluate(()=>{
      notices.push({id:17,title:'文档评论',content:'关闭面板后到达'});
      window.dispatchEvent(new Event('focus'));
    });
    await badge.filter({hasText:/^1$/}).waitFor();
    await trigger.click();
    await bell.getByText('关闭面板后到达',{exact:true}).waitFor();
    await trigger.click();
    await page.reload();
    await page.evaluate(openOffice,{revision:'third',recent:true,newest:true});
    await page.waitForFunction(()=>badgeRequests.length>0);
    assert.equal(await page.evaluate(()=>badgeRequests[0]),17);
    assert.equal(await badge.isVisible(),false);
    await page.reload();
    await page.evaluate(openOffice,{revision:'second',recent:true,accountID:4});
    await badge.filter({hasText:/^9$/}).waitFor();
    await page.reload();
    await page.evaluate(openOffice,{revision:'second',recent:true,documentID:2});
    await badge.filter({hasText:/^9$/}).waitFor();
    await page.evaluate(()=>{
      for(let id=20;id<120;id++)notices.push({id,title:'文档评论',content:'角标测试'});
      window.dispatchEvent(new Event('focus'));
    });
    await badge.filter({hasText:'99+'}).waitFor();
    await checkBellGeometry();
    await page.reload();
    await page.evaluate(openOffice,{revision:'second',guest:true});
    assert.equal(await trigger.isVisible(),false);
    assert.deepEqual(await page.evaluate(()=>badgeRequests),[]);
    assert.deepEqual(errors,[]);
    console.log('PASS Chrome document comment identities, replies, notification text, read state and scoped bell counts');
  } finally {
    await browser.close();
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
