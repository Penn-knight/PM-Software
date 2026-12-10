const assert=require('node:assert/strict');
const path=require('node:path');
const {chromium}=require('playwright');

(async()=>{
  const browser=await chromium.launch({channel:process.env.BROWSER_CHANNEL || 'chrome',headless:true});
  try {
    const page=await browser.newPage(),errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    await page.route('https://review.test/**',route=>{
      const {pathname}=new URL(route.request().url());
      if(pathname==='/') return route.fulfill({contentType:'text/html',body:'<meta charset=utf-8><link rel="stylesheet" href="/document-office.css"><main style="height:96vh"></main>'});
      return route.fulfill({path:path.join(__dirname,'..',pathname)});
    });
    await page.goto('https://review.test/');
    await page.evaluate(async()=>{
      const {createWordEditor}=await import('/document-word.js');
      window.mount=async(content,readOnly=false)=>{
        window.editor?.destroy();
        window.editor=await createWordEditor({root:document.querySelector('main'),content,author:'测试者',readOnly,onChange(){}});
      };
      window.selectText=(value,start=0,length=value.length)=>{
        const article=document.querySelector('.word-page'),walker=document.createTreeWalker(article,NodeFilter.SHOW_TEXT);
        for(let text=walker.nextNode();text;text=walker.nextNode()){
          const at=text.data.indexOf(value);if(at<0)continue;
          article.focus();getSelection().setBaseAndExtent(text,at+start,text,at+start+length);return;
        }
        throw Error('Text not found '+value);
      };
      await mount({html:'<p>这个<b>旧词</b>在中间</p>'});editor.setMode('suggest');selectText('旧词');
    });
    const article=page.locator('.word-page'),panel=page.getByLabel('修订建议',{exact:true});
    await page.keyboard.insertText('新词');
    assert.equal(await article.locator('del').innerText(),'旧词');
    assert.equal(await article.locator('ins').innerText(),'新词');
    assert.equal(await panel.locator('section').count(),1);
    const saved=await page.evaluate(()=>editor.getContent());
    await page.evaluate(async content=>mount(content),saved);
    await panel.getByRole('button',{name:'拒绝',exact:true}).click();
    assert.equal(await article.innerText(),'这个旧词在中间');
    await page.evaluate(()=>{document.querySelector('.word-page').focus();});await page.keyboard.press('Control+z');
    assert.equal(await article.locator('ins').innerText(),'新词');
    const packet=await page.evaluate(async()=>{
      const file=await editor.exportFile(editor.getContent());
      const {importDocumentDocx}=await import('/document-docx-import.js');
      const html=(await importDocumentDocx(file)).html;
      const archive=XLSX.CFB.read(new Uint8Array(await file.arrayBuffer()),{type:'array'});
      return {html,xml:new TextDecoder().decode(XLSX.CFB.find(archive,'/word/document.xml').content)};
    });
    assert.match(packet.xml,/<w:ins [^>]*w:author="测试者"/);assert.match(packet.xml,/<w:delText[^>]*>旧词</);
    assert.match(packet.xml,/<w:t[^>]*>新词</);
    await page.evaluate(async html=>mount({html}),packet.html);
    assert.equal(await panel.locator('section').count(),1);
    await panel.getByRole('button',{name:'接受',exact:true}).click();
    assert.equal(await article.innerText(),'这个新词在中间');
    assert.equal(await article.locator('b,strong').innerText(),'新词');
    await page.evaluate(()=>{editor.setMode('suggest');selectText('在中间',3,0);});
    await page.keyboard.press('Backspace');assert.equal(await article.locator('del').innerText(),'间');
    await panel.getByRole('button',{name:'拒绝',exact:true}).click();
    await page.evaluate(()=>selectText('间',1,0));await page.keyboard.type('abc');
    assert.equal((await article.locator('ins').allTextContents()).join(''),'abc');
    await page.keyboard.press('Backspace');assert.equal((await article.locator('ins').allTextContents()).join(''),'ab');
    await page.evaluate(()=>{editor.setMode('read');});
    assert.equal(await article.getAttribute('contenteditable'),'false');assert.equal(await panel.getByRole('button',{name:'接受',exact:true}).count(),0);
    await page.evaluate(async content=>{await mount(content,true);editor.setMode('suggest');},saved);
    assert.equal(await article.getAttribute('contenteditable'),'false');assert.equal(await panel.getByRole('button',{name:'接受',exact:true}).count(),0);
    await page.evaluate(async()=>{await mount({html:'<p>甲乙</p><p>丙丁</p>'});editor.setMode('suggest');selectText('甲乙',1,0);});
    await page.keyboard.press('Enter');
    assert.equal(await article.locator(':scope > p').count(),3);
    assert.equal(await article.locator('ins[data-word-break]').count(),1);
    await panel.getByRole('button',{name:'拒绝',exact:true}).click();assert.equal(await article.locator('p').count(),2);
    await page.evaluate(()=>{
      const p=document.querySelectorAll('.word-page > p');p[0].normalize();p[1].normalize();
      p[0].closest('article').focus();getSelection().setBaseAndExtent(p[0].firstChild,1,p[1].firstChild,1);
    });
    await page.keyboard.insertText('新');assert.equal(await article.locator('del[data-word-break]').count(),1);
    const cross=await page.evaluate(async()=>{const {importDocumentDocx}=await import('/document-docx-import.js');return importDocumentDocx(await editor.exportFile(editor.getContent()));});
    await page.evaluate(async value=>mount(value),cross);assert.equal(await article.locator('del[data-word-break]').count(),1);
    await panel.getByRole('button',{name:'接受',exact:true}).click();
    assert.equal(await article.locator('p').count(),1);assert.equal(await article.innerText(),'甲新丁');
    await page.evaluate(()=>{editor.setMode('suggest');selectText('新');});
    const input=await page.context().newCDPSession(page);
    await input.send('Input.imeSetComposition',{text:'ce',selectionStart:2,selectionEnd:2});
    await input.send('Input.imeSetComposition',{text:'测试',selectionStart:2,selectionEnd:2});
    await input.send('Input.insertText',{text:'测试'});await input.detach();
    assert.equal((await article.locator('ins').allTextContents()).join(''),'测试',await article.innerHTML());
    assert.equal((await article.locator('del').allTextContents()).join(''),'新');
    await panel.getByRole('button',{name:'接受',exact:true}).click();
    await page.evaluate(()=>{
      selectText('测试');const clipboard=new DataTransfer();clipboard.setData('text/plain','两行\n三字');
      document.querySelector('.word-page').dispatchEvent(new ClipboardEvent('paste',{clipboardData:clipboard,bubbles:true,cancelable:true}));
    });
    assert.equal(await article.locator('ins').innerText(),'两行\n三字');
    await panel.getByRole('button',{name:'拒绝',exact:true}).click();
    assert.equal(await article.innerText(),'甲测试丁');
    await page.evaluate(()=>{editor.setMode('read');document.querySelector('.word-page').focus();});
    await article.press('Shift+F10');await page.getByRole('menuitem',{name:'添加批注'}).click();
    const note=page.getByRole('dialog',{name:'添加批注'});
    await note.getByRole('textbox').fill('阅读时批注');await note.getByRole('button',{name:'添加',exact:true}).click();
    await page.locator('.word-comments').getByText('阅读时批注',{exact:true}).waitFor({timeout:3000});
    assert.equal(await page.evaluate(()=>editor.getContent().comments.at(-1).text),'阅读时批注');
    await page.locator('.word-comments').getByRole('button',{name:'回复',exact:true}).click();
    const reply=page.getByRole('dialog',{name:'回复评论'});
    await reply.getByLabel('回复内容').fill('阅读时回复');await reply.getByRole('button',{name:'回复',exact:true}).click();
    await page.locator('.word-comment-reply').filter({hasText:'阅读时回复'}).waitFor();
    assert.equal(await page.evaluate(()=>editor.getContent().comments.at(-1).text),'阅读时回复');
    assert.equal(await article.isEditable(),false);
    assert.equal(await article.innerText(),'甲测试丁');
    assert.deepEqual(errors,[]);console.log('PASS suggestion insert/delete/replace, reopen, reject/accept, undo, permissions and native tracked Word round-trip.');
  } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
