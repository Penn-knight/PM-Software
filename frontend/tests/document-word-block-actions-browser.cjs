const assert = require('node:assert/strict');
const {chromium} = require('playwright');
const {withIsolatedApp} = require('./isolated-app.cjs');

async function verify(origin) {
  const browser = await chromium.launch({channel:process.env.BROWSER_CHANNEL || 'chrome',headless:true});
  try {
    const context = await browser.newContext({viewport:{width:1400,height:820}});
    const login = await context.request.post(origin+'/api/v1/auth/login',{data:{username:'alice',password:'alice123'}});
    const session = await login.json(), headers = {Authorization:'Bearer '+session.token};
    const base = origin+'/api/v1/projects/1/documents';
    const created = await context.request.post(base+'/create',{headers,data:{name:'段落验收',kind:'document'}});
    assert.equal(created.status(),201,await created.text());
    const id = (await created.json()).attachment.id;
    await context.grantPermissions(['clipboard-read','clipboard-write'],{origin});
    await context.addInitScript(value=>{
      localStorage.setItem('token',value.token);
      localStorage.setItem('user',JSON.stringify(value.user));
      Object.defineProperty(window,'Translator',{value:undefined,configurable:true});
    },session);
    const page=await context.newPage(), errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.goto(origin+'/?documentProject=1&document='+id+'&openFile=1');
    const editor=page.getByRole('textbox',{name:'文档正文'});
    await editor.waitFor();
    await editor.evaluate(node=>{
      for(let i=0;i<30;i++){
        const p=document.createElement('p');
        p.textContent=i===28?'Target paragraph':'Other paragraph '+i;
        node.append(p);
      }
      node.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText'}));
    });
    const paragraph=editor.getByText('Target paragraph',{exact:true});
    const blockId=await paragraph.getAttribute('data-block-id');
    assert.ok(blockId);
    const activate=async label=>{
      await paragraph.click();
      await page.keyboard.press('Shift+F10');
      await page.getByRole('menu',{name:'段落操作',exact:true}).getByRole('menuitem',{name:label,exact:true}).click();
    };
    await activate('复制链接');
    await page.getByText('已复制段落链接',{exact:true}).waitFor();
    const link=await page.evaluate(()=>navigator.clipboard.readText());
    assert.equal(new URL(link).searchParams.get('block'),blockId);
    assert.equal(new URL(link).searchParams.get('document'),String(id));
    await activate('分享');
    const sharing=page.locator('dialog.document-collaborators[open]');
    assert.equal(await sharing.getByLabel('分享链接',{exact:true}).inputValue(),link);
    await page.keyboard.press('Escape');
    await activate('保存为模板');
    const prompt=page.getByRole('dialog',{name:'保存为我的模板'});
    await prompt.getByRole('button',{name:'保存',exact:true}).click();
    await page.getByText('已保存到我的模板',{exact:true}).waitFor();
    const templates=await (await context.request.get(base+'/templates',{headers})).json();
    assert.equal(templates.templates.length,1);
    const model=await page.evaluate(async ({path,headers})=>{
      const {importDocumentDocx}=await import('/document-docx-import.js');
      return importDocumentDocx(await (await fetch(path,{headers})).blob());
    },{path:base+'/templates/'+templates.templates[0].id,headers});
    assert.ok(model.html.includes('Target paragraph'));
    assert.ok(!model.html.includes('Other paragraph'));
    let translated;
    await page.route('**/documents/'+id+'/translate',route=>{
      translated=route.request().postDataJSON().texts;
      return route.fulfill({json:{translations:translated.map(()=>'这一段的译文')}});
    });
    await activate('翻译');
    await page.getByRole('dialog',{name:'使用项目翻译服务？'}).getByRole('button',{name:'翻译',exact:true}).click();
    const pane=page.locator('.word-translation');
    await pane.getByRole('textbox',{name:'译文'}).waitFor();
    assert.deepEqual(translated,['Target paragraph']);
    await pane.getByRole('button',{name:'插入译文',exact:true}).click();
    await editor.getByText('这一段的译文',{exact:true}).waitFor();
    await page.keyboard.press('Control+s');
    await page.goto(link);
    await paragraph.waitFor();
    await page.waitForFunction(block=>{
      const target=document.querySelector('[data-word-editor] > [data-block-id="'+CSS.escape(block)+'"]');
      return target && target.getBoundingClientRect().top>0 && target.getBoundingClientRect().bottom<innerHeight;
    },blockId);
    await editor.getByText('Other paragraph 0',{exact:true}).click();
    await page.keyboard.press('End');
    await page.keyboard.press('Control+v');
    const pasted=editor.getByRole('link',{name:link,exact:true});
    await pasted.waitFor();
    await pasted.click();
    const targetBox=await paragraph.boundingBox();
    assert.ok(targetBox.y>0 && targetBox.y+targetBox.height<820);
    assert.deepEqual(errors,[]);
    console.log('PASS targeted paragraph translation, template contents, sharing and deep-link navigation');
  } finally {await browser.close();}
}
withIsolatedApp(verify).catch(error=>{console.error(error);process.exitCode=1;});
