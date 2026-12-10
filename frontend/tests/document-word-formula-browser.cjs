const {chromium} = require('playwright');
const JSZip = require('jszip');
const path = require('node:path');
const assert = require('node:assert/strict');

(async () => {
  const browser = await chromium.launch({channel:process.env.BROWSER_CHANNEL || 'chrome', headless:true});
  try {
    const page = await browser.newPage({viewport:{width:1440,height:900}});
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('https://formula.test/**', route => {
      const pathname = new URL(route.request().url()).pathname;
      if (pathname === '/') return route.fulfill({contentType:'text/html; charset=utf-8',body:'<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/document-office.css"><main style="height:100vh"></main>'});
      return route.fulfill({path:path.join(__dirname,'..',pathname)});
    });
    await page.goto('https://formula.test/');
    await page.evaluate(async () => {
      const {createWordEditor} = await import('/document-word.js');
      window.mount = async (content, readOnly=false, blob) => {
        window.editor?.destroy();
        window.editor = await createWordEditor({root:document.querySelector('main'),content,blob,readOnly,onChange:()=>{}});
      };
      await window.mount({html:'<p><br></p>'});
    });
    const body = page.getByRole('textbox',{name:'文档正文'});
    await body.locator('p').hover();
    await page.getByRole('button',{name:'插入内容块'}).click();
    await page.getByRole('menuitem',{name:'公式',exact:true}).click();
    const dialog=page.getByRole('dialog',{name:'编辑公式'}), input=dialog.getByRole('textbox');
    const formula = body.locator('[data-word-formula]');
    await body.getByLabel('添加 LaTeX 公式').waitFor();
    assert.equal(await input.getAttribute('placeholder'),'请输入公式');
    await dialog.getByText('按 ESC 完成输入').waitFor();
    await dialog.getByRole('button',{name:'查看帮助文档'}).click();
    await dialog.locator('pre').waitFor();
    const source=String.raw`\frac{x^2}{\sqrt{y}}`;
    await input.fill(source);
    await formula.locator('mfrac').waitFor();
    await input.press('Escape');
    await formula.locator('mfrac').waitFor();
    await formula.click();
    assert.equal(await input.inputValue(),source);
    await input.fill(String.raw`\frac{`);
    await dialog.locator('[aria-invalid=true]').waitFor();
    await input.fill(source);
    await formula.locator('msqrt').waitFor();
    await input.press('Escape');
    await formula.locator('msqrt').waitFor();
    const saved = await page.evaluate(() => editor.getContent());
    assert.ok(saved.html.includes(source));
    await page.evaluate(saved => mount(saved,true),saved);
    await formula.locator('msqrt').waitFor();
    await formula.click();
    assert.equal(await dialog.count(),0);
    const bytes = await page.evaluate(async () => {
      window.exported=await editor.exportFile(editor.getContent());
      return Array.from(new Uint8Array(await exported.arrayBuffer()));
    });
    const zip = await JSZip.loadAsync(Buffer.from(bytes));
    const xml = await zip.file('word/document.xml').async('string');
    assert.ok(xml.includes('<m:f>') && xml.includes('<m:rad>') && xml.includes('<m:sSup>'));
    await page.evaluate(() => mount(null,false,exported));
    await formula.locator('mfrac').waitFor();
    await formula.click();
    assert.equal(await input.inputValue(),source);
    await input.press('Escape');
    const externalXML = xml.replace(/<w:r><w:rPr><w:rStyle w:val="PMFormulaSource"\/>[\s\S]*?<\/w:r>/g,'');
    assert.notEqual(externalXML,xml);
    zip.file('word/document.xml',externalXML);
    const external = await zip.generateAsync({type:'uint8array'});
    await page.evaluate(async bytes => mount(null,false,new Blob([new Uint8Array(bytes)])),[...external]);
    await formula.locator('mfrac').waitFor();
    await formula.locator('msqrt').waitFor();
    assert.deepEqual(errors,[]);
    console.log('PASS equation insertion, live preview, validation, Escape completion, read-only, native Word export and reimport.');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
