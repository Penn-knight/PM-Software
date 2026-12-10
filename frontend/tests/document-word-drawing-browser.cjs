const {chromium}=require('playwright');
const path=require('node:path');
const assert=require('node:assert/strict');
const JSZip=require('jszip');

(async()=>{
  const browser=await chromium.launch({channel:process.env.BROWSER_CHANNEL || 'msedge',headless:true});
  try{
    const page=await browser.newPage({viewport:{width:1280,height:900}}),errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.route('https://draw.test/**',route=>{
      const name=new URL(route.request().url()).pathname;
      if(name==='/')return route.fulfill({contentType:'text/html',body:'<meta charset=utf-8><link rel=stylesheet href=/document-office.css><link rel=stylesheet href=/document-word-drawing.css><style>main{height:100vh}</style><main></main>'});
      return route.fulfill({path:path.join(__dirname,'..',name)});
    });
    await page.goto('https://draw.test/');
    await page.evaluate(async()=>{
      const {createWordEditor}=await import('/document-word.js');
      window.mount=async content=>{
        window.editor?.destroy();
        window.editor=await createWordEditor({root:document.querySelector('main'),content,readOnly:false,author:'成员',onChange:()=>{}});
      };
      await window.mount({html:'<p><br></p>',comments:[]});
    });
    for(const [i,type] of ['画板','思维导图','流程图','UML 图'].entries()){
      await page.locator('[data-word-editor] > p').last().hover();
      await page.getByRole('button',{name:'插入内容块'}).click();
      await page.getByRole('menuitem',{name:type,exact:true}).click();
      const dialog=page.getByRole('dialog',{name:'编辑'+type}),button=name=>dialog.getByRole('button',{name,exact:true});
      if(type==='画板'){
        const rect=await dialog.locator('canvas').boundingBox();
        await page.mouse.move(rect.x+50,rect.y+45);await page.mouse.down();
        await page.mouse.move(rect.x+160,rect.y+95,{steps:8});await page.mouse.up();
      }
      await button(['便签','分支','判断','类'][i]).click();
      await dialog.getByLabel('图形文字').fill('测试'+type);
      await button('完成').click();
      const img=page.locator('[data-word-editor] img').nth(i);await img.waitFor();
      const model=JSON.parse(await img.getAttribute('data-word-drawing'));
      assert.ok(model.nodes.some(n=>n.text==='测试'+type));
      if(type==='画板')assert.ok(model.strokes[0].length>1);
      await img.dblclick();
      await dialog.getByLabel('图形文字').fill('修改'+type);
      await button('完成').click();
      await page.waitForFunction(({i,type})=>document.querySelectorAll('[data-word-editor] img')[i]?.dataset.wordDrawing?.includes('修改'+type),{i,type});
      const saved=await img.getAttribute('data-word-drawing');assert.ok(saved.includes('修改'+type));
      await img.focus();await img.press('Enter');
      await dialog.getByLabel('图形文字').fill('放弃修改');await button('取消').click();
      await dialog.waitFor({state:'detached'});assert.equal(await img.getAttribute('data-word-drawing'),saved);
      await page.evaluate(()=>window.mount(window.editor.getContent()));
      assert.equal(await img.getAttribute('data-word-drawing'),saved);
    }
    const bytes=await page.evaluate(async()=>{
      const {exportDocumentDocx}=await import('/document-docx-export.js');
      const blob=await exportDocumentDocx(window.editor.getContent());
      window.exportedFile=blob;
      return [...new Uint8Array(await blob.arrayBuffer())];
    });
    const zip=await JSZip.loadAsync(bytes);
    assert.equal(Object.keys(zip.files).filter(x=>x.startsWith('word/media/')&&x.endsWith('.png')).length,4);
    const original=await page.locator('[data-word-editor] img').evaluateAll(images=>images.map(i=>i.dataset.wordDrawing));
    await page.evaluate(async()=>{
      const {importDocumentDocx}=await import('/document-docx-import.js');
      await window.mount(await importDocumentDocx(window.exportedFile));
    });
    assert.deepEqual(await page.locator('[data-word-editor] img').evaluateAll(images=>images.map(i=>i.dataset.wordDrawing)),original);
    const imported=page.locator('[data-word-editor] img').last();
    await imported.dblclick();
    const importedDialog=page.getByRole('dialog',{name:'编辑UML 图'});
    await importedDialog.getByLabel('图形文字').fill('DOCX 往返后的类');
    await importedDialog.getByRole('button',{name:'完成'}).click();
    await page.waitForFunction(()=>document.querySelector('[data-word-editor] img[alt*="DOCX 往返后的类"]'));
    assert.deepEqual(errors,[]);
    console.log('PASS four drawing editors: insert, pen, edit, save, reopen, cancel, keyboard and editable DOCX round trip');
  }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
