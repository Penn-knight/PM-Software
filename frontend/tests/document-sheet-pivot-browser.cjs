const {filterRows}=require('./sheet-menu-actions.cjs');
const assert=require('node:assert/strict');
const path=require('node:path');
const {chromium}=require('playwright');

(async()=>{
  const browser=await chromium.launch({channel:'msedge',headless:true});
  try{
    const page=await browser.newPage({viewport:{width:1200,height:720}});
    const origin='http://sheet-pivot.test';
    await page.route('**/*',r=>{
      const u=new URL(r.request().url());
      if(u.origin!==origin)return r.abort();
      if(u.pathname==='/')return r.fulfill({contentType:'text/html',body:'<!doctype html><meta charset=utf-8><main style="height:660px"></main>'});
      return r.fulfill({path:path.join(__dirname,'..',u.pathname)});
    });
    await page.goto(origin);
    await page.evaluate(async()=>{
      const {createSpreadsheetEditor}=await import('/document-spreadsheet.js');
      window.openSheet=async options=>{
        window.book?.destroy();window.changes=0;
        window.book=await createSpreadsheetEditor({root:document.querySelector('main'),onChange:()=>changes++,...options});
      };
      await openSheet({});
      const data=book.getContent(),sheet=data.sheets[data.order[0]];
      for(const [i,row] of [['团队','收入','地区'],['甲',10,'华东'],['乙',40,'华北'],['甲',20,'华东'],['甲','未知','华北'],['',15,'华东']].entries())
        for(const [j,v] of row.entries())sheet.cells[String.fromCharCode(66+j)+(i+2)]=typeof v==='number'?{t:'n',v,z:'[$¥-804]#,##0.00'}:{t:'s',v};
      // Include a cached numeric formula: aggregate its result, not its expression.
      sheet.cells.C5={t:'n',f:'10*2',v:20,z:'[$¥-804]#,##0.00'};
      book.setContent(data);
      window.readSummary=()=>{
        const m=book.getContent(),cells=m.sheets[m.order.at(-1)].cells;
        return Object.entries(cells).filter(([k])=>k.startsWith('B')).map(([,v])=>v.v);
      };
    });
    const grid=page.getByRole('grid'),cell=key=>grid.locator('[data-address="'+key+'"]');
    const source=page.getByRole('tab',{name:'Sheet1',exact:true});
    const modal=page.getByRole('dialog',{name:'插入数据透视表'});
    const insert=async()=>{
      await page.getByRole('button',{name:'插入',exact:true}).click();
      await page.getByRole('menuitem',{name:'数据透视表',exact:true}).click();
      await modal.waitFor();
    };
    const run=async op=>{
      await modal.getByLabel('汇总方式').selectOption(op);
      await modal.getByRole('button',{name:'生成汇总'}).click();
      await modal.waitFor({state:'hidden'});
      return page.evaluate(()=>readSummary());
    };
    await cell('C4').click();await insert();
    await modal.getByText('Sheet1 · B2:D7 · 5 行',{exact:true}).waitFor();
    assert.deepEqual(await run('sum'),['收入（求和）',30,40,15,85]);
    assert.equal(await page.evaluate(()=>changes),1);
    assert.match(await cell('B2').innerText(),/¥30\.00/);
    assert.equal(await cell('A4').innerText(),'（空白）');
    await page.getByRole('button',{name:'撤销',exact:true}).click();
    assert.equal(await page.getByRole('tab',{name:'汇总快照'}).count(),0);
    for(const [op,values] of [['count',[3,1,1,5]],['average',[15,40,15,85/4]],['min',[10,40,15,10]],['max',[20,40,15,40]]]){
      await source.click();await cell('B2').click();await insert();
      assert.deepEqual((await run(op)).slice(1),values);
    }
    await source.click();
    await cell('B2').click();await grid.press('Shift+ArrowRight');
    await grid.press('Shift+ArrowDown');await grid.press('Shift+ArrowDown');
    await insert();await modal.getByText('Sheet1 · B2:C4 · 2 行',{exact:true}).waitFor();
    assert.deepEqual(await run('sum'),['收入（求和）',10,40,50]);
    await source.click();await filterRows(page,'华东');
    await cell('B3').click();await insert();
    await modal.getByLabel('值字段').selectOption({label:'地区 · D'});
    await modal.getByRole('button',{name:'生成汇总'}).click();
    await modal.getByRole('alert').getByText(/没有数值/).waitFor();
    await modal.getByLabel('值字段').selectOption({label:'收入 · C'});
    assert.deepEqual(await run('sum'),['收入（求和）',30,15,45]);
    await page.evaluate(async()=>{const blob=await book.exportFile();await openSheet({blob,readOnly:true});});
    assert.deepEqual(await page.evaluate(()=>readSummary()),['收入（求和）',30,15,45]);
    await page.evaluate(()=>book.openPivot());
    assert.equal(await modal.count(),0,'read-only viewers cannot create snapshots');
    console.log('PASS pivot snapshots from selection or used data, grouping, totals, formulas, filters, undo, XLSX reopen and permissions');
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
