const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require('playwright');

async function checkLinkControls(page,dialog,fileName) {
  const scope=dialog.locator('[data-scope]'),role=dialog.locator('[data-role]');
  const choose=async (button,label)=>{
    await button.click();
    const item=dialog.getByRole('menuitemradio',{name:label,exact:true});
    assert.deepEqual(await item.evaluate(el=>{
      const css=getComputedStyle(el);
      return [el.offsetHeight,css.fontSize,css.paddingLeft,css.paddingRight];
    }),[32,'14px','10px','10px']);
    await item.click();
  };
  const latest=()=>page.evaluate(()=>window.linkUpdates.at(-1));
  assert.equal(await dialog.locator('[data-settings],[data-secure-link]').count(),0);
  await dialog.getByRole('button',{name:'管理协作者'}).click();
  const rows=dialog.locator('.share-member-row');
  await rows.first().waitFor();
  assert.equal(await dialog.locator('.share-members-caption').innerText(),'所有可访问此文档的用户');
  assert.equal(await rows.count(),1);
  assert.equal(await rows.locator('.share-owner-badge').innerText(),'所有者');
  assert.equal(await rows.locator('.share-member-group').innerText(),'项目负责人');
  assert.ok(await rows.getByText('可管理',{exact:true}).isVisible());
  assert.equal(await rows.getByRole('button').count(),0);
  assert.ok(await dialog.getByRole('button',{name:'添加协作者'}).isVisible());
  await dialog.getByRole('heading',{name:'链接分享'}).waitFor();
  const password=dialog.locator('[data-password]');
  const form=dialog.locator('[data-password-form]');
  const input=form.getByLabel('访问密码');
  assert.equal(await password.isEnabled(),false);
  await choose(scope,'互联网获得链接的人');
  assert.deepEqual(await latest(),{role:'reader'});
  await choose(role,'可编辑');
  assert.deepEqual(await latest(),{role:'editor'});
  await password.click();
  await form.waitFor();
  const generated=await input.inputValue();
  const validPassword=value=>value.length>=8 && value.length<=18 && /^[!-~]+$/.test(value) &&
    [/[a-z]/i,/\d/,/[^a-z\d]/i].filter(category=>category.test(value)).length>=2;
  assert.ok(validPassword(generated));
  assert.deepEqual(await latest(),{password:generated});
  const copiedText=()=>page.evaluate(()=>window.copied);
  assert.ok((await copiedText()).includes(generated));
  assert.ok((await copiedText()).includes('/shared-office.html#'));
  await form.getByRole('button',{name:'修改密码'}).click();
  await form.getByRole('button',{name:'随机生成'}).click();
  const random=await input.inputValue();
  assert.ok(validPassword(random));
  assert.notEqual(random,generated);
  await input.fill('123456789');
  await form.getByRole('button',{name:'保存密码'}).click();
  assert.deepEqual(await latest(),{password:generated});
  const saved='QA-2026-aa';
  await input.fill(saved);
  await form.getByRole('button',{name:'保存密码'}).click();
  assert.deepEqual(await latest(),{password:saved});
  await form.getByRole('button',{name:'复制链接与密码'}).click();
  assert.ok((await copiedText()).includes(saved));
  await form.getByRole('button',{name:'关闭',exact:true}).click();
  await dialog.getByRole('button',{name:'返回分享'}).click();
  assert.equal(await scope.isVisible(),false);
  await dialog.getByRole('button',{name:'复制链接',exact:true}).click();
  const url=new URL(await page.evaluate(()=>window.copied));
  assert.equal(url.origin,'https://share.test');
  assert.equal(url.pathname,'/shared-office.html');
  assert.equal(url.hash,'#'+'a1'.repeat(32));
  assert.ok(!url.searchParams.has('documentProject') && !url.href.includes('QA-2026'));
  await page.keyboard.press('Escape');
  await page.evaluate(name=>window.openShare(name,false,false),fileName);
  assert.ok(await scope.isHidden());
  assert.ok(await role.isHidden());
  assert.equal(await dialog.getByRole('button',{name:'权限设置'}).count(),0);
  assert.equal(await dialog.locator('[data-secure-link]:visible,[data-password]:visible').count(),0);
  await dialog.getByRole('button',{name:'复制链接',exact:true}).click();
  assert.equal(await page.evaluate(()=>window.copied),url.href);
  await page.keyboard.press('Escape');
  await page.evaluate(name=>window.openShare(name,true,true),fileName);
  await dialog.getByRole('button',{name:'管理协作者'}).click();
  await password.click();
  assert.equal(await input.inputValue(),saved);
  await form.getByRole('button',{name:'关闭密码'}).click();
  assert.deepEqual(await latest(),{password:''});

  await choose(role,'可阅读');
  await choose(scope,'仅受邀成员可访问');
  assert.deepEqual(await latest(),{role:'off'});
  await dialog.getByRole('button',{name:'返回分享'}).click();
  await dialog.getByRole('button',{name:'复制链接',exact:true}).click();
  assert.equal(await page.evaluate(()=>window.copied),'https://share.test/?documentProject=8&document=22');
}

