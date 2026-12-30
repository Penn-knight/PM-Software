const assert = require('node:assert/strict');
const path = require('node:path');
const {chromium} = require('playwright');

(async () => {
  const browser = await chromium.launch({channel:process.env.BROWSER_CHANNEL || 'msedge',headless:true});
  try {
    const page = await browser.newPage({viewport:{width:1200,height:760}});
    const origin = 'http://tabs.test';
    await page.route('**/*',route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (url.pathname === '/') return route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/styles-v2.css"><link rel="stylesheet" href="/mac-interface.css"><link rel="stylesheet" href="/document-office.css"><body class="ui-a-theme"><dialog id="documentOfficeEditor" open><input id="find" aria-label="查找文本"><main style="height:600px"></main></dialog>'});
      return route.fulfill({path:path.join(__dirname,'..',url.pathname)});
    });
    await page.goto(origin);
    await page.evaluate(async () => {
      const {createSpreadsheetEditor} = await import('/document-spreadsheet.js');
      window.mount = async options => {
        window.book?.destroy();
        window.book = await createSpreadsheetEditor({root:document.querySelector('main'),...options});
      };
      await mount({});
    });
    const tabs = page.getByRole('tablist'), active = tabs.getByRole('tab',{selected:true});
    const add = page.getByRole('button',{name:'新建工作表'}), picker = page.getByLabel('工作表列表');
    const back = page.getByLabel('向左滚动工作表标签'), forward = page.getByLabel('向右滚动工作表标签');
    await page.waitForFunction(() => document.querySelector('.sheet-footer').offsetHeight < 45);
    assert.ok(await back.isHidden()); assert.ok(await forward.isHidden());
    let box = await active.boundingBox(), plus = await add.boundingBox();
    assert.ok(Math.abs(plus.x-(box.x+box.width))<=2,'add follows the final tab');
    const menu=page.getByRole('menu',{name:'工作表操作',exact:true});
    const command=name=>menu.getByRole('menuitem',{name,exact:true});
    const context=async name=>{await tabs.getByRole('tab',{name,exact:true}).click({button:'right'});await menu.waitFor();};
    await active.focus();await page.keyboard.press('Shift+F10');await menu.waitFor();
    const menuBounds=await menu.boundingBox();
    assert.ok(Math.abs(menuBounds.x-box.x)<1 && Math.abs(menuBounds.y-box.y-box.height-2)<1,'sheet menu is aligned below the tab');
    assert.deepEqual(await menu.locator(':scope > button').allTextContents(),['删除','重命名','工作表标签颜色','插入工作表','复制工作表','隐藏工作表','保护工作表','导出为图片']);
    const menuSize=await menu.boundingBox();
    assert.equal(menuSize.width,178);
    const items=menu.getByRole('menuitem');
    assert.equal(menuSize.height,14+32*await items.count());
    assert.ok(await items.evaluateAll(rows=>rows.every(row=>row.offsetHeight===32 && row.scrollWidth<=row.clientWidth)));
    assert.equal(await command('删除').isDisabled(),true);assert.equal(await command('隐藏工作表').isDisabled(),true);
    assert.equal(await command('保护工作表').isDisabled(),false);
    await page.keyboard.press('Escape');assert.ok(await menu.isHidden());
    assert.ok(await active.evaluate(node=>node===document.activeElement));
    await context('Sheet1');await command('插入工作表').click();
    assert.equal(await active.textContent(),'Sheet2');
    await active.dblclick();
    const renaming=page.getByRole('textbox',{name:'工作表名称'});
    await renaming.fill('sheet1');await renaming.press('Enter');
    assert.equal(await renaming.evaluate(n=>n.validity.valid),false,'prevents case-insensitive duplicates');
    await renaming.press('Escape');assert.equal(await active.textContent(),'Sheet2');
    await context('Sheet1');assert.equal(await active.textContent(),'Sheet1','right-click activates the target');
    await command('工作表标签颜色').hover();
    const colors=page.getByRole('menu',{name:'工作表标签颜色',exact:true});
    assert.equal(await colors.getByRole('menuitemradio').count(),66);
    const colorSize=await colors.boundingBox();
    assert.equal(colorSize.width,284);assert.equal(colorSize.height,260);
    await colors.getByRole('menuitemradio',{name:'#3370FF'}).click();
    assert.equal(await active.evaluate(n=>n.style.getPropertyValue('--sheet-tab-color')),'#3370FF');
    await context('Sheet1');await command('复制工作表').click();
    assert.equal(await active.textContent(),'Sheet1 (2)');
    await context('Sheet1 (2)');await command('隐藏工作表').click();
    assert.equal(await active.textContent(),'Sheet2','hiding a sheet selects its next visible neighbor');
    assert.equal(await tabs.getByRole('tab',{name:'Sheet1 (2)',exact:true}).count(),0);
    await page.evaluate(()=>{
      const m=book.getContent();
      m.order.push('secret');m.sheets.secret={name:'Very Hidden',hidden:2,cells:{}};
      book.setContent(m);
    });
    assert.equal(await picker.locator('option').filter({hasText:'Very Hidden'}).count(),0);
    await picker.selectOption({label:'Sheet1 (2)'});
    assert.equal(await active.textContent(),'Sheet1 (2)','navigator restores a hidden sheet');
    await context('Sheet1 (2)');await command('删除').click();
    await page.getByRole('dialog',{name:'删除工作表'}).getByRole('button',{name:'删除',exact:true}).click();
    await tabs.getByRole('tab',{name:'Sheet1 (2)',exact:true}).waitFor({state:'detached'});
    await page.evaluate(async()=>mount({}));
    await page.evaluate(() => {
      const model = book.getContent();
      for (let n=2; n<=28; n++) {
        const id='review-'+n;
        model.order.push(id);
        model.sheets[id]={name:'第 '+n+' 张工作表',cells:{A1:{t:'s',v:'工作表 '+n}}};
      }
      book.setContent(model);
    });
    await forward.waitFor();
    assert.ok(await back.isDisabled());assert.ok(await forward.isEnabled());
    await forward.click();
    assert.ok(await tabs.evaluate(node=>node.scrollLeft>0));
    assert.equal(await active.textContent(),'Sheet1');
    await picker.selectOption('review-14');
    assert.equal(await active.textContent(),'第 14 张工作表');
    async function inView() {
      const tab = await active.boundingBox(), nav = await tabs.boundingBox();
      assert.ok(tab.x >= nav.x-1 && tab.x+tab.width <= nav.x+nav.width+1,JSON.stringify({tab,nav}));
    }
    await inView();
    await active.focus();
    for (const [key,name] of [['End','第 28 张工作表'],['ArrowRight','Sheet1'],['ArrowLeft','第 28 张工作表'],['Home','Sheet1'],['ArrowRight','第 2 张工作表']]) {
      await page.keyboard.press(key);
      assert.equal(await active.textContent(),name);
      assert.equal(await active.evaluate(node=>node===document.activeElement),true);
      await inView();
    }
    await add.click();
    assert.equal(await active.textContent(),'Sheet29'); await inView();
    await page.setViewportSize({width:320,height:740});
    await page.waitForFunction(()=>document.documentElement.clientWidth===320);
    const search = page.getByLabel('查找文本');
    await search.focus();
    await page.evaluate(()=>book.revealMatch({sheetId:'review-27',address:'A1'}));
    assert.equal(await active.textContent(),'第 27 张工作表'); await inView();
    assert.ok(await search.evaluate(node=>node===document.activeElement),'finding a sheet preserves search focus');
    const header=await page.locator('.sheet-footer').boundingBox();
    box=await active.boundingBox();plus=await add.boundingBox();
    assert.ok(header.width <= 320 && header.x+header.width <= 321,'header stays inside mobile viewport');
    assert.ok(header.height === 42 && Math.abs(box.y+box.height/2-plus.y-plus.height/2)<2,'narrow header stays on one row');
    await page.evaluate(async()=>mount({content:book.getContent(),readOnly:true}));
    assert.equal(await add.count(),0);assert.equal(await page.getByLabel('工作表操作').isVisible(),false);
    await picker.selectOption('review-28');
    assert.equal(await active.textContent(),'第 28 张工作表');await inView();
    await context('第 28 张工作表');
    assert.deepEqual(await menu.locator(':scope > button:enabled').allTextContents(),['导出为图片']);
    const mb=await menu.boundingBox();
    assert.ok(mb.x>=0 && mb.x+mb.width<=320 && mb.y>=0 && mb.y+mb.height<=740);
    console.log('PASS sheet tabs: overflow, active reveal, keyboard, navigator, add, search focus and read-only navigation');
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
