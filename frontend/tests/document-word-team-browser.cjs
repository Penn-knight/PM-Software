const assert = require('node:assert/strict');
const path = require('node:path');
const JSZip = require('jszip');
const {chromium} = require('playwright');

(async () => {
  const browser = await chromium.launch({channel:process.env.BROWSER_CHANNEL || 'chrome',headless:true});
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('http://team.test/**', route => {
      const pathname = new URL(route.request().url()).pathname;
      if (pathname === '/') return route.fulfill({contentType:'text/html', body:'<meta charset="utf-8"><main><div id="body" contenteditable="true"></div></main>'});
      return route.fulfill({path:path.join(__dirname,'..',pathname)});
    });
    await page.goto('http://team.test/');
    await page.evaluate(async () => {
      const api = await import('/document-word-team.js'), page = document.querySelector('#body');
      const controller = new AbortController();
      const teamContext = {projectID:8,accountID:42,
        request:async path => {
          if (!path.startsWith('/api/v1/projects/8/')) throw Error('wrong project');
          return {members:[{user_id:42}],users:[{id:42,username:'qa',display_name:'张三'},{id:3,username:'outside'}],
            documents:[{id:9,file_name:'需求.docx'}],task_lists:[{id:1,parent_id:0,name:'父清单'},{id:10,parent_id:1,name:'本期'}]};
        },
        openDocument:id => document.body.dataset.opened = String(id),
        openTaskList:id => document.body.dataset.opened = String(id),
      };
      const options = {teamContext,signal:controller.signal,anchor:page};
      api.mountTeamBlocks({page,...options,changed:()=>document.body.dataset.dirty='true'});
      for (const name of api.teamEntries) {
        const btn = document.createElement('button');btn.textContent = name;
        btn.onclick = async () => {const block = await api.createTeamBlock(name,options); if (block) page.append(block);};
        document.querySelector('main').append(btn);
      }
      window.reopen = () => {
        for (const row of page.querySelectorAll('[data-word-team]')) row.replaceWith(api.sanitizeTeamBlock(row));
      };
    });
    const open = name => page.locator('main >button').filter({hasText:new RegExp('^'+name+'$')}).click();
    const card = type => page.locator('[data-team-type="'+type+'"]');
    const panel = page.locator('dialog[open]');
    for (const [type,label] of [['人员','张三'],['云文档','需求.docx'],['任务清单','本期']]) {
      await open(type);
      if (type === '人员') assert.equal(await panel.getByText('outside').count(),0);
      await panel.getByRole('searchbox').fill(label);
      await panel.getByRole('button',{name:new RegExp(label)}).click();
      await card(type).waitFor();
    }
    await open('群名片');
    await panel.getByRole('button',{name:'使用群分享链接'}).click();
    await panel.getByLabel('标题').fill('研发组'); await panel.getByLabel('群分享链接').fill('https://example.test/group');
    await panel.getByRole('button',{name:'插入'}).click();
    await page.evaluate(async()=>{
      const {sanitizeTeamBlock}=await import('/document-word-team.js');
      const old=document.createElement('div');
      old.dataset.wordTeam=JSON.stringify({type:'投票',title:'发布时间',options:['周一','周二'],votes:{}});
      document.querySelector('#body').append(sanitizeTeamBlock(old));
    });
    await card('投票').click();
    await panel.getByRole('radio',{name:/周二/}).check();
    await panel.getByRole('button',{name:'投票',exact:true}).click();
    await page.evaluate(async()=>{
      const {sanitizeTeamBlock}=await import('/document-word-team.js');
      const old=document.createElement('div');
      old.dataset.wordTeam=JSON.stringify({type:'信息收集',title:'下一次迭代建议',responses:{}});
      document.querySelector('#body').append(sanitizeTeamBlock(old));
    });
    await card('信息收集').click(); await panel.getByLabel('我的回复').fill('先测试');
    await panel.getByRole('button',{name:'提交回复'}).click();
    await open('日期提醒'); await panel.getByLabel('标题').fill('评审');
    await panel.getByRole('button',{name:'插入'}).click();
    await card('日期提醒').waitFor();
    await open('日程');
    await panel.getByText('没有匹配的搜索结果').waitFor();
    await panel.getByRole('searchbox',{name:'搜索日程'}).press('Escape');
    await page.evaluate(async()=>{
      const {sanitizeTeamBlock}=await import('/document-word-team.js');
      const source=document.createElement('div');
      source.dataset.wordTeam=JSON.stringify({type:'日程',title:'版本规划会',start:'2026-11-27T10:00',end:'2026-11-27T10:30'});
      source.dataset.blockId='planning-session';
      document.querySelector('#body').append(sanitizeTeamBlock(source));
    });
    await open('日程');
    const scheduleSearch=panel.getByRole('searchbox',{name:'搜索日程'});
    await scheduleSearch.fill('团建');
    await panel.getByText('没有匹配的搜索结果').waitFor();
    await scheduleSearch.fill('规划');
    await panel.getByRole('button',{name:/版本规划会/}).click();
    await card('日程').nth(1).waitFor();
    await open('会议议程');
    await page.getByRole('columnheader',{name:'议题'}).waitFor();
    await page.evaluate(()=>window.reopen());
    await card('日程').nth(1).click();
    await panel.getByText('版本规划会',{exact:true}).waitFor();
    await panel.getByText(/2026-11-27 10:00.*10:30/).waitFor();
    await panel.getByRole('button',{name:'关闭'}).click();
    const merges = await page.evaluate(async () => {
      const {mergeWordContent} = await import('/document-word.js');
      const node = document.querySelector('[data-team-type="投票"]').cloneNode(true);
      node.dataset.blockId='sample-poll';
      function snapshot(votes) {
        node.dataset.wordTeam = JSON.stringify({...JSON.parse(node.dataset.wordTeam),votes}); return {html:node.outerHTML};
      }
      const merge = mergeWordContent(snapshot({}),snapshot({42:1}),snapshot({24:0}));
      const output = document.createElement('div'); output.innerHTML = merge.content.html;
      return [merge.conflict,JSON.parse(output.firstElementChild.dataset.wordTeam).votes,
        mergeWordContent(snapshot({}),snapshot({42:1}),snapshot({42:0})).conflict];
    });
    assert.deepEqual(merges,[false,{'24':0,'42':1},true]);
    const bytes = await page.evaluate(async()=>{
      const {exportDocumentDocx}=await import('/document-docx-export.js');
      const block=document.querySelector('[data-team-type="投票"]');block.dataset.blockId='poll-comment';
      const blob=await exportDocumentDocx({html:document.querySelector('#body').innerHTML,comments:[{id:'note',blockId:'poll-comment',author:'测试人员',text:'请核对'}]});
      return Array.from(new Uint8Array(await blob.arrayBuffer()));
    });
    const zip=await JSZip.loadAsync(bytes), xml=await zip.file('word/document.xml').async('string');
    assert.match(xml,/周二（1 票）/);
    assert.match(xml,/commentRangeStart/);
    await card('云文档').click();
    assert.equal(await page.locator('body').getAttribute('data-opened'),'9');
    await card('任务清单').click();
    assert.equal(await page.locator('body').getAttribute('data-opened'),'10');
    await card('日期提醒').click();
    const download = page.waitForEvent('download');
    await panel.getByRole('button',{name:'添加到日历'}).click();
    assert.equal((await download).suggestedFilename(),'评审.ics');
    await panel.getByRole('button',{name:'关闭'}).click();
    await page.locator('#body').evaluate(el => el.contentEditable = 'false');
    await card('投票').press('Enter');
    assert.ok(await panel.getByRole('radio',{name:/周二/}).isChecked());
    assert.ok(await panel.getByRole('radio',{name:/周二/}).isDisabled());
    await panel.getByRole('button',{name:'关闭'}).click();
    await card('信息收集').click(); await panel.locator('summary').click();
    await panel.getByText('先测试').waitFor(); assert.equal(await panel.getByText('我的回复').count(),0);
    await page.evaluate(async () => {
      const {createWordEditor} = await import('/document-word.js');
      const root = document.createElement('main');
      document.body.replaceChildren(root);
      const participants = new Map();
      const teamContext = {projectID:8,documentID:99,accountID:42,request:async (url,opt) => {
        if (url.includes('/read-receipts/')) {
          const id = teamContext.accountID;
          if (opt.method === 'PUT') participants.set(id, {id,name:id===42?'张三':'李四'});
          return {participants:[...participants.values()],mine:participants.has(id)};
        }
        return url.endsWith('/members') ? {members:[{user_id:42}],users:[{id:42,username:'qa',display_name:'张三'}]} :
          {documents:[{id:9,file_name:'需求.docx'}]};
      }};
      window.openEditor = async (content, readOnly=false, accountID=42) => {
        window.editor?.destroy();
        teamContext.accountID = accountID;
        window.editor = await createWordEditor({root,content,readOnly,teamContext,author:'测试',onChange(){}});
      };
      await window.openEditor({html:'<p>请查阅</p><p><br></p>'});
    });
    const body = page.locator('[data-word-editor]');
    const first = body.locator('p').first();
    await first.click();
    await page.keyboard.press('End');
    await page.keyboard.type('@');
    const mention = page.getByRole('dialog', {name:'@ 搜索人、文档、群组'});
    await mention.getByRole('searchbox').press('Escape');
    await mention.waitFor({state:'detached'});
    assert.equal(await first.textContent(), '请查阅@');
    await page.keyboard.press('Backspace');
    await page.keyboard.type('@');
    await mention.getByRole('searchbox').fill('需求');
    await mention.getByRole('button',{name:'需求.docx'}).click();
    await first.locator('span[data-team-type="云文档"]').waitFor();
    assert.match(await first.textContent(), /请查阅.*需求.docx/);
    await body.locator('p').last().hover();
    await page.getByRole('button', {name:'插入内容块'}).click();
    await page.getByRole('menuitem',{name:'云文档',exact:true}).click();
    await mention.getByRole('searchbox').fill('张三');
    await mention.getByRole('button',{name:'张三'}).click();
    await body.locator('span[data-team-type="人员"]').waitFor();
    await body.locator('p').last().click();
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    await body.locator('p').last().hover();
    await page.getByRole('button', {name:'插入内容块'}).click();
    await page.getByRole('menuitem',{name:'信息收集',exact:true}).click();
    await body.getByText('暂无人参与').waitFor();
    await body.getByRole('button',{name:'标为已读',exact:true}).click();
    await body.getByText('1 人参与').waitFor();
    await page.evaluate(()=>window.openEditor(window.editor.getContent(),true,43));
    await body.getByText('1 人参与').click();
    await body.getByText('张三',{exact:true}).last().waitFor();
    await body.getByRole('button',{name:'标为已读',exact:true}).click();
    await body.getByText('2 人参与').waitFor();
    await page.evaluate(()=>window.openEditor(window.editor.getContent(),true));
    await body.getByText('2 人参与').waitFor();
    assert.ok(await body.getByRole('button',{name:'已标为已读'}).isDisabled());
    assert.ok(await body.locator('p > span[data-team-type="云文档"]').isVisible());
    assert.ok(await body.locator('p > span[data-team-type="人员"]').isVisible());
    assert.deepEqual(errors,[]);
    console.log('PASS team references, agenda, reminders, calendar export, voting, responses and read-only reopen.');
  } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
