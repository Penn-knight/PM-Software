const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const {chromium} = require('playwright');

(async () => {
  const browser = await chromium.launch({channel:process.env.BROWSER_CHANNEL || 'chrome', headless:true});
  try {
    const page = await browser.newPage({viewport:{width:1258, height:893}});
    page.setDefaultTimeout(6000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const root = path.resolve(__dirname, '..');
    const styles = (await fs.readFile(path.join(root, 'index.html'), 'utf8')).match(/<link\b[^>]*rel="stylesheet"[^>]*>/g).join('');
    await page.route('https://office-modes.test/**', route => {
      const pathname = new URL(route.request().url()).pathname;
      if (pathname === '/') return route.fulfill({contentType:'text/html', body:'<!doctype html><meta charset=utf-8>'+styles+'<body class="ui-a-theme"></body>'});
      return route.fulfill({path:path.join(root, pathname)});
    });
    await page.goto('https://office-modes.test/');
    await page.evaluate(async () => {
      const {openDocumentOffice,dismissDocumentOffice} = await import('/document-office.js');
      window.openFixture = async (kind,edit,guest=false) => {
        dismissDocumentOffice({clearDrafts:true});
        window.notifyState={muted:false,markRequests:[],fail:false,rows:[]};
        const content = kind === 'spreadsheet'
          ? {order:['a'],sheets:{a:{name:'预算',cells:{A1:{t:'s',v:'金额'}}}}}
          : {html:'<p>正文</p>',comments:[]};
        await openDocumentOffice({attachment:{id:1,file_name:kind === 'spreadsheet'?'测试.xlsx':'测试.docx'},
          projectID:1,accountID:1,guest,author:'测试成员',current:()=>true,refresh:()=>{},
          request:async (url,options={}) => {
            if(url.endsWith('/notification-mute')){
              if(notifyState.fail)throw Error('读取通知失败');
              if(options.method==='PUT')notifyState.muted=options.body.subscribed;
              return {subscribed:notifyState.muted};
            }
            if(url==='/api/v1/projects/1/documents/1/notifications'){
              if(options.method==='POST'){notifyState.markRequests.push(options.body.ids);return {ok:true};}
              return {notifications:notifyState.rows};
            }
            return {kind,revision:'v1',content,can_edit:edit,can_share:false};
          }});
      };
    });
    const mode = page.locator('[data-office-mode]');
    const menu = page.getByRole('menu',{name:'选择文档模式'});
    const radio = name => menu.getByRole('menuitemradio',{name,exact:true});
    const body = page.getByRole('textbox',{name:'文档正文'});
    await page.evaluate(() => openFixture('document',true));
    await mode.click();
    assert.deepEqual(await menu.getByRole('menuitemradio').evaluateAll(items=>items.map(item=>item.getAttribute('aria-label'))),['编辑','修订','阅读']);
    const triggerBox=await mode.boundingBox(),menuBox=await menu.boundingBox();
    assert.deepEqual([menuBox.width,menuBox.height],[196,162]);
    assert.equal(menuBox.x,Math.min(triggerBox.x,page.viewportSize().width-menuBox.width-4));
    assert.equal(menuBox.y,triggerBox.y+triggerBox.height+4);
    assert.deepEqual(await radio('阅读').evaluate(item=>{
      const row=item.getBoundingClientRect(),label=item.querySelector('.office-mode-text').getBoundingClientRect();
      return [row.width,row.height,label.left-row.left,getComputedStyle(item).fontSize,getComputedStyle(item.querySelector('small')).lineHeight];
    }),[184,50,36,'14px','18px']);
    assert.ok(await menu.getByRole('menuitemradio').evaluateAll(rows=>rows.every(row=>
      row.scrollHeight<=row.clientHeight && row.scrollWidth<=row.clientWidth)));
    assert.equal(await radio('阅读').locator('small').innerText(),'仅查看或评论文档');
    assert.ok(await radio('编辑').isChecked());
    await radio('修订').click();
    await body.click(); await page.keyboard.press('End'); await page.keyboard.insertText('建议');
    await body.locator('ins[data-word-revision]').filter({hasText:'建议'}).waitFor();
    await mode.click(); await radio('阅读').click();
    assert.equal(await body.getAttribute('contenteditable'),'false');
    await mode.focus(); await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Home'); await page.keyboard.press('Enter');
    assert.equal(await body.getAttribute('contenteditable'),'true');
    assert.equal(await menu.isVisible(),false);
    await page.evaluate(() => openFixture('document',false));
    assert.equal(await body.isEditable(),false);
    if (await mode.isEnabled()) {
      await mode.click();
      assert.equal(await radio('编辑').isEnabled(),false);
      assert.equal(await radio('修订').isEnabled(),false);
      await page.keyboard.press('Escape');
    }
    for (const edit of [true,false]) {
      await page.evaluate(edit => openFixture('spreadsheet',edit),edit);
      assert.equal(await mode.count(),0);
      await page.locator('[data-address="A1"]').dblclick();
      assert.equal(await page.getByRole('textbox',{name:'编辑 A1',exact:true}).count(),edit ? 1 : 0);
    }
    const bell=page.locator('[data-office-notifications]');
    const panel=page.getByRole('dialog',{name:'当前文档通知',exact:true});
    await bell.click();
    await panel.getByText('暂无通知',{exact:true}).waitFor();
    await panel.evaluate(el=>Promise.all(el.getAnimations().map(animation=>animation.finished)));
    const emptyGraphic=await panel.locator('.office-notification-empty svg').boundingBox();
    assert.deepEqual([emptyGraphic.width,emptyGraphic.height],[120,120]);
    const bellBox=await bell.boundingBox(),panelBox=await panel.boundingBox();
    assert.deepEqual([panelBox.width,panelBox.height],[400,550]);
    assert.equal(panelBox.x+panelBox.width,bellBox.x+bellBox.width);
    assert.equal(panelBox.y,bellBox.y+bellBox.height+8);
    assert.ok(await panel.getByRole('button',{name:'全部已读'}).isDisabled());
    await panel.getByRole('button',{name:'关闭通知'}).click();
    await panel.getByRole('button',{name:'开启通知'}).waitFor();
    await page.keyboard.press('Escape');
    assert.equal(await panel.count(),0);
    assert.ok(await bell.evaluate(el=>el===document.activeElement));
    await page.evaluate(()=>{notifyState.fail=true;});
    await bell.click();
    await panel.getByText('读取通知失败',{exact:true}).waitFor();
    await page.evaluate(()=>{
      notifyState.fail=false;
      notifyState.rows=[{id:4,title:'当前文件'}, {id:7,title:'此前已读',read_at:'2026-11-27'}];
    });
    await panel.getByRole('button',{name:'重试'}).click();
    await panel.getByText('当前文件',{exact:true}).waitFor();
    assert.deepEqual(await panel.locator('.office-notification-list button').first().evaluate(row=>
      [row.offsetHeight,getComputedStyle(row).fontSize,getComputedStyle(row.querySelector('span')).fontSize]
    ),[50,'14px','12px']);
    await panel.getByRole('button',{name:'全部已读'}).click();
    assert.deepEqual(await page.evaluate(()=>notifyState.markRequests),[[4]]);
    await bell.click();
    await page.evaluate(()=>{notifyState.rows=Array.from({length:501},(_,index)=>({id:index+1,title:'待阅通知'}));});
    await bell.click();
    await panel.getByRole('button',{name:'全部已读'}).click();
    await page.waitForFunction(()=>notifyState.markRequests.length===3);
    assert.deepEqual(await page.evaluate(()=>notifyState.markRequests.slice(1).map(ids=>ids.length)),[500,1]);
    await page.evaluate(()=>openFixture('document',false,true));
    assert.equal(await bell.isVisible(),false);
    assert.deepEqual(errors,[]);
    console.log('PASS document modes, sheet permissions, keyboard navigation and per-document notifications');
  } finally { await browser.close(); }
})().catch(error => {console.error(error);process.exitCode=1;});
