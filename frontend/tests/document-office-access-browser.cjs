const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const {chromium} = require('playwright');
const JSZip = require('jszip');

async function checkCollaboratorPreview(page,kind) {
  await page.evaluate(kind=>{void window.mount(kind,'manager',{slowMembers:true});},kind);
  const share=page.getByRole('button',{name:'分享',exact:true});
  const sharing=page.locator('dialog.document-collaborators');
  const previews=sharing.locator('[data-manage] .share-person-avatar');
  const manage=sharing.getByRole('button',{name:'管理协作者'});
  await page.waitForFunction(()=>window.calls.previews===1);
  assert.equal(await page.evaluate(()=>window.calls.members),0);
  await share.click();
  await previews.first().waitFor();
  assert.equal(await previews.count(),1);
  assert.equal(await previews.first().textContent(),'文');
  assert.equal(await previews.first().locator('img').getAttribute('src'),await page.evaluate(()=>window.ownerAvatar));
  assert.deepEqual(await page.evaluate(()=>[window.calls.previews,window.calls.members]),[1,1],
    'opening the panel must join the preview and prefetch the directory exactly once');
  await page.evaluate(()=>window.releasePreview());
  await previews.nth(1).waitFor();
  assert.equal(await previews.nth(1).textContent(),'同');
  await page.keyboard.press('Escape');
  assert.equal(await page.evaluate(()=>window.directorySignal.aborted),true,'closing cancels the pending directory request');

  await page.evaluate(()=>window.holdPreview());
  await share.click();
  await previews.nth(1).waitFor();
  assert.equal(await previews.nth(1).textContent(),'同','reopen must immediately show the last successful preview');
  assert.equal(await page.evaluate(()=>window.calls.members),2,'reopening replaces the cancelled request');
  await page.evaluate(()=>window.releasePreview());
  await sharing.getByRole('searchbox',{name:'搜索成员'}).fill('测试');
  await sharing.getByText('正在加载成员…',{exact:true}).waitFor();
  await sharing.getByRole('searchbox',{name:'搜索成员'}).fill('测试成');
  assert.equal(await page.evaluate(()=>window.calls.members),2,'keystrokes share the pending directory request');
  await page.evaluate(()=>window.releaseMembers());
  await sharing.getByRole('option',{name:'测试成员'}).click();
  await sharing.getByRole('button',{name:'发送',exact:true}).click();
  await sharing.getByText('已添加协作者').waitFor();
  await page.keyboard.press('Escape');
  const previousReads=await page.evaluate(()=>{
    window.holdPreview();
    const original=Date.now;
    Date.now=()=>original()+60000;
    window.restoreTime=()=>{Date.now=original;};
    return window.calls.previews;
  });
  await share.click();
  await page.waitForFunction(n=>window.calls.previews===n+1,previousReads);
  await page.evaluate(()=>window.restoreTime());
  assert.equal(await manage.getAttribute('title'),'管理协作者（3）');
  await manage.click();
  const member=sharing.locator('.share-member-row').filter({hasText:'测试成员'});
  await member.waitFor();
  // Reopen from cache while an older directory snapshot is still in flight.
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  const previousDirectories=await page.evaluate(()=>{window.holdMembers();return window.calls.members;});
  await share.click();
  await manage.click();
  await member.waitFor();
  assert.equal(await page.evaluate(()=>window.calls.members),previousDirectories+1);
  await member.getByRole('button').click();
  await sharing.getByRole('menuitem',{name:'移除',exact:true}).click();
  await member.waitFor({state:'detached'});
  await page.evaluate(()=>window.releaseMembers());
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(resolve)));
  assert.equal(await member.count(),0,'a directory fetched before removal must not restore the removed member');
  await sharing.getByRole('button',{name:'返回分享'}).click();
  await page.keyboard.press('Escape');
  await share.click();
  await previews.nth(1).waitFor();
  assert.equal(await previews.nth(1).textContent(),'同','a removed member must not reappear in the cached preview');
  assert.equal(await manage.getAttribute('title'),'管理协作者（2）');
  await page.evaluate(()=>window.releasePreview());
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(resolve)));
  assert.equal(await manage.getAttribute('title'),'管理协作者（2）','a late pre-revocation preview must be discarded');
  assert.equal(await previews.nth(1).textContent(),'同');
  await manage.click();
  await sharing.locator('.share-member-row').filter({hasText:'同组成员'}).waitFor();
  assert.equal(await member.count(),0);
  assert.deepEqual(await page.evaluate(()=>window.calls.grants.map(g=>g.role)),['reader','remove']);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
}

