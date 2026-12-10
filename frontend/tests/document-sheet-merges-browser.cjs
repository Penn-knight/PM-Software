const assert=require('node:assert/strict');
const path=require('node:path');
const {chromium}=require('playwright');
(async()=>{
  const browser=await chromium.launch({channel:'msedge',headless:true});
  try{
    const page=await browser.newPage({viewport:{width:1600,height:740}});
    const origin='http://sheet-merge.test';
    await page.route('**/*',route=>{
      const loc=new URL(route.request().url());if(loc.origin!==origin)return route.abort();
      if(loc.pathname==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset=utf-8><main style="height:710px"></main>'});
      return route.fulfill({path:path.join(__dirname,'..',loc.pathname)});
    });
    await page.goto(origin);
    await page.evaluate(async()=>{
      const {createSpreadsheetEditor}=await import('/document-spreadsheet.js');
      window.openSheet=async options=>{
        window.book?.destroy();window.writes=0;
        window.book=await createSpreadsheetEditor({root:document.querySelector('main'),onChange:()=>writes++,...options});
      };
      window.worksheet=()=>{const m=book.getContent();return m.sheets[m.order[0]];};
      window.ranges=()=>worksheet().merges?.map(r=>XLSX.utils.encode_range(r)).sort()||[];
      await openSheet({});
      const m=book.getContent(),s=m.sheets[m.order[0]];
      s.cells={A1:{t:'s',v:'行一'},A2:{t:'s',v:'行二'},B1:{t:'n',v:7,style:{bold:true},z:'0.00'},
        B2:{t:'s',v:'超链接',l:{Target:'https://example.org'},c:[{a:'QA',t:'备注'}]}};
      const pixel=document.createElement('canvas');pixel.width=pixel.height=1;
      s.cells.F4={t:'z',style:{fill:'#cdeeff'},picture:{name:'原图',data:pixel.toDataURL(),width:1,height:1}};
      book.setContent(m);
    });
    const grid=page.getByRole('grid'), cell=k=>grid.locator('[data-address="'+k+'"]');
    const menu=page.getByRole('combobox',{name:'合并单元格',exact:true}), status=page.locator('[data-sheet-status]');
    const dialog=page.getByRole('dialog',{name:'合并单元格'});
    const range=async(key,directions)=>{
      await cell(key).click();
      for(const d of directions)await grid.press('Shift+Arrow'+d);
    };
    const state=()=>page.evaluate(()=>ranges());
    const accept=()=>dialog.getByRole('button',{name:'合并',exact:true}).click();
    await range('A1',['Right','Down']);await menu.selectOption('across');
    await dialog.getByText(/每行最左侧.*2 个单元格/).waitFor();await dialog.getByRole('button',{name:'取消'}).click();
    assert.deepEqual(await state(),[]);assert.equal(await page.evaluate(()=>writes),0);
    await menu.selectOption('across');await accept();
    await grid.locator('[data-address=A2][aria-colspan="2"]').waitFor();
    assert.deepEqual(await state(),['A1:B1','A2:B2']);
    assert.deepEqual(await page.evaluate(()=>worksheet().cells.B1),{t:'z',style:{bold:true},z:'0.00'});
    assert.equal(await cell('A2').innerText(),'行二');
    await menu.selectOption('across');assert.equal(await page.evaluate(()=>writes),1,'identical merges are a no-op');
    await menu.selectOption('down');await status.getByText(/跨越了新的分组/).waitFor();assert.equal(await page.evaluate(()=>writes),1);
    await range('C1',['Left']);await menu.selectOption('split');
    await status.getByText(/只覆盖部分合并单元格/).waitFor();assert.deepEqual(await state(),['A1:B1','A2:B2']);
    await cell('A2').click();await menu.selectOption('split');assert.deepEqual(await state(),['A1:B1']);
    await page.getByRole('button',{name:'撤销',exact:true}).click();
    await page.getByRole('button',{name:'撤销',exact:true}).click();
    const restored=await page.evaluate(()=>worksheet().cells.B2);assert.equal(restored.l.Target,'https://example.org');assert.equal(restored.c[0].t,'备注');
    await range('A1',['Right','Down']);await menu.selectOption('down');
    await dialog.getByText(/每列最上方/).waitFor();await accept();
    await grid.locator('[data-address=B1][aria-rowspan="2"]').waitFor();
    assert.deepEqual(await state(),['A1:A2','B1:B2']);
    assert.equal(await cell('B1').innerText(),'7.00');
    await page.evaluate(async()=>{window.file=await book.exportFile();});
    await menu.selectOption('split');assert.deepEqual(await state(),[],'split all the just-created column groups');
    await range('E4',['Right']);await menu.selectOption('merge');
    await dialog.getByText(/1 个单元格.*图片/).waitFor();
    await dialog.getByRole('button',{name:'取消'}).click();
    await cell('F4').getByRole('img',{name:'原图'}).waitFor();
    await menu.selectOption('merge');await accept();
    await cell('E4').and(grid.locator('[aria-colspan="2"]')).waitFor();
    assert.deepEqual(await page.evaluate(()=>worksheet().cells.F4),{t:'z',style:{fill:'#cdeeff'}});
    const imageFiles=()=>page.evaluate(async()=>{
      const zip=XLSX.CFB.read(new Uint8Array(await (await book.exportFile()).arrayBuffer()),{type:'array'});
      return zip.FullPaths.filter(path=>/\/xl\/media\/.+\.png$/.test(path)).length;
    });
    assert.equal(await imageFiles(),0,'discarded picture is removed from XLSX');
    await page.getByRole('button',{name:'撤销',exact:true}).click();
    await cell('F4').getByRole('img',{name:'原图'}).waitFor();assert.equal(await imageFiles(),1);
    await range('F4',['Right']);await menu.selectOption('merge');
    assert.equal(await dialog.isVisible(),false,'a picture in the retained master needs no confirmation');
    await cell('F4').getByRole('img',{name:'原图'}).waitFor();
    await page.evaluate(()=>openSheet({blob:file,readOnly:true}));
    assert.deepEqual(await state(),['A1:A2','B1:B2']);
    assert.equal(await cell('B1').getAttribute('aria-rowspan'),'2');
    assert.equal(await menu.isVisible(),false);
    console.log('PASS horizontal/vertical merges, grouped and single splits, conflict and data-loss protection, formatting, undo and XLSX reopen');
  }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
