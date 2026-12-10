const assert=require('node:assert/strict');
const path=require('node:path');
const fs=require('node:fs/promises');
const http=require('node:http');
const {chromium}=require('playwright');

(async()=>{
  const browser=await chromium.launch({channel:process.env.BROWSER_CHANNEL || 'chrome',headless:true});
  const server=http.createServer(async(request,response)=>{
    const name=new URL(request.url,'http://localhost').pathname;
    if(name==='/'){
      response.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});
      response.end('<!doctype html><meta charset=utf-8><link rel=stylesheet href=/document-office.css><link rel=stylesheet href=/document-word-widgets.css><main style="height:98vh"></main>');
      return;
    }
    if(!/^\/(?:[\w-]+\.(?:js|css)|vendor\/[\w.-]+\.js)$/.test(name)){response.writeHead(404).end();return;}
    try{
      const bytes=await fs.readFile(path.join(__dirname,'..',name));
      response.writeHead(200,{'Content-Type':name.endsWith('.css')?'text/css':'text/javascript'});response.end(bytes);
    }catch{response.writeHead(404).end();}
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  try{
    const tab=await browser.newPage({viewport:{width:1500,height:900}});
    tab.setDefaultTimeout(10000);
    await tab.goto('http://127.0.0.1:'+server.address().port);
    await tab.evaluate(async()=>{
      const {createWordEditor}=await import('/document-word.js');
      window.mount=async(content,readOnly=false,blob)=>{
        window.editor?.destroy();
        window.editor=await createWordEditor({root:document.querySelector('main'),author:'测试',content,blob,readOnly,onChange(){}});
      };
      await mount({html:'<p><br></p>'});
    });
    const page=tab.getByRole('textbox',{name:'文档正文'}),drawing=tab.getByRole('region',{name:'文本绘图'});
    const code=drawing.getByRole('textbox',{name:'Mermaid 代码'}),frame=tab.frameLocator('iframe[title="文本绘图"]');
    await page.locator('p').hover();await tab.getByRole('button',{name:'插入内容块',exact:true}).click();
    await tab.getByRole('menuitem',{name:'文本绘图',exact:true}).click();
    await drawing.getByText('输入代码即可展示图表',{exact:true}).waitFor();
    await tab.mouse.move(0,0);
    assert.equal(await tab.getByRole('dialog').count(),0);
    assert.equal(await code.inputValue(),'');
    assert.deepEqual(await drawing.locator('.word-text-drawing-gutter').allTextContents(),['1']);
    const box=await drawing.locator('..').boundingBox();
    assert.deepEqual([box.width,box.height],[818,280]);
    assert.equal(await drawing.getByRole('toolbar').evaluate(el=>getComputedStyle(el).opacity),'0');
    async function choose(kind,name){
      await drawing.hover();
      await drawing.getByRole('button',{name:kind,exact:true}).click();
      await drawing.getByRole('menuitem',{name,exact:true}).click();
    }
    const src='flowchart LR\n  A[需求] --> B[验收]';
    await code.fill(src);
    await frame.locator('main svg').waitFor().catch(async error=>{
      console.error('Preview status:',await frame.locator('body').innerText());throw error;
    });
    assert.match(await frame.locator('svg').textContent(),/验收/);
    assert.equal(await drawing.locator('.word-text-drawing-gutter').innerText(),'1\n2');
    assert.equal(await drawing.locator('iframe').getAttribute('sandbox'),'allow-scripts');
    await code.fill('不是有效图表');
    await frame.getByRole('status').getByText('图表语法有误，请检查 Mermaid 代码').waitFor();
    await code.press('Control+z');
    await frame.locator('main svg').waitFor();
    assert.equal(await code.inputValue(),src);
    assert.equal(await code.evaluate(el=>el===document.activeElement),true);
    for(const [label,prefix] of Object.entries({'流程图':'flowchart','时序图':'sequenceDiagram','类图':'classDiagram','ER图':'erDiagram','甘特图':'gantt','饼图':'pie','脑图':'mindmap'})){
      const previous=await frame.locator('main svg').getAttribute('id');
      await choose('模板',label);assert((await code.inputValue()).startsWith(prefix));
      await frame.locator('main > svg:not([id="'+previous+'"])').waitFor();
    }
    await choose('视图','仅展示图表');assert(!(await code.isVisible()));
    await choose('视图','仅展示代码');assert.equal(await drawing.locator('.word-text-drawing-preview').isVisible(),false);
    await choose('视图','展示代码和图表');
    await choose('模板','流程图');
    assert.match(await code.inputValue(),/A\(\[注册\/登录\]\)-->B\[输入手机号\]/);
    const colors=new Set();
    for(const theme of ['默认','灰色','绿色','黄色']){
      const prev=await frame.locator('main svg').getAttribute('id');
      await choose('主题',theme);
      const node=frame.locator('main > svg:not([id="'+prev+'"]) g.node :is(rect,path,polygon)').first();
      await node.waitFor();
      colors.add(await node.evaluate(el=>getComputedStyle(el).fill));
    }
    assert.equal(colors.size,4);
    const model=()=>drawing.locator('..').evaluate(el=>JSON.parse(el.dataset.wordWidget));
    assert.equal((await model()).theme,'yellow');
    await drawing.getByRole('button',{name:'全屏',exact:true}).click();
    assert(await drawing.evaluate(el=>el===document.fullscreenElement));
    await drawing.getByRole('button',{name:'退出全屏',exact:true}).click();
    await tab.context().route('https://www.feishu.cn/hc/**',route=>route.fulfill({body:'使用文本绘图小组件'}));
    const opened=tab.context().waitForEvent('page');
    await drawing.getByRole('button',{name:'查看帮助手册',exact:true}).click();
    const manual=await opened;await manual.waitForURL('https://www.feishu.cn/hc/**');await manual.close();
    await code.fill(src);
    await tab.evaluate(async()=>{const file=await editor.exportFile(editor.getContent());await mount(null,true,file);});
    assert.equal(await code.inputValue(),src);
    assert.equal(await code.getAttribute('readonly'),'');
    assert.equal((await model()).theme,'yellow');
    await frame.locator('main svg').waitFor();
    assert.equal(await drawing.getByRole('button',{name:'模板',exact:true}).count(),0);
    await choose('视图','仅展示图表');
    assert.equal((await model()).view,'split');
    const legacy={type:'文本绘图',title:'存量图表',value:'pie\n  "计划": 10\n  "完成": 30'};
    await tab.evaluate(async model=>{
      const block=document.createElement('div');block.dataset.wordWidget=JSON.stringify(model);
      await mount({html:block.outerHTML},false);
    },legacy);
    assert.equal(await code.inputValue(),legacy.value);await frame.locator('main svg').waitFor();
    console.log('PASS inline 818×280 diagram editor, line numbers, seven templates, live preview/errors, view/theme, undo, DOCX and read-only.');
  }finally{server.close();await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