(async () => {
  const browser = await chromium.launch({channel:process.env.BROWSER_CHANNEL || 'chrome', headless:true});
  try {
    const page = await browser.newPage({viewport:{width:1460,height:900}});
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const frontend = path.resolve(__dirname, '..');
    const index = await fs.readFile(path.join(frontend, 'index.html'), 'utf8');
    const styles = index.match(/<link\b[^>]*rel="stylesheet"[^>]*>/g).join('\n');
    const origin = 'https://office-access.test';
    await page.route(origin + '/**', route => {
      const {pathname} = new URL(route.request().url());
      if (pathname === '/') return route.fulfill({contentType:'text/html; charset=utf-8',
        body:'<!doctype html><meta charset="utf-8">' + styles + '<body class="ui-a-theme" data-account-theme="apple"></body>'});
      return route.fulfill({path:path.join(frontend, pathname)});
    });
    await page.goto(origin);
    await page.evaluate(async () => {
      const {openDocumentOffice, dismissDocumentOffice} = await import('/document-office.js');
      Object.defineProperty(navigator, 'clipboard', {
        value:{writeText:async value => { window.calls.copied = value; }}
      });
      window.mount = async (kind, role, {slowMembers=false}={}) => {
        dismissDocumentOffice({clearDrafts:true});
        window.role = role;
        window.calls = {previews:0,members:0, linkReads:[], grants:[], history:0, downloaded:null, uploaded:null, copied:null, visits:0};
        const privacy={record_visits:true,show_avatar:true};
        const id = kind === 'document' ? 10 : 20;
        const name = kind === 'document' ? '记录.docx' : '预算.xlsx';
        window.ownerAvatar='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a5wsAAAAASUVORK5CYII=';
        const members=[{id:1,display_name:'文件作者',is_owner:true,avatar_url:window.ownerAvatar},
          {id:9,username:'tester',display_name:'测试成员',can_toggle:true,can_invite:true,invited:false}];
        if(slowMembers)members.push({id:12,display_name:'同组成员',can_invite:true,invited:true,role:'reader'});
        let previewGate,memberGate;
        window.holdPreview=()=>{previewGate=new Promise(resolve=>{window.releasePreview=()=>{previewGate=null;resolve();};});};
        window.holdMembers=()=>{memberGate=new Promise(resolve=>{window.releaseMembers=()=>{memberGate=null;resolve();};});};
        if(slowMembers){window.holdPreview();window.holdMembers();}
        const content = kind === 'document' ? {html:'<p>项目记录</p>',comments:[]} :
          {version:1,order:['first'],sheets:{first:{name:'数据',cells:{B3:{t:'s',v:'预算'}}}}};
        await openDocumentOffice({
          attachment:{id,file_name:name,uploaded_by:1,created_at:'2026-11-27T08:00:00Z'},projectID:1,accountID:7,
          author:'成员',creatorName:'文件作者',creatorAvatar:window.ownerAvatar,current:()=>true,
          shareURL:location.origin + '/?documentProject=1&document=' + id + '&openFile=1',
          request:async (url, options={}) => {
            if (window.role === 'denied') throw Object.assign(new Error('权限已被收回'),{status:403});
            if (url.endsWith('/documents') && options.method==='PATCH') {
              window.calls.renamed=options.body;
              return {};
            }
            if (url.endsWith('/share-link')) {
              if((options.method || 'GET')!=='GET')throw new Error('打开分享面板不应修改链接权限');
              window.calls.linkReads.push(url);
              return {role:'off',has_password:false};
            }
            if(url.endsWith('/collaborators?view=preview')){
              window.calls.previews++;
              if(window.role!=='manager')throw new Error('普通成员不应预取协作者头像');
              if(!slowMembers)return {members:structuredClone(members)}; // Older servers ignore the preview query.
              const invited=members.filter(m=>m.is_owner || m.invited);
              const result={preview:invited.slice(0,2).map(({id,display_name,avatar_url})=>({id,display_name,avatar_url})),count:invited.length};
              if(previewGate)await previewGate;
              return result;
            }
            if (url.endsWith('/collaborators')) {
              if(options.method!=='PATCH')window.calls.members++;
              if (window.role !== 'manager') throw new Error('普通成员不应请求协作者管理接口');
              if (options.method === 'PATCH') {
                window.calls.grants.push(options.body);
                const member=members.find(m=>m.id===options.body.user_id);
                Object.assign(member,{role:options.body.role,invited:options.body.role!=='remove',can_delete:options.body.can_delete});
                return {};
              }
              const result={members:structuredClone(members)};
              window.directorySignal=options.signal;
              if(memberGate)await memberGate;
              return result;
            }
            if (url.endsWith('/subscription') || url.endsWith('/comment-subscription')) return {subscribed:false};
            if(url.endsWith('/visits')) {window.calls.visits++;return {ok:true};}
            if(url.endsWith('/visitors'))return {visitors:[]};
            if(url.endsWith('/visit-privacy'))return Object.assign(privacy,options.body);
            if(url.endsWith('/info')) return {owner:'文件作者',file_size:2048,privacy:{...privacy},visits:{people:3,visits:5,new_people:1,today_visits:2}};
            if(url.endsWith('/references'))return {outgoing:[{id:15,file_name:'需求.docx'}],references:[{id:17,file_name:'复盘.docx'}]};
            if (!url.includes('/editor')) throw new Error('未知请求 ' + url);
            // Keep a local edit dirty even if autosave fires during the copy-name dialog.
            if (options.method === 'PUT') return new Promise((resolve,reject)=>
              options.signal.addEventListener('abort',()=>reject(new DOMException('已关闭','AbortError')),{once:true}));
            return {kind,content,revision:'v1',can_share:window.role==='manager',can_edit:window.role!=='reader'};
          },
          history:async () => {window.calls.history++;},
          readFile:async () => new Blob(['saved file']),
          download:async (blob,fileName) => {
            window.calls.downloaded={bytes:[...new Uint8Array(await blob.arrayBuffer())],name:fileName};
          },
          uploadDocumentFile:async file=>{
            window.calls.uploaded={bytes:[...new Uint8Array(await file.arrayBuffer())],name:file.name};
            return location.origin+'/?documentProject=1&document=30&openFile=1';
          },
          refresh:()=>{}
        });
      };
    });
    const share = page.getByRole('button',{name:'分享',exact:true});
    const more = page.locator('[data-office-more]');
    const sharing = page.locator('dialog.document-collaborators');
    const menuItem = name => page.getByRole('menuitem',{name,exact:true});
    const radio = name => page.getByRole('menuitemradio',{name,exact:true});
    async function checkFileBytes(bytes,kind,isDraft) {
      const buffer=Buffer.from(bytes);
      if (!isDraft) return assert.equal(buffer.toString(),'saved file');
      const zip=await JSZip.loadAsync(buffer);
      const part=kind==='document' ? 'word/document.xml' : 'xl/worksheets/sheet1.xml';
      const xml=await zip.file(part).async('string');
      const strings=zip.file('xl/sharedStrings.xml');
      assert.match(xml+(strings?await strings.async('string'):''),/未保存的草稿/);
    }
    for (const kind of ['document','spreadsheet']) {
      await checkCollaboratorPreview(page,kind);
      const isWord = kind === 'document';
      const mode = page.getByRole('button',{name:isWord?'文档模式':'表格模式',exact:true});
      const sheetCell = page.locator('[data-address="B3"]');
      for (const role of ['manager','editor','reader']) {
        await page.evaluate(([kind,role])=>mount(kind,role), [kind,role]);
        if (role === 'manager') {
          const actions=page.getByRole('group',{name:'文件操作'});
          const geometry=await actions.evaluate(el=>[...el.querySelectorAll(':scope > button,:scope > div > button')].map(b=>{
            const rect=b.getBoundingClientRect(),css=getComputedStyle(b);
            return {name:b.getAttribute('aria-label')||b.textContent.trim(),width:rect.width,height:rect.height,
              left:rect.left,right:rect.right,color:css.backgroundColor,font:css.fontSize};
          }));
          assert.deepEqual(geometry.map(b=>b.name),isWord?['分享','文档模式','消息通知','更多']:['分享','消息通知','更多']);
          assert.deepEqual(geometry.map(b=>[b.width,b.height]),isWord?[[80,28],[84,28],[32,28],[32,28]]:[[80,28],[32,28],[32,28]]);
          assert.deepEqual(geometry.slice(1).map((b,i)=>b.left-geometry[i].right),isWord?[8,8,8]:[8,8]);
          const shareColor=await actions.evaluate(el=>{
            const sample=document.createElement('span');
            sample.style.backgroundColor='var(--theme-btn-bg, var(--ui-brand))';
            el.append(sample);
            const color=getComputedStyle(sample).backgroundColor;
            sample.remove();
            return color;
          });
          assert.notEqual(shareColor,'rgba(0, 0, 0, 0)');
          assert.equal(geometry[0].color,shareColor);
          assert.equal(geometry[0].font,'13px');
          assert.equal((await page.locator('.office-bar').boundingBox()).height,64);
          if (process.env.OFFICE_HEADER_SCREENSHOTS) {
            await actions.screenshot({path:path.join(process.env.OFFICE_HEADER_SCREENSHOTS,kind+'-header.png')});
          }
        }
        await share.click();
        await sharing.waitFor();
        const manager = role === 'manager';
        assert.equal(await sharing.getByRole('searchbox').count(), manager ? 1 : 0);
        if(manager){
          await page.waitForFunction(()=>document.querySelector('dialog.document-collaborators [data-manage]')?.title==='管理协作者（1）');
          assert.equal(await sharing.locator('[data-manage] .share-person-avatar').count(),1,
            'on older servers uninvited directory entries must not become avatar previews');
        }
        await sharing.getByRole('button',{name:'复制链接'}).click();
        assert.deepEqual(await page.evaluate(()=>window.calls.linkReads),
          ['/api/v1/projects/1/documents/' + (isWord?'10':'20') + '/share-link']);
        assert.equal(await sharing.locator('[data-scope]').isVisible(),false);
        assert.equal(await sharing.locator('[data-settings],[data-secure-link]').count(),0);
        assert.equal(await sharing.locator('[data-access-error]').textContent(),'');
        assert.equal(await page.evaluate(()=>window.calls.copied),
          origin + '/?documentProject=1&document=' + (isWord?'10':'20') + '&openFile=1');
        if (manager) {
          await sharing.getByRole('button',{name:'管理协作者'}).click();
          assert.ok(await sharing.getByRole('button',{name:'仅受邀成员可访问'}).isEnabled());
          await sharing.getByRole('button',{name:'返回分享'}).click();
          await sharing.getByRole('searchbox').fill('测试');
          await sharing.getByRole('option',{name:'测试成员',exact:true}).click();
          await sharing.getByRole('button',{name:'发送',exact:true}).click();
          await sharing.getByText('已添加协作者').waitFor();
          assert.deepEqual(await page.evaluate(()=>window.calls.grants), [{user_id:9,role:'reader',can_delete:false,notify:true}]);
          assert.equal(await sharing.locator('[data-member-retry]').isVisible(),false);
        } else {
          assert.deepEqual(await page.evaluate(()=>[window.calls.previews,window.calls.members]),[0,0]);
        }
        await page.keyboard.press('Escape');
        if (!isWord) {
          assert.equal(await mode.count(),0);
          await sheetCell.click();
        }
        if (isWord && role !== 'reader') {
          await mode.click();
          assert.equal(await radio('修订').count(), isWord ? 1 : 0);
          await radio('阅读').click();
        }
        if (isWord) assert.equal(await page.getByRole('textbox',{name:'文档正文'}).isEditable(), false);
        else if (role === 'reader') {
          assert.equal(await sheetCell.getAttribute('aria-selected'), 'true');
          await sheetCell.dblclick();
          assert.equal(await page.getByRole('textbox',{name:'编辑 B3',exact:true}).count(), 0);
        }
        if(isWord && manager) {
          await more.click();
          const fileMenu=page.getByRole('menu',{name:'更多操作'});
          assert.deepEqual(await fileMenu.locator('button').evaluateAll(items=>items.map(b=>b.querySelector('span').textContent)),
            ['页宽设置','演示模式','关注文档更新','关注文档评论','查找和替换','添加快捷方式到','移动到','添加到“置顶”','添加到收藏','保存为我的模板','创建副本','下载为','翻译为英语','打印','另存为版本','文档小组件','文档信息','提及的人','历史记录','历史评论','更多','删除']);
          assert.equal(Math.round((await fileMenu.boundingBox()).width),202);
          await menuItem('页宽设置').click();
          await radio('较宽').click();
          assert.equal(await page.locator('#documentOfficeEditor').getAttribute('data-word-width'),'wide');
          await more.click();await menuItem('文档小组件').click();
          const widgets=page.getByRole('menu',{name:'文档小组件',exact:true});
          assert.deepEqual(await widgets.locator('button').allTextContents(),
            ['批量格式设置','文字排版助手','词条助手','飞书快译','更多小组件','管理小组件']);
          await page.keyboard.press('Escape');await page.keyboard.press('Escape');
          await more.click();await menuItem('演示模式').click();
          const presentation=page.getByRole('dialog',{name:'演示模式',exact:true});
          await presentation.getByText('项目记录',{exact:true}).waitFor();
          await presentation.press('Escape');
          await more.click();await menuItem('历史评论').click();
          const comments=page.getByRole('dialog',{name:'历史评论',exact:true});
          await comments.getByText('暂无历史评论').waitFor();await comments.press('Escape');
          for(const format of ['PDF','Markdown']){
            await page.evaluate(()=>{window.calls.downloaded=null;});
            await more.click();await menuItem('下载为').click();
            assert.deepEqual(await page.getByRole('menu',{name:'下载为',exact:true}).locator('button').allTextContents(),['Word','PDF','Markdown']);
            await menuItem(format).click();await page.waitForFunction(()=>Boolean(window.calls.downloaded));
            const exported=await page.evaluate(()=>window.calls.downloaded);
            if(format==='PDF'){
              assert.equal(exported.name,'记录.pdf');const data=Buffer.from(exported.bytes).toString('latin1');
              assert.ok(data.startsWith('%PDF-1.4'));assert.match(data,/\/Subtype \/Image/);assert.match(data,/%%EOF/);
            }else{
              assert.equal(exported.name,'记录.md');assert.match(Buffer.from(exported.bytes).toString(),/# 记录\n\n项目记录/);
            }
          }
        }
        if(isWord) {await more.click();await menuItem('查找和替换').click();}
        else await page.locator('[data-sheet-find]').click();
        const find=page.locator('#officeFindPanel');
        await find.getByLabel('查找内容').fill(isWord?'项目记录':'预算');
        assert.match(await find.getByRole('status').innerText(),/1 \/ 1/);
        assert.equal(await find.getByLabel('替换为').isVisible(),false);
        assert.equal(await find.locator('[data-find-toggle]').isVisible(),!isWord && role !== 'reader');
        await find.getByRole('button',{name:'关闭查找'}).click();
        if (role === 'reader') {
          if (isWord && await mode.isEnabled()) {
            await mode.click();
            assert.ok(!await radio('编辑').count() || !await radio('编辑').isEnabled());
            await page.keyboard.press('Escape');
          }
        } else {
          if (isWord) {
            await mode.click();
            await radio('编辑').click();
            assert.ok(await page.getByRole('textbox',{name:'文档正文'}).isEditable());
          }
          else {
            assert.equal(await sheetCell.getAttribute('aria-selected'), 'true');
            await sheetCell.dblclick();
            await page.getByRole('textbox',{name:'编辑 B3',exact:true}).press('Escape');
          }
        }
        await more.click();
        assert.ok((await more.locator('svg').boundingBox()).width>=16,'More icon shrank inside its button');
        assert.equal(await menuItem('权限设置').count(),0);
        assert.equal(await menuItem('创建副本').isEnabled(),role!=='reader');
        if (manager) {
          await page.keyboard.press('Escape');await share.click();
          await sharing.getByRole('button',{name:'管理协作者'}).click();
          await sharing.getByRole('button',{name:'返回分享'}).waitFor();
          const owner=sharing.locator('.share-member-row').filter({hasText:'文件作者'});
          assert.equal(await owner.locator('.share-owner-badge').innerText(),'所有者');
          assert.ok(await owner.getByText('可管理',{exact:true}).isVisible());
          await sharing.getByRole('button',{name:'返回分享'}).click();
          await page.keyboard.press('Escape');
          await more.click();
        }
        await menuItem('历史记录').click();
        assert.equal(await page.evaluate(()=>window.calls.history), 1);
        await more.click();
        await menuItem('文档信息').click();
        const info=page.getByRole('dialog',{name:'文档信息',exact:true});
        await info.getByText('2 KB',{exact:true}).waitFor();
        await info.getByText('文件作者',{exact:true}).first().waitFor();
        if (!isWord) {
          if (manager) {
            await page.setViewportSize({width:1258,height:893});
            await info.evaluate(el=>Promise.all(el.getAnimations().map(animation=>animation.finished)));
            const box=await info.boundingBox();
            for(const [key,value] of Object.entries({x:209,y:165.5,width:840,height:562})) {
              assert.ok(Math.abs(box[key]-value)<=1,'document information '+key+' = '+box[key]);
            }
            const head=await info.locator('header').boundingBox();
            const selectedTab=await info.getByRole('tab',{name:'信息与数据'}).boundingBox();
            const card=await info.locator('dl > div').first().boundingBox();
            assert.equal(head.height,72);
            assert.equal(selectedTab.x-box.x,12);assert.equal(selectedTab.y-box.y,86);assert.equal(selectedTab.height,46);
            assert.equal(card.x-box.x,248);assert.equal(card.width,278);assert.equal(card.height,40);
            await page.setViewportSize({width:1460,height:900});
          }
          await info.getByText('今日新增 2',{exact:true}).waitFor();
          await info.getByRole('tab',{name:'隐私设置'}).click();
          const avatarSwitch=info.getByRole('switch',{name:'展示访问头像'});
          await avatarSwitch.click();
          assert.equal(await avatarSwitch.getAttribute('aria-checked'),'false');
          await info.getByRole('tab',{name:'信息与数据'}).click();
          assert.equal(await page.evaluate(()=>window.calls.visits),1);
        }
        if (manager) await page.keyboard.press('Escape');
        else await info.getByRole('button',{name:'关闭'}).click();
        await info.waitFor({state:'hidden'});
        await page.waitForFunction(()=>document.activeElement?.matches('[data-office-more]'));
        const isDraft=role==='editor';
        if (isDraft) {
          if (isWord) await page.getByRole('textbox',{name:'文档正文'}).fill('未保存的草稿');
          else {
            await sheetCell.dblclick();
            const draft=page.getByRole('textbox',{name:'编辑 B3',exact:true});
            await draft.fill('未保存的草稿');await draft.press('Enter');
          }
        }
        if (role!=='reader') {
          await more.click();
          await menuItem('创建副本').click();
          const prompt=page.getByRole('dialog',{name:'创建副本'});
          const expectedName=isWord?'分享副本.docx':'分享副本.xlsx';
          await prompt.getByRole('textbox').fill(isWord?'分享副本':expectedName);
          await prompt.getByRole('button',{name:'确定',exact:true}).click();
          await page.waitForFunction(()=>window.calls.uploaded);
          const copy=await page.evaluate(()=>window.calls.uploaded);
          assert.equal(copy.name,expectedName);
          await checkFileBytes(copy.bytes,kind,isDraft);
        }
        await page.evaluate(()=>{window.calls.downloaded=null;});
        await more.click();
        await menuItem('下载为').click();
        await page.locator('[role=menu] [data-command="'+(isWord?'docx':'xlsx')+'"]').click();
        await page.waitForFunction(()=>window.calls.downloaded);
        const downloaded=await page.evaluate(()=>window.calls.downloaded);
        assert.equal(downloaded.name, isWord ? '记录.docx' : '预算.xlsx');
        await checkFileBytes(downloaded.bytes,kind,isDraft);
        const title=page.locator('#documentOfficeName');
        assert.equal(await title.innerText(),isWord?'记录':'预算');
        assert.equal(await title.getAttribute('role'),manager?'button':null);
        if(manager){
          const ext=isWord?'.docx':'.xlsx';
          await title.click();
          const rename=page.getByRole('textbox',{name:'重命名文档'});
          await rename.fill('评审.v2'+ext);
          await rename.press('Enter');
          await rename.waitFor({state:'detached'});
          assert.equal(await title.innerText(),'评审.v2');
          assert.equal(await page.evaluate(()=>window.calls.renamed.name),'评审.v2'+ext);
          await more.click();await menuItem('创建副本').click();
          const prompt=page.getByRole('dialog',{name:'创建副本'});
          assert.equal(await prompt.getByRole('textbox').inputValue(),'评审.v2 - 副本');
          await prompt.getByRole('button',{name:'取消',exact:true}).click();
          await page.evaluate(()=>{window.calls.downloaded=null;});
          await more.click();await menuItem('下载为').click();
          await page.locator('[role=menu] [data-command="'+ext.slice(1)+'"]').click();
          await page.waitForFunction(()=>window.calls.downloaded);
          assert.equal(await page.evaluate(()=>window.calls.downloaded.name),'评审.v2'+ext);
        }
      }
      await page.evaluate(kind=>mount(kind,'manager'),kind);
      await share.click();
      await sharing.getByRole('searchbox').waitFor();
      await page.evaluate(()=>{
        window.role='denied';
        window.dispatchEvent(new Event('focus'));
      });
      await sharing.waitFor({state:'hidden'});
      assert.equal(await page.locator('[data-office-stage]').evaluate(stage=>stage.inert), true);
      assert.ok(!await share.isVisible() || !await share.isEnabled());
      assert.equal(await page.locator('[data-office-stage]').innerText(),'');
    }
    await page.evaluate(async()=>{
      await mount('document','manager');
      Object.defineProperty(window,'LanguageDetector',{configurable:true,value:{create:async()=>({detect:async()=>[{detectedLanguage:'zh'}],destroy(){}})}});
      Object.defineProperty(window,'Translator',{configurable:true,value:{availability:async()=>'available',create:async()=>({translate:async t=>'Translated '+t,destroy(){}})}});
    });
    const source=page.getByRole('textbox',{name:'文档正文'});
    await source.fill('');
    await more.click();await menuItem('翻译为英语').click();
    const checker=page.getByRole('complementary',{name:'翻译校验助手'});
    await checker.getByText('暂无可校验的翻译内容').waitFor();
    assert.equal(await checker.getByLabel('翻译目标语言').locator('option').count(),24);
    await source.fill('验收项目');
    const insertAll=checker.getByRole('button',{name:'插入全部译文'});
    await checker.getByRole('textbox',{name:'译文'}).waitFor();
    await insertAll.click();assert.match(await source.innerText(),/验收项目\s+Translated 验收项目/);
    await source.press('Control+z');assert.equal(await source.innerText(),'验收项目');
    assert.equal(await source.locator('p').getAttribute('data-block-author'),'成员');
    await more.click();await menuItem('更多').click();
    await menuItem('在段落前显示作者').click();
    assert.equal(await source.locator('p').evaluate(n=>getComputedStyle(n,'::after').content),'"成员"');
    await more.click();await menuItem('更多').click();await menuItem('显示引用列表').click();
    const refs=page.getByRole('region',{name:'引用列表'});
    await refs.getByRole('link',{name:'需求.docx'}).waitFor();
    assert.match(await refs.getByRole('link',{name:'复盘.docx'}).getAttribute('href'),/document=17/);
    await more.click();await menuItem('更多').click();await menuItem('显示引用列表').click();
    await refs.waitFor({state:'detached'});
    await more.click();await menuItem('翻译为英语').click();await checker.getByRole('button',{name:'退出'}).click();
    for (const width of [375,320]) {
      await page.setViewportSize({width,height:730});
      for (const kind of ['document','spreadsheet']) {
        await page.evaluate(kind=>mount(kind,'manager'),kind);
        const mode=page.getByRole('button',{name:kind==='document'?'文档模式':'表格模式'});
        await share.click();
        await sharing.waitFor();
        await page.keyboard.press('Escape');
        if (kind === 'document') {
          await mode.click();
          await radio('阅读').click();
        } else assert.equal(await mode.count(),0);
        await more.click();
        const menuBox=await page.getByRole('menu',{name:'更多操作'}).boundingBox();
        assert.ok(menuBox.x>=0 && menuBox.x+menuBox.width<=width+1,
          kind+' more menu exceeds '+width+'px viewport: '+JSON.stringify(menuBox));
        await menuItem('历史记录').click();
        if (kind==='spreadsheet') {
          const tab=page.getByRole('tab',{name:'数据',exact:true});
          await tab.click();
          const tabBox=await tab.boundingBox(), shareBox=await share.boundingBox();
          assert.ok(tabBox.x+tabBox.width<=shareBox.x || tabBox.y>=shareBox.y+shareBox.height,
            'Sheet tab covered by shared header at '+width+'px: '+JSON.stringify({tabBox,shareBox}));
        }
      }
    }
    assert.deepEqual(errors, []);
    console.log('PASS DOCX/XLSX roles, sharing, modes, sheet selection, history, download, revoked access and narrow-screen menus.');
  } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
