const assert=require('node:assert/strict');
const path=require('node:path');
const {chromium}=require('playwright');

(async()=>{
  const browser=await chromium.launch({channel:process.env.BROWSER_CHANNEL || 'chrome',headless:true});
  try{
    const page=await browser.newPage({viewport:{width:1450,height:900}});
    await page.route('https://common.test/**',route=>{
      const name=new URL(route.request().url()).pathname;
      if(name==='/')return route.fulfill({contentType:'text/html; charset=utf-8',body:'<!doctype html><link rel="stylesheet" href="/document-office.css"><main></main>'});
      return route.fulfill({path:path.join(__dirname,'..',name)});
    });
    await page.goto('https://common.test/');
    await page.evaluate(async()=>{
      const {createWordEditor}=await import('/document-word.js');
      window.mount=async(html='<p><br></p>')=>{
        window.editor?.destroy();
        window.editor=await createWordEditor({root:document.querySelector('main'),content:{html},readOnly:false,onChange:()=>{},
          uploadDocumentFile:async file=>'https://common.test/?file='+encodeURIComponent(file.name)});
      };
      await mount();
    });
    const body=page.getByRole('textbox',{name:'文档正文'});
    async function open() {
      await body.locator('p').first().hover();
      await page.getByRole('button',{name:'插入内容块'}).click();
      return page.getByRole('menu',{name:'插入内容',exact:true});
    }
    const fresh=()=>page.evaluate(()=>mount());
    for(const [name,selector] of [['标题 1','h1'],['标题 2','h2'],['标题 3','h3'],['有序列表','ol li'],['无序列表','ul li'],['代码块','pre'],['引用','blockquote'],['分割线','hr']]){
      await fresh(); await (await open()).getByRole('menuitem',{name,exact:true}).click();
      await body.locator(selector).waitFor({state:'attached'});
    }
    await fresh();
    await (await open()).getByRole('menuitem',{name:'任务',exact:true}).first().click();
    const check=body.getByRole('checkbox',{name:'完成待办'});
    await check.check();assert.equal(await check.isChecked(),true);
    await page.evaluate(async()=>{
      const blob=await editor.exportFile(editor.getContent());
      const {importDocumentDocx}=await import('/document-docx-import.js');
      await mount((await importDocumentDocx(blob)).html);
    });
    assert.equal(await check.isChecked(),true);await check.uncheck();
    await page.evaluate(()=>mount(editor.getContent().html));assert.equal(await check.isChecked(),false);
    await fresh();
    const media=Buffer.from('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==','base64');
    for(const [name,file] of [['图片',{name:'example.gif',mimeType:'image/gif',buffer:media}],['视频或文件',{name:'example.txt',mimeType:'text/plain',buffer:Buffer.from('sample')}]]){
      await fresh();
      const menu=await open();
      const [picker]=await Promise.all([page.waitForEvent('filechooser'),menu.getByRole('menuitem',{name,exact:true}).click()]);
      await picker.setFiles(file);
      if(name==='图片')await body.locator('img[alt="example.gif"]').waitFor();
      else assert.equal(await body.getByRole('link',{name:'example.txt'}).getAttribute('href'),'https://common.test/?file=example.txt');
    }
    await fresh();await body.locator('p').first().click();
    await page.evaluate(data=>{
      const binary=Uint8Array.from(atob(data),key=>key.charCodeAt(0));
      const transfer=new DataTransfer();
      transfer.items.add(new File([binary],'截图.gif',{type:'image/gif'}));
      document.querySelector('[data-word-editor]').dispatchEvent(new ClipboardEvent('paste',{clipboardData:transfer,bubbles:true,cancelable:true}));
    },media.toString('base64'));
    await body.locator('img[alt="截图.gif"]').waitFor();
    await page.evaluate(()=>{
      const p=document.querySelector('[data-word-editor] p'),rect=p.getBoundingClientRect(),transfer=new DataTransfer();
      transfer.items.add(new File(['example'],'迭代说明.txt',{type:'text/plain'}));
      p.dispatchEvent(new DragEvent('drop',{dataTransfer:transfer,bubbles:true,cancelable:true,clientX:rect.left+8,clientY:rect.top+8}));
    });
    await body.getByRole('link',{name:'迭代说明.txt'}).waitFor();
    await page.evaluate(()=>mount(editor.getContent().html));
    await body.locator('img[alt="截图.gif"]').waitFor();
    assert.equal(await body.getByRole('link',{name:'迭代说明.txt'}).getAttribute('href'),'https://common.test/?file='+encodeURIComponent('迭代说明.txt'));
    await fresh();
    await (await open()).locator(':scope > button').filter({hasText:'同步块'}).click();
    const sync=body.locator('[data-word-sync]').first();
    await sync.click();await page.keyboard.insertText('原始文本');
    const syncHtml=await sync.evaluate(node=>node.outerHTML);
    await page.evaluate(html=>mount(html+'<table><tr><td>'+html+'</td></tr></table>'),syncHtml);
    const nested=body.locator('td [data-word-sync]');
    await nested.click();await page.keyboard.press('End');await page.keyboard.insertText('更新');
    assert.equal(await sync.textContent(),'原始文本更新');
    assert.equal(await nested.textContent(),'原始文本更新');
    const saved=await page.evaluate(()=>editor.getContent().html);
    await page.evaluate(html=>mount(html),saved);
    assert.equal(await sync.textContent(),await nested.textContent());
    await fresh();
    await (await open()).locator(':scope > button').filter({hasText:'高亮块'}).click();
    const callout=body.locator('[data-word-callout]'), marker=callout.getByRole('button',{name:'设置高亮块样式'});
    await page.keyboard.insertText('第一行');await page.keyboard.press('Enter');await page.keyboard.insertText('第二行');
    assert.match(await callout.innerText(),/第一行[\s\S]+第二行/);
    await marker.click();
    await page.getByRole('dialog',{name:'高亮块样式'}).getByRole('button',{name:'绿色'}).click();
    await marker.click();
    await page.getByRole('dialog',{name:'高亮块样式'}).getByRole('button',{name:'✅'}).click();
    const styled=await page.evaluate(()=>editor.getContent().html);
    await page.evaluate(html=>mount(html),styled);
    assert.equal(await marker.textContent(),'✅');
    assert.equal(await callout.getAttribute('data-word-callout'),'green');
    assert.match(await callout.innerText(),/第一行[\s\S]+第二行/);
    await page.evaluate(async()=>{
      const blob=await editor.exportFile(editor.getContent());
      const {importDocumentDocx}=await import('/document-docx-import.js');
      await mount((await importDocumentDocx(blob)).html);
    });
    assert.equal(await callout.getAttribute('data-word-callout'),'green');
    assert.equal(await marker.textContent(),'✅');
    await page.evaluate(()=>mount('<p data-block-id="old" style="background-color:#fff3cd"><strong>原有高亮</strong></p>'));
    assert.equal(await callout.getAttribute('data-block-id'),'old');assert.equal(await callout.locator('strong').innerText(),'原有高亮');
    console.log('PASS basic formatting, upload actions, nested synchronized copies, editable callouts and save/reopen.');
  }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
