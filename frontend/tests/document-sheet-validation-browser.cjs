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
      if(url.origin!=='http://validation.test')return route.abort();
      if(url.pathname==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><main style="height:650px"></main>'});
      return route.fulfill({path:path.join(__dirname,'..',url.pathname)});
    });
    await page.goto('http://validation.test');
    await page.evaluate(async()=>{
      const {createSpreadsheetEditor}=await import('/document-spreadsheet.js');
      window.mount=async options=>{window.book?.destroy();window.book=await createSpreadsheetEditor({root:document.querySelector('main'),...options});};
      await mount({});
      const m=book.getContent(),s=m.sheets[m.order[0]];
      m.date1904=true;for(const [k,v] of Object.entries({A1:5,A2:6,E1:11,E2:2}))s.cells[k]={t:'n',v};
      s.validations=[{attributes:{type:'custom',errorTitle:'保留此规则'},formula1:'LEN(F1)<4',ranges:[{top:0,bottom:3,left:5,right:5}]}];
      book.setContent(m);
    });
    const cell=k=>page.locator('[role=gridcell][data-address="'+k+'"]'), grid=page.getByRole('grid');
    const dialog=page.getByRole('dialog',{name:'数据验证'}), bar=page.getByLabel('单元格内容或公式');
    async function select(key,rows=1){await cell(key).click();for(let i=1;i<rows;i++)await grid.press('Shift+ArrowDown');}
    async function open(){await page.getByRole('button',{name:'菜单',exact:true}).click();await page.getByRole('menuitem',{name:'数据',exact:true}).click();await page.getByRole('menuitem',{name:'数据验证',exact:true}).click();}
    async function apply(key,rows,type,low,high){
      await select(key,rows);await open();await dialog.getByLabel('类型').selectOption(type);
      await dialog.getByLabel('最小值').fill(low);await dialog.getByLabel('最大值').fill(high);
      await dialog.getByRole('button',{name:'应用',exact:true}).click();
    }
    async function typeIn(key,value){await select(key);await bar.fill(value);await bar.press('Enter');}
    async function paste(text){
      await grid.evaluate((node,value)=>{const d=new DataTransfer();d.setData('text/plain',value);node.dispatchEvent(new ClipboardEvent('paste',{clipboardData:d,bubbles:true}));},text);
    }
    await apply('A1',2,'decimal','1','10');await apply('B1',1,'date','2024-02-01','2024-02-29');
    await cell('A1').dblclick();const edit=page.getByLabel('编辑 A1',{exact:true});
    await edit.fill('拒绝');assert.equal(await page.evaluate(()=>book.getContent().sheets['sheet-1'].cells.A1.v),5);
    await edit.press('Enter');assert.equal(await cell('A1').innerText(),'5');
    assert.match(await page.locator('[data-sheet-status]').textContent(),/A1.*数值/);
    await typeIn('A1','=3+4');assert.equal(await cell('A1').innerText(),'7');
    await typeIn('A1','=10+1');assert.equal(await cell('A1').innerText(),'7');
    assert.equal(await bar.inputValue(),'=3+4');
    await select('A1');await paste('8\n12');assert.equal(await cell('A1').innerText(),'7');assert.equal(await cell('A2').innerText(),'6');
    assert.match(await page.locator('[data-sheet-status]').textContent(),/A2/);
    await paste('10\n1');assert.equal(await cell('A1').innerText(),'10');assert.equal(await cell('A2').innerText(),'1');
    await select('E1',2);
    await grid.evaluate(node=>{window.transfer=new DataTransfer();node.dispatchEvent(new ClipboardEvent('copy',{clipboardData:transfer,bubbles:true}));});
    await select('A1');await grid.evaluate(node=>node.dispatchEvent(new ClipboardEvent('paste',{clipboardData:transfer,bubbles:true})));
    assert.equal(await cell('A1').innerText(),'10');assert.equal(await cell('A2').innerText(),'1');
    await typeIn('B1','2024-02-29');assert.equal(await cell('B1').innerText(),'2024-02-29');
    await typeIn('B1','2024-03-01');assert.equal(await cell('B1').innerText(),'2024-02-29');
    const bytes=await page.evaluate(async()=>Array.from(new Uint8Array(await (await book.exportFile()).arrayBuffer())));
    const zip=await JSZip.loadAsync(bytes),part='xl/worksheets/sheet1.xml',xml=await zip.file(part).async('string');
    assert.match(xml,/type="decimal"/);assert.match(xml,/type="date"/);assert.match(xml,/errorTitle="保留此规则"/);
    const startSerial=(Date.UTC(2024,1,1)-Date.UTC(1904,0,1))/864e5;
    assert.match(xml,new RegExp('<formula1>'+startSerial+'</formula1>'));
    // Preserve an imported extension and an unfamiliar namespaced attribute while editing another range.
    const source=xml.replace('errorTitle="保留此规则"','xmlns:x="urn:validation-test" x:tag="extra" errorTitle="保留此规则"')
      .replace('</worksheet>','<extLst><ext uri="validation-extension"><x:dataValidations xmlns:x="urn:validation-test"><x:value>kept</x:value></x:dataValidations></ext></extLst></worksheet>');
    zip.file(part,source);const imported=await zip.generateAsync({type:'nodebuffer'});
    await page.evaluate(bytes=>mount({blob:new Blob([new Uint8Array(bytes)])}),Array.from(imported));
    await select('A1');await open();
    assert.equal(await dialog.getByLabel('最小值').inputValue(),'1');assert.equal(await dialog.getByLabel('最大值').inputValue(),'10');
    await dialog.getByRole('button',{name:'移除选区中的数值规则'}).click();
    await typeIn('A1','99');assert.equal(await cell('A1').innerText(),'99');
    await typeIn('A2','99');assert.equal(await cell('A2').innerText(),'1');
    const restored=await page.evaluate(async()=>Array.from(new Uint8Array(await (await book.exportFile()).arrayBuffer())));
    const finalZip=await JSZip.loadAsync(restored),finalXml=await finalZip.file(part).async('string');
    assert.match(finalXml,/\bsqref="A2"/);assert.match(finalXml,/\bsqref="F1:F4"/);
    assert.match(finalXml,/x:tag="extra"/);assert.match(finalXml,/validation-extension/);
    await page.evaluate(bytes=>mount({blob:new Blob([new Uint8Array(bytes)]),readOnly:true}),restored);
    await select('B1');await open();assert.match(await dialog.innerText(),/2024-02-01 至 2024-02-29/);
    assert.equal(await dialog.getByRole('button',{name:/应用|移除/}).count(),0);
    console.log('PASS decimal/date validations: input, drafts, formula, atomic paste, partial removal, readonly, 1904 calendar and original Excel rules');
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
