const assert=require('node:assert/strict'),path=require('node:path'),JSZip=require('jszip');
const {chromium}=require('playwright');

(async()=>{
  const browser=await chromium.launch({channel:'msedge',headless:true});
  try{
    const page=await browser.newPage({viewport:{width:1440,height:820}});
    await page.route('**/*',route=>{
      const url=new URL(route.request().url());
      if(url.origin!=='http://saved-filter.test')return route.abort();
      if(url.pathname==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><main style="height:650px"></main>'});
      return route.fulfill({path:path.join(__dirname,'..',url.pathname)});
    });
    await page.goto('http://saved-filter.test');
    await page.evaluate(async()=>{
      const {createSpreadsheetEditor}=await import('/document-spreadsheet.js');
      window.mount=async options=>{window.book?.destroy();window.edits=0;
        window.book=await createSpreadsheetEditor({root:document.querySelector('main'),onChange:()=>edits++,...options});};
      const data=[['分组','进度','标记'],['甲',30,'A*B'],['乙',20,'AB'],['乙',10,'C'],['甲',40,'D'],['甲',5,'S']];
      const s={name:'进度',cells:{},rows:[null,null,null,{hidden:true,hpt:31}]};
      for(const [r,row] of data.entries())for(const [c,v] of row.entries())s.cells['ABC'[c]+(r+1)]={t:typeof v==='number'?'n':'s',v};
      await mount({content:{version:1,order:['s'],sheets:{s}}});
    });
    const grid=page.getByRole('grid'),rows=()=>grid.getByRole('rowheader').allTextContents();
    const filter=page.getByRole('button',{name:'筛选',exact:true}),panel=page.getByRole('dialog',{name:'列筛选'});
    const saved=()=>page.evaluate(()=>book.getContent().sheets[book.getContent().order[0]].autoFilter||null);
    async function open(col=0){
      if(!await filter.isVisible())await page.getByRole('button',{name:'更多',exact:true}).click();
      await filter.click();await panel.getByLabel('筛选列').selectOption(String(col));
    }
    const button=name=>panel.getByRole('button',{name,exact:true});
    async function condition(col,mode,value,op='应用'){
      await open(col);await panel.getByLabel('筛选条件').selectOption(mode);
      if(value!==undefined)await panel.getByLabel('比较值').fill(value);
      await button(op).click();
    }
    async function bytes(){return page.evaluate(async()=>Array.from(new Uint8Array(await (await book.exportFile()).arrayBuffer())));}
    async function reopen(bin,readOnly=false){await page.evaluate(([b,readOnly])=>mount({blob:new Blob([new Uint8Array(b)]),readOnly}),[bin,readOnly]);}
    await open();await panel.getByRole('checkbox',{name:'甲',exact:true}).check();await button('应用').click();
    assert.deepEqual(await rows(),['1','2','5','6']);assert.equal(await saved(),null);
    await condition(1,'greater','25','保存为工作表筛选');assert.deepEqual(await rows(),['1','2','5']);
    assert.equal((await saved()).ref,'A1:C6');assert.equal(await page.evaluate(()=>edits),1);
    const packed=await bytes(),zip=await JSZip.loadAsync(packed),part='xl/worksheets/sheet1.xml',xml=await zip.file(part).async('string');
    assert.match(xml,/<autoFilter ref="A1:C6">/);assert.match(xml,/<filter val="甲"/);assert.match(xml,/<customFilter operator="greaterThan" val="25"/);
    assert.match(xml,/<row\b[^>]*r="3"[^>]*hidden="1"/);assert.match(xml,/<row\b[^>]*r="4"[^>]*hidden="1"/);
    await reopen(packed,true);assert.deepEqual(await rows(),['1','2','5']);
    await open();assert.equal(await button('保存为工作表筛选').count(),0);assert.equal(await button('清除已保存筛选').count(),0);
    await button('清除全部').click();assert.ok((await rows()).includes('3'));assert.equal(await page.evaluate(()=>edits),0);
    await open();await button('恢复已保存筛选').click();assert.deepEqual(await rows(),['1','2','5']);
    await reopen(packed);await open();await button('清除已保存筛选').click();assert.equal(await saved(),null);
    const cleared=await JSZip.loadAsync(await bytes()),clearXML=await cleared.file(part).async('string');
    assert.doesNotMatch(clearXML,/<autoFilter\b/);assert.doesNotMatch(clearXML,/<row\b[^>]*r="3"[^>]*hidden="1"/);
    assert.match(clearXML,/<row\b[^>]*r="4"[^>]*hidden="1"/);
    await page.getByRole('button',{name:'撤销',exact:true}).click();assert.deepEqual(await rows(),['1','2','5']);
    await open();await button('清除全部').click();await condition(2,'contains','*','保存为工作表筛选');
    assert.deepEqual(await rows(),['1','2']);
    const wildcard=await bytes();const wildcardXML=await (await JSZip.loadAsync(wildcard)).file(part).async('string');
    assert.match(wildcardXML,/val="\*~\*\*"/);await reopen(wildcard);assert.deepEqual(await rows(),['1','2']);
    // A native Excel custom range starts after the title row and uses relative column IDs.
    const offset=xml.replace(/(<row r="(?:3|6)"[^>]*?) hidden="1"/g,'$1')
      .replace(/<autoFilter\b[\s\S]*?<\/autoFilter>/,'<autoFilter ref="B2:C5"><filterColumn colId="0"><customFilters><customFilter operator="lessThan" val="25"/></customFilters></filterColumn></autoFilter>');
    zip.file(part,offset);await reopen(Array.from(await zip.generateAsync({type:'nodebuffer'})));
    assert.deepEqual(await rows(),['1','2','3','6']);
    // Color filters are opaque to the editor. Ordinary edits must still round-trip the original rule.
    const protectedXML=xml.replace(/<autoFilter\b[\s\S]*?<\/autoFilter>/,'<autoFilter ref="A1:C6"><filterColumn colId="2" hiddenButton="1"><colorFilter dxfId="0"/></filterColumn></autoFilter>');
    zip.file(part,protectedXML);await reopen(Array.from(await zip.generateAsync({type:'nodebuffer'})));
    await open();assert.equal(await button('保存为工作表筛选').isDisabled(),true);assert.equal(await button('清除已保存筛选').isDisabled(),true);
    assert.match(await panel.innerText(),/高级 Excel 筛选/);
    const protectedAgain=await JSZip.loadAsync(await bytes());
    assert.match(await protectedAgain.file(part).async('string'),/<colorFilter dxfId="0"/);
    await page.evaluate(()=>mount({content:{version:1,order:['a'],sheets:{a:{name:'空行',cells:{A1:{t:'s',v:'值'},A4:{t:'n',v:8}}}}}}));
    await condition(0,'greater','1','保存为工作表筛选');
    const sparse=await bytes();const sparseXML=await (await JSZip.loadAsync(sparse)).file(part).async('string');
    assert.match(sparseXML,/<row\b[^>]*r="2"[^>]*hidden="1"/);assert.match(sparseXML,/<row\b[^>]*r="3"[^>]*hidden="1"/);
    await reopen(sparse);await condition(0,'blank',undefined,'保存为工作表筛选');
    assert.deepEqual(await rows(),['1','2','3']);
    console.log('PASS temporary vs saved filtering, Excel criteria and row visibility, manual hidden rows, restore/clear/undo, read-only, wildcard, offset range, opaque filters');
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
