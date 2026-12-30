const assert=require('node:assert/strict');
const path=require('node:path');
const {chromium}=require('playwright');
const JSZip=require('jszip');

(async()=>{
  const browser=await chromium.launch({channel:process.env.BROWSER_CHANNEL || 'msedge',headless:true});
  try {
    const page=await browser.newPage({viewport:{width:1250,height:720},timezoneId:'Asia/Shanghai'});
    const pageErrors=[];page.on('pageerror',e=>pageErrors.push(e.message));
    const origin='http://insert.test';
    await page.context().route('**/*',route=>{
      const url=new URL(route.request().url());
      if(url.origin==='https://example.test')return route.fulfill({body:'offline destination'});
      if(url.origin!==origin)return route.abort();
      if(url.pathname==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><main style="height:630px"></main>'});
      return route.fulfill({path:path.join(__dirname,'..',url.pathname)});
    });
    await page.clock.setFixedTime(new Date('2026-11-26T08:05:07Z'));
    await page.goto(origin);
    await page.evaluate(async()=>{
      const {createSpreadsheetEditor}=await import('/document-spreadsheet.js');
      window.mount=async options=>{
        window.book?.destroy();
        window.book=await createSpreadsheetEditor({root:document.querySelector('main'),...options});
      };
      await mount({});
      const model=book.getContent(), sheet=model.sheets[model.order[0]];
      Object.assign(sheet.cells,{A1:{t:'s',v:'网络文档'},B2:{t:'n',v:2},C3:{t:'n',f:'B2+1',v:3},
        G1:{t:'s',v:'旧目标',l:{Target:'data:text/plain,no'}},G2:{t:'b',v:true}});
      book.setContent(model);
    });
    const trigger=page.getByRole('button',{name:'插入',exact:true});
    const menu=page.getByRole('menu',{name:'插入',exact:true});
    const cell=addr=>page.locator('[role=gridcell][data-address="'+addr+'"]');
    async function run(name){await trigger.click();await menu.getByRole('menuitem',{name,exact:true}).click();}
    const undo=page.getByRole('button',{name:'撤销',exact:true});
    assert.ok(await trigger.evaluate(node=>node.matches('.sheet-insert-tools > [data-sheet-insert]')));
    await page.setViewportSize({width:1250,height:320});
    const items=menu.getByRole('menuitem');
    const checkFocus=async item=>assert.ok(await item.evaluate(el=>{
      const panel=el.closest('[role=menu]').getBoundingClientRect(),row=el.getBoundingClientRect();
      return el===document.activeElement && row.top>=panel.top && row.bottom<=panel.bottom && row.bottom<=innerHeight;
    }));
    await trigger.focus();await trigger.press('ArrowDown');
    await checkFocus(items.first());
    await page.keyboard.press('End');assert.equal(await page.evaluate(()=>document.activeElement.textContent),'批注');
    await checkFocus(items.last());
    await page.keyboard.press('ArrowDown');await checkFocus(items.first());
    await page.keyboard.press('ArrowUp');await checkFocus(items.last());
    await page.keyboard.press('Escape');await trigger.press('ArrowDown');
    await checkFocus(items.first());
    await page.keyboard.press('Escape');assert.equal(await menu.count(),0);
    await page.setViewportSize({width:1250,height:720});
    await cell('A1').click();await run('链接');
    const pop=page.getByRole('dialog',{name:'插入链接'});
    await pop.getByRole('textbox').fill('javascript:noop');
    await pop.getByRole('button',{name:'保存'}).click();
    assert.equal(await pop.isVisible(),true);
    await pop.getByRole('textbox').fill('https://example.test/first');await pop.getByRole('button',{name:'保存'}).click();
    const anchor=cell('A1').getByRole('link',{name:'网络文档'});await anchor.waitFor();
    assert.equal(await anchor.getAttribute('href'),'https://example.test/first');
    assert.equal(await cell('G1').getByRole('link').count(),0);
    await run('编辑链接');
    const edit=page.getByRole('dialog',{name:'编辑链接'});
    await edit.getByRole('textbox').fill('https://example.test/final');await edit.getByRole('button',{name:'保存'}).click();
    await page.waitForFunction(()=>document.querySelector('[data-address=A1] a')?.href==='https://example.test/final');
    const popup=page.waitForEvent('popup');await run('打开链接');
    const destination=await popup;await destination.waitForURL('https://example.test/final');
    assert.equal(await destination.evaluate(()=>window.opener),null);await destination.close();
    const ctrlPopup=page.context().waitForEvent('page',{timeout:4000});await anchor.click({modifiers:['Control']});
    const ctrlDestination=await ctrlPopup;await ctrlDestination.waitForURL('https://example.test/final');await ctrlDestination.close();
    await run('移除链接');assert.equal(await anchor.count(),0);assert.equal(await cell('A1').innerText(),'网络文档');
    await undo.click();await anchor.waitFor();
    await cell('D2').click();await run('当前日期');assert.equal(await cell('D2').innerText(),'2026-11-26');
    await cell('E2').click();await run('当前时间');assert.equal(await cell('E2').innerText(),'16:05:07');
    assert.equal(await page.getByLabel('单元格内容或公式').inputValue(),'16:05:07');
    await undo.click();assert.equal(await cell('E2').innerText(),'');
    await page.getByRole('button',{name:'重做',exact:true}).click();
    await cell('B2').click();
    for (const [name,changedCell,expected] of [
      ['在上方插入行','B3','2'],['在下方插入行','C4','3'],['在左侧插入列','C2','2'],['在右侧插入列','D3','3']
    ]){
      await run(name);assert.equal(await cell(changedCell).innerText(),expected);
      await undo.click();assert.equal(await cell('C3').innerText(),'3');
    }
    await run('批注');await page.getByRole('textbox',{name:'批注内容'}).fill('核对数字');
    await page.getByRole('button',{name:'保存批注'}).click();await page.getByLabel('关闭批注').click();
    await cell('F2').click();await run('复选框');
    const checkbox=cell('F2').getByRole('checkbox',{name:'F2 复选框'});
    assert.equal(await checkbox.isChecked(),false);await checkbox.check();assert.equal(await checkbox.isChecked(),true);
    await undo.click();assert.equal(await checkbox.isChecked(),false);
    await cell('F2').click({position:{x:22,y:5}});await page.getByRole('grid').press('Space');assert.equal(await checkbox.isChecked(),true);
    await cell('F3').click();await page.getByRole('grid').press('Shift+ArrowDown');await run('下拉列表');
    const choices=page.getByRole('dialog',{name:'设置下拉列表'});
    await choices.getByRole('textbox').fill('甲，乙');await choices.getByRole('button',{name:'应用'}).click();
    await cell('F3').getByRole('combobox').selectOption('乙');
    await cell('F4').getByRole('combobox').selectOption('甲');
    await cell('F3').click({position:{x:4,y:4}});await page.getByRole('grid').press('Shift+ArrowDown');await run('下拉列表');
    assert.equal(await choices.getByRole('textbox').count(),2);
    await choices.getByRole('textbox',{name:'选项 2',exact:true}).fill('通过');
    await choices.getByRole('button',{name:'删除选项 1',exact:true}).click();
    await choices.getByRole('button',{name:'添加选项'}).click();
    await choices.getByRole('textbox',{name:'选项 2',exact:true}).fill('待审核');
    await choices.getByRole('button',{name:'应用'}).click();
    await page.waitForFunction(()=>document.querySelector('[data-address=F3] select')?.value==='通过');
    assert.deepEqual(pageErrors,[]);assert.equal(await cell('F3').getByRole('combobox').inputValue(),'通过');
    assert.equal(await cell('F4').getByRole('combobox').inputValue(),'');
    assert.equal(await page.evaluate(()=>book.getContent().sheets['sheet-1'].cells.F4.v),'甲');
    await undo.click();assert.equal(await cell('F3').getByRole('combobox').inputValue(),'乙');await page.getByRole('button',{name:'重做',exact:true}).click();
    await run('工作表');assert.equal(await page.getByRole('tab',{selected:true}).textContent(),'Sheet2');
    const bytes=await page.evaluate(async()=>Array.from(new Uint8Array(await (await book.exportFile()).arrayBuffer())));
    const zip=await JSZip.loadAsync(bytes),rels=await zip.file('xl/worksheets/_rels/sheet1.xml.rels').async('string');
    assert.match(rels,/https:\/\/example.test\/final/);assert.match(rels,/TargetMode="External"/);
    const xml=await zip.file('xl/worksheets/sheet1.xml').async('string');
    assert.match(xml,/<c\b[^>]*r="F2"[^>]*t="b"[^>]*><v>1<\/v>/);
    assert.match(xml,/<pm:checkboxes\b[^>]*refs="F2"/);
    await page.evaluate(bin=>mount({blob:new Blob([new Uint8Array(bin)]),readOnly:true}),bytes);
    assert.equal(await trigger.count(),0);assert.equal(await page.getByRole('tab').count(),2);
    assert.equal(await anchor.getAttribute('href'),'https://example.test/final');
    assert.equal(await cell('D2').innerText(),'2026-11-26');assert.equal(await cell('E2').innerText(),'16:05:07');
    assert.equal(await page.evaluate(()=>book.getContent().sheets['sheet-1'].cells.B2.c[0].t),'核对数字');
    assert.equal(await checkbox.isChecked(),true);assert.equal(await checkbox.isDisabled(),true);
    assert.equal(await cell('G2').getByRole('checkbox').count(),0);assert.equal(await cell('F3').innerText(),'通过');
    assert.match(xml,/通过,待审核/);assert.equal(await cell('F4').innerText(),'甲');
    console.log('PASS Insert placement, keyboard, links, dates/times, structure, notes, boolean checkboxes, dropdowns, undo and XLSX round trip');
  }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
