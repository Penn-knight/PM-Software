const {filterRows}=require('./sheet-menu-actions.cjs');
const assert = require('node:assert/strict');
const path = require('node:path');
const {chromium} = require('playwright');

(async () => {
  const browser=await chromium.launch({channel:'msedge',headless:true});
  try {
    const page=await browser.newPage({viewport:{width:1100,height:740}});
    const origin='http://fit.test';
    await page.route('**/*',route=>{
      const url=new URL(route.request().url());
      if(url.origin!==origin)return route.abort();
      if(url.pathname==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><main style="height:660px"></main>'});
      return route.fulfill({path:path.join(__dirname,'..',url.pathname)});
    });
    await page.goto(origin);
    await page.evaluate(async()=>{
      const {createSpreadsheetEditor}=await import('/document-spreadsheet.js');
      window.mount=async options=>{window.book?.destroy();window.book=await createSpreadsheetEditor({root:document.querySelector('main'),...options});};
      await mount({});
      const model=book.getContent(),sheet=model.sheets[model.order[0]];
      sheet.columns=[null,{wpx:105},{wpx:85}];
      sheet.rows=[];sheet.rows[5]={hidden:true};sheet.rows[29]={hpx:17};
      sheet.merges=[{s:{r:2,c:1},e:{r:2,c:2}}];
      sheet.cells={B1:{t:'s',v:'名称'}, B2:{t:'s',v:'应根据这一段可见文字调整列宽'},
        B3:{t:'s',v:'合并单元格不撑开单独一列'.repeat(25)},B6:{t:'s',v:'隐藏行中的长文字'.repeat(25)},
        A30:{t:'s',v:'仅看这一行'},B30:{t:'s',v:'甲乙'},C30:{t:'s',v:'带换行的内容'.repeat(8),style:{wrap:true}}};
      book.setContent(model);
    });
    const coord=page.getByLabel('单元格位置');
    const col=page.getByRole('columnheader',{name:'B',exact:true});
    const row=page.getByRole('rowheader',{name:'30',exact:true});
    const menu=page.getByRole('menu',{name:/[行列]操作/});
    const undo=page.getByRole('button',{name:'撤销',exact:true});
    const redo=page.getByRole('button',{name:'重做',exact:true});
    const width=node=>node.evaluate(el=>Math.round(el.getBoundingClientRect().width));
    const height=node=>node.evaluate(el=>Math.round(el.getBoundingClientRect().height));
    await page.locator('[data-address=D4]').click();
    await col.click({button:'right'});
    await menu.getByRole('menuitem',{name:/列宽设为 105 像素/}).click();
    const sizePrompt=page.getByRole('dialog',{name:'设置列宽'});
    await sizePrompt.getByRole('textbox').fill('158'); await sizePrompt.getByRole('button',{name:'应用'}).click();
    await page.waitForFunction(()=>book.getContent().sheets['sheet-1'].columns[1].wpx===158);
    assert.equal(await width(col),158);assert.equal(await coord.inputValue(),'B:B');
    await undo.click(); assert.equal(await width(col),105); await redo.click(); assert.equal(await width(col),158);
    await col.locator('[data-sheet-resize]').dblclick();
    const allWidth=await width(col);
    assert.ok(allWidth>160 && allWidth<350,'width fits visible text and ignores merged or hidden values: '+allWidth);
    assert.equal(await coord.inputValue(),'B:B');
    await filterRows(page,'仅看这一行');
    const filteredSelection=await coord.inputValue();
    assert.equal(filteredSelection,'B30','the active cell follows the first visible data row');
    await col.click({button:'right'});await menu.getByRole('menuitem',{name:'列宽自适应'}).click();
    const filteredWidth=await width(col);
    assert.ok(filteredWidth>20 && filteredWidth<allWidth,'only matching visible rows determine column width');
    await row.click({button:'right'});
    await menu.getByRole('menuitem',{name:/行高设为 17 像素/}).click();
    const rowPrompt=page.getByRole('dialog',{name:'设置行高'});
    await rowPrompt.getByRole('textbox').fill('41');await rowPrompt.getByRole('button',{name:'应用'}).click();
    await page.waitForFunction(()=>book.getContent().sheets['sheet-1'].rows[29].hpx===41);
    assert.equal(await height(row),41);
    await row.locator('[data-sheet-resize]').dblclick();
    const fitHeight=await height(row);
    assert.ok(fitHeight>90 && fitHeight<545,'wrapped contents determine height');
    await undo.click();assert.equal(await height(row),41);
    await redo.click();assert.equal(await height(row),fitHeight);
    assert.equal(await coord.inputValue(),'30:30','row context selects the entire row');
    const info=await page.evaluate(async()=>{
      const state=book.getContent(),sheet=state.sheets[state.order[0]];
      const blob=await book.exportFile(state);
      await mount({blob,readOnly:true});
      book.revealMatch({sheetId:book.getContent().order[0],address:'B30'});
      return {firstRow:sheet.rows[0]||null,edited:sheet.rows[29].hpx};
    });
    assert.deepEqual(info,{firstRow:null,edited:fitHeight});
    await page.waitForFunction(({width,height})=>{
      const heading=document.querySelectorAll('[role=columnheader]')[1];
      const row=document.querySelector('[aria-rowindex="30"] > [role=rowheader]');
      return heading?.textContent==='B' && Math.round(heading.getBoundingClientRect().width)===width &&
        row && Math.round(row.getBoundingClientRect().height)===height;
    },{width:filteredWidth,height:fitHeight});
    await col.click({button:'right'});assert.ok(await menu.getByRole('menuitem',{name:'隐藏列'}).isDisabled(),'read-only headers disable editing actions');
    console.log('PASS header context menu, manual and auto sizes, double-click, preserved selection, filter, hidden/merged cells, undo, XLSX reopen and read-only');
  }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
