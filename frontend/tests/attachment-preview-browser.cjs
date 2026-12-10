const { chromium } = require('playwright');
const fs = require('node:fs');
const assert = require('node:assert/strict');
const XLSX = require('../vendor/xlsx.full.min.js');
const JSZip = require('jszip');
(async () => {
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([['名称', '数量'], ['测试附件', 42]]), '清单');
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([['第二张表']]), '统计');
  const xlsx = [...XLSX.write(workbook, {type:'buffer', bookType:'xlsx'})];
  const zip = new JSZip();
  zip.file('[Content_Types].xml', '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
  zip.file('_rels/.rels', '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
  zip.file('word/document.xml', '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Word附件预览测试</w:t></w:r></w:p></w:body></w:document>');
  const docx = [...await zip.generateAsync({type:'nodebuffer'})];
  const browser = await chromium.launch({channel:'msedge', headless:true});
  try {
    const page = await browser.newPage({viewport:{width:1280,height:800}});
    await page.route('**/attachment-preview-test', route => route.fulfill({contentType:'text/html', body:'<html><head><link rel="stylesheet" href="/styles-ui-system.css"></head><body class="ui-a-theme"><main id="preview" style="height:700px"></main></body></html>'}));
    await page.goto('http://localhost:8080/attachment-preview-test');
    await page.evaluate(async ({xlsx}) => {
      const {createDocumentPreview} = await import('/attachment-document-preview.js');
      document.querySelector('#preview').append(await createDocumentPreview({blob:new Blob([new Uint8Array(xlsx)])}, '测试.xlsx'));
    }, {xlsx});
    assert.match(await page.locator('table').innerText(), /测试附件/);
    assert.match(await page.locator('table').innerText(), /42/);
    await page.getByRole('button', {name:'统计', exact:true}).click();
    assert.match(await page.locator('table').innerText(), /第二张表/);
    await page.evaluate(async ({docx}) => {
      const {createDocumentPreview} = await import('/attachment-document-preview.js');
      document.querySelector('#preview').replaceChildren(await createDocumentPreview({blob:new Blob([new Uint8Array(docx)])}, '测试.docx'));
    }, {docx});
    await page.frameLocator('iframe').getByText('Word附件预览测试').waitFor();
    assert.equal(await page.locator('iframe').getAttribute('sandbox'), '');
    await page.evaluate(() => {document.querySelector('#preview').innerHTML = '<div class="bug-detail-drawer task-detail-drawer is-open"><section data-bug-attachment-section data-expanded="false"><div class="bug-detail-attachments">'+Array.from({length:6}, (_,i)=>'<article class="bug-detail-attachment">附件'+i+'</article>').join('')+'</div><button data-bug-attachment-toggle aria-expanded="false">展开更多</button></section><div class="bug-detail-media-preview" data-bug-detail-media-preview><div class="bug-detail-media-preview-dialog"></div></div></div>';});
    const metrics=await page.evaluate(()=> {const list=document.querySelector('.bug-detail-attachments'); const frame=document.querySelector('.bug-detail-media-preview-dialog').getBoundingClientRect();return {height:list.clientHeight, scroll:list.scrollHeight, x:frame.x,y:frame.y,w:frame.width,h:frame.height};});
    assert.equal(metrics.height,280); assert.equal(metrics.scroll,280);
    assert.equal(metrics.x,0); assert.equal(metrics.y,0); assert.equal(metrics.w,1280); assert.equal(metrics.h,800);
    const source = fs.readFileSync(require('node:path').join(__dirname, '../app.js'), 'utf8');
    const start = source.indexOf("  const attachmentToggle = event.target.closest('[data-bug-attachment-toggle]');");
    const end = source.indexOf('  const previewAttachmentButton', start);
    await page.evaluate(code => document.body.addEventListener('click', new Function('event', code)), source.slice(start, end));
    await page.locator('[data-bug-detail-media-preview]').evaluate(el => el.hidden = true);
    await page.locator('[data-bug-attachment-toggle]').evaluate(el => el.click());
    assert.equal(await page.locator('.bug-detail-attachment:visible').count(), 6);
    assert.equal(await page.locator('[data-bug-attachment-toggle]').innerText(), '收起');
    await page.locator('[data-bug-attachment-toggle]').evaluate(el => el.click());
    assert.equal(await page.locator('.bug-detail-attachment:visible').count(), 5);
    console.log('PASS: XLSX content/sheet switching, DOCX sandbox preview, five-row collapse/expand toggle, fullscreen viewport');
  } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
