const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const {chromium}=require('playwright');

(async()=>{
  const browser=await chromium.launch({channel:process.env.BROWSER_CHANNEL||'chrome',headless:true});
  try {
    const page=await browser.newPage({viewport:{width:1280,height:850}});
    page.setDefaultTimeout(8000);
    const errors=[];page.on('pageerror',error=>errors.push(error.message));
    const root=path.resolve(__dirname,'..');
    const styles=(await fs.readFile(path.join(root,'index.html'),'utf8')).match(/<link\b[^>]*rel="stylesheet"[^>]*>/g).join('');
    await page.route('https://sheet-more.test/**',route=>{
      const {pathname}=new URL(route.request().url());
      return pathname==='/'?route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset=utf-8>'+styles+'<body class="ui-a-theme"></body>'}):route.fulfill({path:path.join(root,pathname)});
    });
    await page.goto('https://sheet-more.test/');
    await page.evaluate(async()=>{
      const {openDocumentOffice}=await import('/document-office.js');
      window.actions=[];let subscription=false;
      await openDocumentOffice({attachment:{id:7,file_name:'发布计划.xlsx'},accountID:2,projectID:1,author:'成员',current:()=>true,
        request:async(url,options={})=>{
          if(url.endsWith('/subscription')){
            if(options.method==='PUT')subscription=options.body.subscribed;
            return {subscribed:subscription};
          }
          if(url.endsWith('/versions/next-name'))return {number:1+actions.filter(a=>a.url?.endsWith('/versions')).length};
          if(options.method==='POST'){actions.push({url,body:options.body});return {};}
          if(url.endsWith('/versions'))return {revision:'v1',can_restore:true,versions:[{id:1,label:'评审稿',changes:[{sheet:'发布清单',text:'新建了工作表 发布清单'}],archived_at:'2026-11-25T03:00:00Z',archived_by:2}]};
          return {revision:'v1',can_edit:true,can_share:true,kind:'spreadsheet',content:{order:['sheet'],sheets:{sheet:{name:'发布清单',cells:{A1:{t:'s',v:'回归'}}}}}};
        },history:()=>{},download:()=>{},refresh:()=>{},userName:()=> '测试成员',
        readVersion:async()=>{
          const book=XLSX.utils.book_new();XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet([['修订之前']]),'发布清单');
          return XLSX.write(book,{type:'array',bookType:'xlsx'});
        },
        library:{state:()=>({pinned:false,favorite:false,canManage:true,canTemplate:true}),run:async id=>actions.push(id)}});
    });
    const more=page.locator('.office-bar').getByRole('button',{name:'更多',exact:true}),menu=page.getByRole('menu',{name:'更多操作'});
    const entry=name=>page.getByRole('menuitem',{name,exact:true});
    await more.click();
    const menuBox=await menu.boundingBox();
    assert.equal(menuBox.width,202);
    for(const row of await menu.getByRole('menuitem').evaluateAll(items=>items.map(item=>{
      const style=getComputedStyle(item),icon=item.querySelector('svg');
      return [item.offsetHeight,style.fontSize,style.paddingLeft,style.paddingRight,style.columnGap,
        icon.getBoundingClientRect().width,item.querySelector('span').getBoundingClientRect().left-item.getBoundingClientRect().left];
    })))assert.deepEqual(row,[32,'14px','10px','10px','10px',16,36]);
    assert.equal(await entry('关注文档更新').locator('svg').evaluate(icon=>getComputedStyle(icon).color),'rgb(71, 85, 105)');
    assert.deepEqual(await menu.getByRole('menuitem').allTextContents(),['关注文档更新','添加快捷方式到','移动到','添加到“置顶”','添加到收藏','保存为我的模板','创建副本','下载为','翻译为','打印','另存为版本','文档信息','提及的人','历史记录','历史评论','举报','删除']);
    await entry('关注文档更新').click();await more.click();
    assert.equal(await menu.getByRole('switch').getAttribute('aria-checked'),'true');
    await entry('下载为').focus();await page.keyboard.press('ArrowRight');
    const downloadMenu=await page.getByRole('menu',{name:'下载为',exact:true}).boundingBox();
    assert.equal(downloadMenu.width,202);
    assert.equal((await entry('本地 Excel 表格(.xlsx)').boundingBox()).height,32);
    assert.equal(await entry('本地 Excel 表格(.xlsx)').evaluate(n=>n===document.activeElement),true);
    const pending=page.waitForEvent('download');await entry('本地 CSV 文件(.csv)').click();
    const csv=await pending;assert.equal(csv.suggestedFilename(),'发布清单.csv');
    assert.match(await fs.readFile(await csv.path(),'utf8'),/回归/);
    await more.click();await entry('下载为').click();
    const savingPNG=page.waitForEvent('download');await entry('图片(.png)').click();
    assert.equal((await savingPNG).suggestedFilename(),'发布清单.png');
    await more.click();await entry('翻译为').click();
    assert.equal(await page.getByRole('menu',{name:'翻译为'}).getByRole('menuitem').count(),24);
    await page.keyboard.press('Escape');await entry('另存为版本').click();
    const version=page.getByRole('dialog',{name:/^保存 今天 \d{2}:\d{2} 的文档版本$/});
    const versionName=version.getByRole('textbox',{name:'版本名称'});
    assert.equal(await versionName.inputValue(),'发布计划 第 1 版');
    await versionName.fill('');assert.ok(await version.getByRole('button',{name:'确定'}).isDisabled());
    await versionName.fill('😀'.repeat(1001));assert.equal(await versionName.inputValue(),'😀'.repeat(1000));
    assert.ok(await version.getByText('1000/1000',{exact:true}).isVisible());
    await versionName.fill('发布前');await version.getByRole('button',{name:'确定'}).click();
    await page.waitForFunction(()=>actions.some(a=>a.body?.label==='发布前'&&a.body?.revision==='v1'));
    await more.click();await entry('另存为版本').click();
    assert.equal(await versionName.inputValue(),'发布计划 第 2 版');await version.getByRole('button',{name:'取消'}).click();
    await more.click();await entry('添加到收藏').click();await more.click();await entry('历史记录').click();
    const history=page.getByRole('dialog',{name:'历史记录',exact:true});
    await history.getByRole('combobox',{name:'按工作表筛选历史记录'}).selectOption('发布清单');
    await history.getByRole('button',{name:/评审稿.*测试成员/}).click();
    await history.getByText('修订之前',{exact:true}).first().waitFor();
    await history.getByRole('button',{name:'恢复此版本'}).click();
    await page.getByRole('dialog',{name:'恢复这个版本？'}).getByRole('button',{name:'恢复版本'}).click();
    await history.waitFor({state:'detached'});
    assert.ok(await page.evaluate(()=>actions.includes('favorite')&&actions.some(a=>a.url?.endsWith('/1/restore')&&a.body.revision==='v1')));
    for(const width of [375,320]){
      await page.setViewportSize({width,height:640});await more.click();await entry('下载为').click();
      const sub=page.getByRole('menu',{name:'下载为',exact:true});
      const rect=await sub.boundingBox();assert.ok(rect.x>=0&&rect.x+rect.width<=width&&rect.y+rect.height<=640);
      await page.keyboard.press('Escape');await page.keyboard.press('Escape');
    }
    assert.deepEqual(errors,[]);console.log('PASS 17 sheet menu commands, subscription, named version, exports, translation options and narrow-screen keyboard navigation');
  } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
