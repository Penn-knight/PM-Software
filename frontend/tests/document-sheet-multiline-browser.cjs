const assert=require('node:assert/strict');
const path=require('node:path');
const {chromium}=require('playwright');

(async()=>{
  const browser=await chromium.launch({channel:'msedge',headless:true});
  try{
    const page=await browser.newPage({viewport:{width:1500,height:850}});
    const origin='http://sheet-lines.test';
    await page.route('**/*',route=>{
      const url=new URL(route.request().url());
      if(url.origin!==origin)return route.abort();
      if(url.pathname==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/styles-v2.css"><link rel="stylesheet" href="/mac-interface.css"><link rel="stylesheet" href="/document-office.css"><body class="ui-a-theme"><dialog id="documentOfficeEditor" open><main style="height:740px"></main></dialog>'});
      return route.fulfill({path:path.join(__dirname,'..',url.pathname)});
    });
    await page.goto(origin);
    const original='1. 进入画质设置\n2. 切换画质并检查\n3. 返回主场景';
    await page.evaluate(async text=>{
      const {createSpreadsheetEditor}=await import('/document-spreadsheet.js');
      window.mount=async options=>{
        window.book?.destroy();
        window.book=await createSpreadsheetEditor({root:document.querySelector('main'),...options});
      };
      await mount({content:{order:['s'],sheets:{s:{name:'画质',cells:{B2:{t:'s',v:text,style:{wrap:true,fontSize:15,bold:true}}},
        merges:[{s:{r:1,c:1},e:{r:1,c:2}}],columns:[{wch:12},{wpx:100},{wpx:130}],rows:[{}, {hpx:86}]}}}});
    },original);
    const cell=key=>page.locator('[role=gridcell][data-address="'+key+'"]');
    const edit=key=>page.getByRole('textbox',{name:'编辑 '+key,exact:true});
    const formula=page.getByRole('textbox',{name:'单元格内容或公式'});
    const b=cell('B2'),input=edit('B2');
    await page.evaluate(()=>book.runView('zoom'));
    const zoom=page.getByRole('dialog',{name:'工作表缩放'});
    await zoom.getByRole('combobox').selectOption('125');await zoom.getByRole('button',{name:'应用'}).click();
    await b.dblclick();
    assert.equal(await input.inputValue(),original);assert.equal(await formula.inputValue(),original);
    const shape=await input.evaluate(el=>{
      const cell=document.querySelector('[data-address=B2]'),size=cell.getBoundingClientRect(),area=el.getBoundingClientRect();
      return [Math.round(area.width-size.width),area.height>=size.height,Math.abs(area.left-size.left)<1,
        el.scrollWidth<=el.clientWidth,getComputedStyle(el).fontSize===getComputedStyle(cell).fontSize];
    });
    assert.deepEqual(shape,[0,true,true,true,true]);
    await input.evaluate(n=>n.setSelectionRange(3,5));await input.press('Alt+Enter');
    const changed=original.slice(0,3)+'\n'+original.slice(5);
    assert.equal(await formula.inputValue(),changed);
    assert.equal(await page.evaluate(()=>book.getContent().sheets.s.cells.B2.v),changed);
    const ime=await input.evaluate(el=>el.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',isComposing:true,bubbles:true,cancelable:true})));
    assert.equal(ime,true);assert.ok(await input.evaluate(el=>el===document.activeElement));
    await input.press('Escape');assert.equal(await b.innerText(),original);
    await b.click();await formula.focus();await formula.press('Control+End');await formula.press('Alt+Enter');
    await page.keyboard.insertText('4. 完成');assert.equal(await formula.inputValue(),original+'\n4. 完成');
    assert.ok((await formula.boundingBox()).height>26,'formula bar expands to display multiple lines when focused');
    await cell('A4').click();
    assert.equal(await b.innerText(),original+'\n4. 完成');
    await cell('A4').dblclick();await edit('A4').fill('123\n');await edit('A4').press('Tab');
    assert.deepEqual(await page.evaluate(()=>book.getContent().sheets.s.cells.A4),{t:'s',v:'123\n',style:{wrap:true}});
    await cell('A5').dblclick();await edit('A5').press('Alt+Enter');await edit('A5').press('Enter');
    assert.equal(await cell('A5').textContent(),'\n');
    await page.evaluate(async()=>{const blob=await book.exportFile();await mount({blob,readOnly:true});});
    await b.click();assert.equal(await formula.inputValue(),original+'\n4. 完成');
    assert.equal(await formula.getAttribute('readonly'),'');
    assert.equal(await cell('A4').textContent(),'123\n');
    console.log('PASS zoomed merged multiline cells, caret insertion, IME, formula bar, draft/cancel, blur, trailing breaks, Excel reopen and read-only');
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
