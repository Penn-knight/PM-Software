const assert=require('node:assert/strict');
const path=require('node:path');
const {chromium}=require('playwright');
const JSZip=require('jszip');

(async()=>{
  const browser=await chromium.launch({channel:'msedge',headless:true});
  try{
    const page=await browser.newPage({viewport:{width:1280,height:750}});
    await page.route('**/*',route=>{
      const url=new URL(route.request().url());
      if(url.origin!=='http://cleanup.test')return route.abort();
      if(url.pathname==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><main style="height:650px"></main>'});
      return route.fulfill({path:path.join(__dirname,'..',url.pathname)});
    });
    await page.goto('http://cleanup.test');
    await page.evaluate(async()=>{
      const {createSpreadsheetEditor}=await import('/document-spreadsheet.js');
      window.mount=async options=>{
        window.book?.destroy();
        window.book=await createSpreadsheetEditor({root:document.querySelector('main'),...options});
      };
      await mount({});
      const model=book.getContent(),sheet=model.sheets[model.order[0]];
      for(const [key,v] of Object.entries({A1:'甲,001,=1+1',A2:'乙,002,文本',B1:'已有内容',
        D1:'  Foo  ',D2:' fOo ',D3:'条目',F1:'左,右',F2:'左,右'}))sheet.cells[key]={t:'s',v};
      sheet.cells.G1={t:'n',f:'1+1',v:2};
      sheet.merges=[{s:{c:6,r:1},e:{c:7,r:1}}];
      book.setContent(model);
    });
    const cell=key=>page.locator('[role=gridcell][data-address="'+key+'"]');
    const grid=page.getByRole('grid');
    async function range(key,rows=1){
      await cell(key).click();
      for(let i=1;i<rows;i++)await grid.press('Shift+ArrowDown');
    }
    async function action(group,label){
      await page.getByRole('button',{name:'菜单',exact:true}).click();
      await page.getByRole('menuitem',{name:group,exact:true}).click();
      await page.getByRole('menuitem',{name:label,exact:true}).click();
    }
    async function split(){
      await action('数据','分列');
      await page.getByRole('dialog',{name:'分列'}).getByRole('button',{name:'分列',exact:true}).click();
    }
    const undo=page.getByRole('button',{name:'撤销',exact:true});
    const redo=page.getByRole('button',{name:'重做',exact:true});
    const confirm=page.getByRole('dialog',{name:'覆盖已有内容？'});
    await range('A1',2);await split();
    await confirm.getByRole('button',{name:'取消'}).click();assert.equal(await cell('B1').innerText(),'已有内容');
    await split();await confirm.getByRole('button',{name:'覆盖并分列'}).click();
    await page.waitForFunction(()=>document.querySelector('[data-address=B1]').textContent==='001');
    assert.equal(await cell('A2').innerText(),'乙');assert.equal(await cell('C1').innerText(),'=1+1');
    assert.equal(await page.evaluate(()=>book.getContent().sheets['sheet-1'].cells.C1.f),undefined);
    await undo.click();assert.equal(await cell('A1').innerText(),'甲,001,=1+1');await redo.click();
    await range('F1');await split();await page.waitForFunction(()=>document.querySelector('[data-sheet-status]').textContent.includes('公式'));
    assert.equal(await cell('G1').innerText(),'2');assert.equal(await cell('F1').innerText(),'左,右');
    await range('F2');await split();await page.waitForFunction(()=>document.querySelector('[data-sheet-status]').textContent.includes('合并'));
    assert.equal(await cell('F2').innerText(),'左,右');
    await range('D1',3);await action('数据','清理首尾空格');assert.equal(await cell('D1').textContent(),'Foo');assert.equal(await cell('D2').textContent(),'fOo');
    await action('格式','高亮重复值');
    const fill=key=>cell(key).evaluate(node=>node.style.backgroundColor);
    const highlighted=await fill('D1');assert.ok(highlighted);assert.equal(await fill('D2'),highlighted);assert.equal(await fill('D3'),'');
    await range('D2');const input=page.getByLabel('单元格内容或公式');
    await input.fill('不同值');await input.press('Enter');assert.equal(await fill('D1'),'');assert.equal(await fill('D2'),'');
    await undo.click();assert.equal(await fill('D1'),highlighted);
    const bytes=await page.evaluate(async()=>Array.from(new Uint8Array(await (await book.exportFile()).arrayBuffer())));
    const zip=await JSZip.loadAsync(bytes),xml=await zip.file('xl/worksheets/sheet1.xml').async('string');
    const rule=xml.match(/<conditionalFormatting\b[^>]*sqref="D1:D3"[^>]*>([\s\S]*?)<\/conditionalFormatting>/);
    assert.ok(rule);assert.match(rule[1],/type="duplicateValues"/);assert.match(rule[1],/dxfId="\d+"/);assert.doesNotMatch(rule[1],/<formula\b/);
    await page.evaluate(data=>mount({blob:new Blob([new Uint8Array(data)]),readOnly:true}),bytes);
    assert.equal(await fill('D2'),highlighted);assert.equal(await fill('D3'),'');
    assert.equal(await cell('B1').innerText(),'001');assert.equal(await cell('C1').innerText(),'=1+1');
    console.log('PASS split confirmation, literal data, formula and merge guards, trim, live duplicateValues rule, undo and XLSX round trip');
  }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
