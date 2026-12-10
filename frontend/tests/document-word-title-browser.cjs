const assert=require('node:assert/strict');
const path=require('node:path');
const {chromium}=require('playwright');

(async()=>{
  const browser=await chromium.launch({channel:process.env.BROWSER_CHANNEL || 'chrome',headless:true});
  try{
    const page=await browser.newPage({viewport:{width:1280,height:800}});
    await page.route('https://word-title.test/**',route=>{
      const name=new URL(route.request().url()).pathname;
      if(name==='/')return route.fulfill({contentType:'text/html; charset=utf-8',body:'<!DOCTYPE html><link rel="stylesheet" href="/document-office.css"><main></main>'});
      return route.fulfill({path:path.join(__dirname,'..',name)});
    });
    await page.goto('https://word-title.test/');
    await page.evaluate(async()=>{
      const {createWordEditor}=await import('/document-word.js');
      window.mount=async(content,readOnly=false,blob)=>{
        window.editor?.destroy();
        window.editor=await createWordEditor({root:document.querySelector('main'),content,blob,readOnly,creatorName:'作者',updatedAt:'2026-10-01',onChange:()=>{}});
      };
      await mount({html:'<h1>旧文档第一节</h1><p><br></p>'});
    });
    const title=page.getByRole('textbox',{name:'文档标题'}), body=page.getByRole('textbox',{name:'文档正文'});
    assert.equal(await title.inputValue(),'');
    assert.equal(await body.locator('h1').textContent(),'旧文档第一节');
    await title.fill('文档名称');
    await title.press('Control+z');
    assert.equal(await title.inputValue(),'');
    await title.press('Control+Shift+z');
    assert.equal(await title.inputValue(),'文档名称');
    await title.press('Enter');
    assert.ok(await body.evaluate(el=>el===document.activeElement));
    await body.locator('p').hover();
    await page.getByRole('button',{name:'插入内容块'}).click();
    await page.getByRole('menuitem',{name:'标题 1',exact:true}).click();
    await page.keyboard.insertText('正文标题');
    assert.equal(await title.inputValue(),'文档名称');
    assert.deepEqual(await body.locator('h1').allTextContents(),['旧文档第一节','正文标题']);
    const boxes=await Promise.all([title.boundingBox(),page.locator('.word-document-meta').boundingBox(),body.boundingBox()]);
    assert.ok(boxes[0].y+boxes[0].height<=boxes[1].y && boxes[1].y+boxes[1].height<=boxes[2].y);
    await page.evaluate(async()=>{window.saved=editor.getContent();window.bytes=await editor.exportFile(saved);await mount(saved,true);});
    assert.equal(await title.isEditable(),false);
    assert.equal(await title.inputValue(),'文档名称');
    await page.evaluate(()=>mount(null,false,bytes));
    assert.equal(await title.inputValue(),'文档名称');
    assert.deepEqual(await body.locator('h1').allTextContents(),['旧文档第一节','正文标题']);
    console.log('PASS independent document title, body headings, metadata order, undo/redo, readonly and DOCX round-trip.');
    await page.evaluate(async()=>{
      await mount({html:'<p><span data-word-button="follow">已关注文档更新</span>、<span data-word-button="copy">创建副本</span>、<a href="https://word-title.test/example" data-word-button="link">说明</a></p>'});
      const bytes=await editor.exportFile(editor.getContent());
      await mount(null,true,bytes);
    });
    await body.getByRole('button',{name:'关注文档更新',exact:true}).waitFor();
    await body.getByRole('button',{name:'创建副本',exact:true}).waitFor();
    assert.equal(await body.getByRole('link',{name:'说明'}).getAttribute('data-word-button'),'link');
    assert.doesNotMatch(await page.evaluate(()=>editor.getContent().html),/已关注/);
  }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
