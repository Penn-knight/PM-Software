const {filterRows}=require('./sheet-menu-actions.cjs');
const assert=require('node:assert/strict');
const path=require('node:path');
const {chromium}=require('playwright');
(async()=>{
  const browser=await chromium.launch({channel:'msedge',headless:true});
  try{
    const page=await browser.newPage({viewport:{width:1350,height:720}});
    const origin='http://sheet-rules.test';
    await page.route('**/*',route=>{
      const url=new URL(route.request().url());
      if(url.origin!==origin)return route.abort();
      if(url.pathname==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset=utf-8><main style="height:690px"></main>'});
      return route.fulfill({path:path.join(__dirname,'..',url.pathname)});
    });
    await page.goto(origin);
    await page.evaluate(async()=>{
      const {createSpreadsheetEditor}=await import('/document-spreadsheet.js');
      window.start=async options=>{
        window.book?.destroy();
        window.book=await createSpreadsheetEditor({root:document.querySelector('main'),...options});
      };
      await start({});
      const m=book.getContent(),s=m.sheets[m.order[0]];
      for(const c of 'ABCDEF')for(const [r,v] of [-10,0,10,20,20,'文字'].entries())
        s.cells[c+(r+1)]={t:typeof v==='number'?'n':'s',v};
      s.cells.G1={t:'s',v:'筛中'};s.cells.G5={t:'s',v:'筛中'};
      book.setContent(m);
    });
    const grid=page.getByRole('grid'),cell=k=>grid.locator('[data-address="'+k+'"]');
    const panel=page.locator('.sheet-condition-panel');
    const open=async()=>{
      const button=page.getByRole('button',{name:'条件格式',exact:true});
      if(!await button.isVisible())await page.getByRole('button',{name:'更多',exact:true}).click();
      await button.click();
    };
    const close=()=>panel.getByRole('button',{name:'关闭条件格式'}).click();
    const select=async(k,down=0)=>{
      await cell(k).click();for(let i=0;i<down;i++)await grid.press('Shift+ArrowDown');
    };
    const rule=async(k,mode,n)=>{
      await select(k,5);await open();await panel.locator('[data-condition-mode]').selectOption(mode);
      if(n)await panel.locator('[data-condition-value]').fill(String(n));
      await panel.getByRole('button',{name:'添加规则'}).click();await close();
    };
    const fill=k=>cell(k).evaluate(n=>n.style.backgroundColor);
    const bar=k=>cell(k).evaluate(n=>n.style.backgroundImage);
    for(const [c,op,n] of [['A','top',1],['B','bottom',1],['C','aboveAverage'],['D','belowAverage'],['E','colorScale'],['F','dataBar']])
      await rule(c+'1',op,n);
    async function visibleRules(){
      assert.equal(await fill('A3'),'');assert.ok(await fill('A4'));assert.ok(await fill('A5'),'top rank includes tied values');
      assert.ok(await fill('B1'));assert.equal(await fill('B2'),'');
      assert.equal(await fill('C2'),'');assert.ok(await fill('C3'));assert.ok(await fill('D2'));assert.equal(await fill('D3'),'');
      assert.notEqual(await fill('E1'),await fill('E3'));assert.notEqual(await fill('E3'),await fill('E4'));assert.equal(await fill('E5'),await fill('E4'));
      assert.equal(await fill('E6'),'');assert.equal(await bar('F6'),'');assert.match(await bar('F1'),/gradient/);assert.equal(await bar('F2'),'');
      assert.notEqual(await bar('F3'),await bar('F4'));assert.equal(await cell('F4').innerText(),'20','bar keeps cell text');
    }
    await visibleRules();
    const native=await page.evaluate(async()=>{
      window.file=await book.exportFile();
      const zip=XLSX.CFB.read(new Uint8Array(await file.arrayBuffer()),{type:'array'});
      const xml=new DOMParser().parseFromString(new TextDecoder().decode(XLSX.CFB.find(zip,'/xl/worksheets/sheet1.xml').content),'application/xml');
      return Array.from(xml.querySelectorAll('cfRule'),rule=>[rule.getAttribute('type'),rule.getAttribute('rank'),rule.getAttribute('bottom'),rule.getAttribute('aboveAverage'),rule.querySelectorAll('cfvo').length,rule.querySelectorAll('color').length]);
    });
    assert.deepEqual(native,[['top10','1',null,null,0,0],['top10','1','1',null,0,0],['aboveAverage',null,null,null,0,0],
      ['aboveAverage',null,null,'0',0,0],['colorScale',null,null,null,3,3],['dataBar',null,null,null,2,1]]);
    await page.evaluate(()=>start({blob:file,readOnly:true}));await visibleRules();
    await page.evaluate(()=>start({blob:file}));await visibleRules();
    await select('A4');await open();await panel.getByRole('button',{name:'清除选区规则'}).click();await close();
    assert.equal(await fill('A4'),'');assert.ok(await fill('A5'));assert.ok(await fill('B1'));
    await page.getByRole('button',{name:'撤销',exact:true}).click();await visibleRules();
    await filterRows(page,'筛中');await select('E1',1);await open();
    await panel.getByRole('button',{name:'清除选区规则'}).click();await close();
    await filterRows(page,'');assert.equal(await fill('E1'),'');assert.equal(await fill('E5'),'');assert.ok(await fill('E3'));
    await open();await panel.getByRole('button',{name:'清除全表规则'}).click();await close();
    assert.equal(await fill('A5'),'');assert.equal(await bar('F4'),'');assert.equal(await fill('E3'),'');
    await page.evaluate(async()=>{await start({blob:await book.exportFile()});});
    assert.equal(await page.evaluate(()=>{const m=book.getContent();return m.sheets[m.order[0]].conditions?.length||0;}),0);
    console.log('PASS Excel ranking ties, averages, scales, mixed-sign bars, native XML, read-only reopen, scoped clearing, undo and filtered ranges');
  }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
