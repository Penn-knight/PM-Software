const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const JSZip = require('jszip');
const {chromium} = require('playwright');

(async () => {
  const browser = await chromium.launch({channel:'msedge',headless:true});
  try {
    const page = await browser.newPage({viewport:{width:1600,height:820}});
    const origin='http://worksheet-export.test';
    await page.route('**/*',route=>{
      const url=new URL(route.request().url());
      if(url.origin!==origin)return route.abort();
      if(url.pathname==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><main style="height:760px"></main>'});
      return route.fulfill({path:path.join(__dirname,'..',url.pathname)});
    });
    await page.goto(origin);
    const conflict=await page.evaluate(async()=>{
      const {mergeSpreadsheetContent}=await import('/document-spreadsheet-model.js');
      const base={order:['a','b'],sheets:{a:{name:'A',cells:{}},b:{name:'B',cells:{}}}};
      const mine=structuredClone(base),theirs=structuredClone(base);
      mine.sheets.a.hidden=1;theirs.sheets.b.hidden=1;
      const result=mergeSpreadsheetContent(base,mine,theirs);
      return result.conflict && !result.content.sheets.b.hidden;
    });
    assert.ok(conflict,'concurrent hides keep a visible working copy and surface a conflict');
    await page.evaluate(async()=>{
      const {createSpreadsheetEditor}=await import('/document-spreadsheet.js');
      const content={order:['a','b','c'],sheets:{
        a:{name:'归档',cells:{},hidden:1},b:{name:'本周',tabColor:'#4E83FD',cells:{A1:{t:'s',v:'类别'},A2:{t:'s',v:'一'},B1:{t:'s',v:'数量'},B2:{t:'n',v:4}},
          charts:[{id:'weekly',title:'数量',type:'column',range:'A1:B2',anchor:{column:3,row:0,width:340,height:190}}]},
        c:{name:'内部表',cells:{},hidden:2}
      }};
      window.mount=async options=>{
        window.book?.destroy();
        window.book=await createSpreadsheetEditor({root:document.querySelector('main'),...options});
      };
      await mount({content});
    });
    const bytes=Buffer.from(await page.evaluate(async()=>[...new Uint8Array(await (await book.exportFile()).arrayBuffer())]));
    const zip=await JSZip.loadAsync(bytes);
    const workbook=await zip.file('xl/workbook.xml').async('string');
    assert.match(workbook,/<sheet\b[^>]*name="归档"[^>]*state="hidden"/);
    assert.match(workbook,/<sheet\b[^>]*name="内部表"[^>]*state="veryHidden"/);
    assert.match(workbook,/<workbookView\b[^>]*activeTab="1"/);
    const sheetPath='xl/worksheets/sheet2.xml';
    const sheet=await zip.file(sheetPath).async('string');
    assert.match(sheet,/<tabColor rgb="FF4E83FD"/);
    zip.file(sheetPath,sheet.replace('rgb="FF4E83FD"','theme="4" tint="0.2"'));
    const themed=await zip.generateAsync({type:'nodebuffer'});
    await page.evaluate(bytes=>mount({blob:new Blob([Uint8Array.from(bytes)])}),[...themed]);
    const reopened=await page.evaluate(()=>{const m=book.getContent();return m.order.map(id=>m.sheets[id]);});
    assert.deepEqual(reopened.map(s=>s.hidden||0),[1,0,2]);
    assert.match(reopened[1].tabColor,/^#[a-f0-9]{6}$/i);
    const saved=await JSZip.loadAsync(Buffer.from(await page.evaluate(async()=>[...new Uint8Array(await (await book.exportFile()).arrayBuffer())])));
    assert.match(await saved.file(sheetPath).async('string'),/<tabColor[^>]*theme="4"[^>]*tint="0.2"/);
    await page.getByRole('tab',{name:'本周',selected:true}).click({button:'right'});
    const download=page.waitForEvent('download');
    await page.getByRole('menuitem',{name:'导出为图片'}).click();
    const file=await download;
    assert.equal(file.suggestedFilename(),'本周.png');
    const png=await fs.readFile(await file.path());
    assert.equal(png.subarray(1,4).toString(),'PNG');
    assert.ok(png.readUInt32BE(16)>=690 && png.readUInt32BE(20)>=190,'includes the chart outside the two-cell data area');
    console.log('PASS native XLSX tab colors, themed colors, hidden/veryHidden, first visible tab and worksheet PNG with its chart');
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});