(async () => {
  const browser = await chromium.launch({channel:process.env.BROWSER_CHANNEL || 'chrome'});
  try {
    const page = await browser.newPage({viewport:{width:390,height:650}});
    const index=await fs.readFile(path.join(__dirname,'..','index.html'),'utf8');
    const styles=index.match(/<link\b[^>]*rel="stylesheet"[^>]*>/g).join('\n');
    await page.route('https://share.test/**', route => {
      const {pathname} = new URL(route.request().url());
      if (pathname !== '/') return route.fulfill({path:path.join(__dirname, '..', pathname)});
      return route.fulfill({contentType:'text/html; charset=utf-8',body:
        '<!doctype html><meta charset="utf-8">'+styles+'<body class="ui-a-theme" style="--theme-accent:green;--theme-ink:green"><button aria-haspopup="dialog" aria-expanded="false">分享</button>'});
    });
    await page.goto('https://share.test/');
    await page.evaluate(async () => {
      (await import('/compact-dropdown.js')).mountCompactDropdowns(document);
      const {openDocumentCollaborators} = await import('/document-collaborators.js');
      window.linkUpdates = [];
      let linkRole='off', password='';
      const token='a1'.repeat(32);
      Object.defineProperty(navigator, 'clipboard', {value:{
        writeText:async text => { window.copied = text; },
      }});
      window.openShare = (fileName, canEdit, canManage) => openDocumentCollaborators({
        path:'/collaborators', linkPath:'/share-link', fileName, canManage, canEdit, signal:new AbortController().signal,
        trigger:document.querySelector('button'), shareURL:'https://share.test/?documentProject=8&document=22',
        request:async (url, options={}) => {
          if(url==='/share-link') {
            if(options.method==='PUT') {
              if(!canManage)throw new Error('没有管理此文件的权限');
              const update=options.body;
              window.linkUpdates.push(update);
              if(Object.hasOwn(update,'role'))linkRole=update.role;
              if(Object.hasOwn(update,'password'))password=update.password;
              if(linkRole==='off')password='';
            }
            return {role:linkRole,token:linkRole==='off'?'':token,has_password:Boolean(password),
              ...(canManage && password ? {password} : {})};
          }
          if(url !== '/collaborators') throw new Error('Unexpected request');
          if(options.method === 'PATCH') {
            window.patch = options.body;
            if(window.deny) throw new Error('没有管理此文件协作者的权限');
            return {can_edit:options.body.can_edit};
          }
          return {can_delete:true,members:[
            {id:1,display_name:'负责人',project_role:'owner',is_owner:true,can_edit:true,can_toggle:false,can_invite:false},
            {id:2,display_name:'同事',username:'colleague',can_edit:false,can_toggle:true,can_invite:true},
            {id:3,display_name:'测试成员',username:'tester',can_invite:true},
            ...(window.extraMembers || []),
          ]};
        },
      });
    });
    const dialog=page.locator('dialog.document-collaborators');
    const shareTrigger=page.getByRole('button',{name:'分享',exact:true,includeHidden:true});
    const copy=dialog.getByRole('button',{name:'复制链接'});
    for(const [fileName,editable] of [['文档.docx',false],['表格.xlsx',true]]) {
      await page.evaluate(args=>window.openShare(...args),[fileName,editable,false]);
      assert.equal(await dialog.getByRole('searchbox').count(),0);
      assert.equal(await dialog.locator('[data-scope]:visible:enabled').count(),0);
      assert.equal(await dialog.locator('[data-password]:visible:enabled').count(),0);
      await copy.click();
      assert.equal(await page.evaluate(()=>window.copied),'https://share.test/?documentProject=8&document=22');
      assert.deepEqual(await page.evaluate(()=>window.linkUpdates),[]);
      await page.keyboard.press('Escape');
    }
    for (const fileName of ['文档.docx','表格.xlsx']) {
      await page.evaluate(name=>window.openShare(name,true,true),fileName);
      await dialog.getByRole('button',{name:'管理协作者'}).waitFor();
      assert.equal(await shareTrigger.getAttribute('aria-expanded'),'true');
      const field = dialog.getByRole('searchbox',{name:'搜索成员'});
      assert.ok(await field.isVisible());
      assert.ok(await field.evaluate(input=>document.activeElement!==input));
      assert.equal(await dialog.locator('[data-candidates]').isVisible(),false);
      assert.equal(await dialog.getByRole('heading',{name:'链接分享'}).count(),0);
      assert.ok(await dialog.locator('[data-scope]').isHidden());
      for (const name of ['分享说明','分享到飞书','分享到微信','分享二维码']) {
        assert.equal(await dialog.getByRole('button',{name,exact:true}).count(),0);
      }
      assert.deepEqual(await dialog.locator('.share-link-buttons button:visible').evaluateAll(buttons=>
        buttons.map(b=>b.getAttribute('aria-label') || b.textContent.trim())),['复制链接']);
      await checkLinkControls(page,dialog,fileName);
      await page.mouse.click(389,649);
      assert.equal(await shareTrigger.getAttribute('aria-expanded'),'false');
      assert.equal(await shareTrigger.evaluate(button=>button===document.activeElement),true);
    }
    await page.evaluate(()=>window.openShare('表格.xlsx',true,true));
    await dialog.evaluate(el=>Promise.all(el.getAnimations().map(a=>a.finished)));
    const panel=await dialog.boundingBox();
    const anchor=await page.getByRole('button',{name:'分享',includeHidden:true,exact:true}).boundingBox();
    assert.ok(Math.abs(panel.y-anchor.y-anchor.height-6)<=1 && panel.x>=0 && panel.x+panel.width<=390);
    await page.setViewportSize({width:1280,height:850});
    const panelWidth=await dialog.evaluate(el=>parseFloat(getComputedStyle(el).getPropertyValue('--mac-dialog-md')));
    await page.waitForFunction(width=>document.querySelector('dialog').getBoundingClientRect().width===width,panelWidth);
    const footer=await dialog.locator('.share-link-buttons').boundingBox();
    const compactPanel=await dialog.boundingBox();
    assert.ok(compactPanel.height < 260);
    assert.ok(Math.abs(compactPanel.y+compactPanel.height-footer.y-footer.height)<=2);
    assert.deepEqual(await dialog.locator('h2').evaluate(el=>{
      const style=getComputedStyle(el);
      return [style.fontSize,style.lineHeight,style.fontWeight];
    }),['16px','22px','500']);
    const inviteBox=dialog.locator('.share-invite-bar');
    assert.deepEqual(await inviteBox.evaluate(el=>[el.offsetWidth,el.offsetHeight]),[panelWidth-34,38]);
    await page.setViewportSize({width:320,height:640});
    await page.waitForFunction(()=>{
      const box=document.querySelector('dialog').getBoundingClientRect();
      return box.x>=0 && box.right<=innerWidth;
    });
    await page.setViewportSize({width:390,height:650});
    await copy.click();
    assert.equal(await page.evaluate(()=>window.copied),'https://share.test/?documentProject=8&document=22');
    await page.setViewportSize({width:1200,height:800});
    await dialog.getByRole('button',{name:'选择项目成员'}).click();
    const picker=page.getByRole('dialog',{name:'选择联系人'});
    await picker.evaluate(el=>Promise.all(el.getAnimations().map(a=>a.finished)));
    assert.deepEqual(await picker.boundingBox(),{x:200,y:109,width:800,height:582});
    const searchMembers=picker.getByRole('searchbox',{name:'搜索成员'});
    assert.equal(await picker.locator('input:visible:not([type=checkbox])').count(),1);
    assert.equal(await searchMembers.getAttribute('placeholder'),'搜索成员');
    assert.equal(await picker.getByText('组织架构').count(),0);
    assert.ok(await picker.getByRole('checkbox',{name:'同事'}).isVisible());
    assert.ok(await picker.getByRole('checkbox',{name:'负责人'}).isDisabled());
    await searchMembers.fill('COLLEAGUE');
    await picker.getByRole('checkbox',{name:'同事'}).check();
    await picker.getByText('已选：1 个').waitFor();
    await searchMembers.fill('测试');
    await picker.getByRole('checkbox',{name:'测试成员'}).check();
    await picker.getByText('已选：2 个').waitFor();
    await picker.getByRole('button',{name:'取消选择同事'}).click();
    await picker.getByText('已选：1 个').waitFor();
    await picker.getByRole('button',{name:'取消',exact:true}).click();
    assert.equal(await dialog.getByLabel('取消选择同事').count(),0);
    await dialog.getByRole('button',{name:'选择项目成员'}).click();
    await searchMembers.fill('不匹配');
    await picker.getByText('未找到匹配的成员').waitFor();
    await searchMembers.fill('同');
    await picker.getByRole('checkbox',{name:'同事'}).check();
    await picker.getByRole('button',{name:'确认',exact:true}).click();
    assert.equal(await page.evaluate(()=>window.patch),undefined);
    await dialog.getByLabel('取消选择同事').click();
    await dialog.getByRole('searchbox').fill('同');
    await dialog.getByRole('searchbox').press('ArrowDown');
    const colleague=dialog.getByRole('option',{name:'同事',exact:true});
    assert.ok(await colleague.evaluate(option=>document.activeElement===option));
    await colleague.press('Enter');
    assert.equal(await dialog.locator('[data-invite-combo]').getAttribute('aria-expanded'),'false');
    await dialog.locator('[data-invite-role]').click();
    await dialog.locator('.share-invite-role-menu').getByRole('menuitemradio',{name:'可阅读'}).click();
    await dialog.getByRole('button',{name:'发送',exact:true}).click();
    await dialog.getByText('已添加协作者').waitFor();
    assert.deepEqual(await page.evaluate(()=>window.patch),{user_id:2,role:'reader',can_delete:false,notify:true});
    await dialog.getByRole('button',{name:'管理协作者'}).click();
    const owner=dialog.locator('.share-member-row').filter({hasText:'负责人'});
    assert.equal(await owner.locator('.share-owner-badge').innerText(),'所有者');
    const roleMenu=dialog.locator('.share-member-menu:not(.share-invite-role-menu)');
    const member=dialog.locator('.share-member-row').filter({hasText:'同事'}).getByRole('button');
    await member.click();
    assert.equal(await roleMenu.getByRole('menuitemradio',{name:'可阅读'}).getAttribute('aria-checked'),'true');
    assert.ok(await roleMenu.getByText('可以编辑、分享内容和修改权限设置').isVisible());
    assert.deepEqual(await roleMenu.getByRole('menuitemradio').evaluateAll(items=>items.map(el=>el.offsetHeight).sort()),[32,32,50]);
    await roleMenu.getByRole('menuitemradio',{name:'可编辑'}).click();
    await dialog.getByText('已更新协作者权限').waitFor();
    assert.deepEqual(await page.evaluate(()=>window.patch),{user_id:2,role:'editor',can_delete:false});
    await member.click();
    await roleMenu.getByRole('menuitemradio',{name:'可管理'}).click();
    assert.deepEqual(await page.evaluate(()=>window.patch),{user_id:2,role:'manager',can_delete:false});
    await page.evaluate(()=>window.deny=true);
    await member.click();
    await roleMenu.getByRole('menuitem',{name:'移除',exact:true}).click();
    await dialog.getByText('没有管理此文件协作者的权限').waitFor();
    assert.match(await member.innerText(),/可管理/);
    await page.evaluate(()=>window.deny=false);
    await member.click();
    await roleMenu.getByRole('menuitem',{name:'移除',exact:true}).click();
    await member.waitFor({state:'detached'});
    assert.deepEqual(await page.evaluate(()=>window.patch),{user_id:2,role:'remove',can_delete:false});

    await dialog.getByRole('button',{name:'添加协作者'}).click();
    await dialog.getByRole('button',{name:'选择项目成员'}).click();
    await picker.getByRole('checkbox',{name:'测试成员'}).check();
    await picker.getByRole('button',{name:'确认',exact:true}).click();
    await dialog.locator('[data-invite-role]').click();
    await dialog.locator('.share-invite-role-menu').getByRole('menuitemradio',{name:'可编辑'}).click();
    await dialog.getByRole('button',{name:'发送',exact:true}).click();
    await dialog.locator('.share-member-row').filter({hasText:'测试成员'}).waitFor();
    assert.deepEqual(await page.evaluate(()=>window.patch),{user_id:3,role:'editor',can_delete:false,notify:true});
    await dialog.getByRole('button',{name:'返回分享'}).click();
    await page.keyboard.press('Escape');

    await page.evaluate(()=>{
      window.extraMembers=[
        {id:4,display_name:'继承成员',project_role:'tester',inherited_role:'editor',inherited_can_delete:true,can_invite:true},
        ...Array.from({length:32},(_,i)=>({id:5+i,display_name:'长列表成员'+i,invited:true,role:'reader',can_invite:true})),
      ];
      return window.openShare('文档.docx',true,true);
    });
    await dialog.getByRole('button',{name:'管理协作者'}).click();
    const list=dialog.locator('[data-list]');
    const inherited=list.locator('.share-member-row').filter({hasText:'继承成员'});
    await inherited.waitFor();
    assert.equal(await list.locator('.share-member-row').count(),34);
    assert.ok(await list.evaluate(node=>node.scrollHeight>node.clientHeight));
    const addMembers=dialog.getByRole('button',{name:'添加协作者'});
    const managementBox=await dialog.boundingBox(), footerBox=await addMembers.boundingBox();
    assert.deepEqual([managementBox.width,managementBox.height],[panelWidth,440]);
    const linkBox=await dialog.locator('[data-link]').boundingBox();
    assert.ok(Math.abs(linkBox.y-footerBox.y-footerBox.height)<=2);
    assert.ok(Math.abs(managementBox.y+managementBox.height-linkBox.y-linkBox.height)<=2);
    await addMembers.click();
    await dialog.getByRole('button',{name:'选择项目成员'}).click();
    const inheritedCandidate=picker.getByRole('checkbox',{name:'继承成员'});
    assert.ok(await inheritedCandidate.isChecked());
    assert.ok(await inheritedCandidate.isDisabled());
    await picker.getByRole('button',{name:'取消',exact:true}).click();
    await dialog.getByRole('button',{name:'取消',exact:true}).click();
    await list.locator('.share-member-row').last().scrollIntoViewIfNeeded();
    assert.ok(await list.evaluate(node=>node.scrollTop>0));
    assert.deepEqual(await addMembers.boundingBox(),footerBox);
    assert.match(await inherited.locator('.share-member-source').innerText(),/文件夹/);
    assert.equal(await inherited.locator('.share-member-group').innerText(),'测试');
    const inheritedRole=inherited.getByRole('button');
    await inheritedRole.click();
    assert.ok(await roleMenu.getByRole('menuitemradio',{name:'可阅读'}).isDisabled());
    assert.equal(await roleMenu.getByRole('menuitem',{name:'移除',exact:true}).count(),0);
    await roleMenu.getByRole('menuitemradio',{name:'可管理'}).click();
    assert.deepEqual(await page.evaluate(()=>window.patch),{user_id:4,role:'manager',can_delete:false});
    await inheritedRole.click();
    await roleMenu.getByRole('menuitem',{name:'移除',exact:true}).click();
    assert.match(await inheritedRole.innerText(),/可编辑/);
    assert.deepEqual(await page.evaluate(()=>window.patch),{user_id:4,role:'remove',can_delete:false});
    console.log('PASS compact document and spreadsheet sharing, permission settings, protected links, member search, invitation and revocation.');
  } finally { await browser.close(); }
})().catch(error => {console.error(error);process.exitCode=1;});
