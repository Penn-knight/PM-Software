const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const {chromium} = require('playwright');

(async () => {
  const browser = await chromium.launch({channel:'msedge',headless:true});
  try {
    const page = await browser.newPage({viewport:{width:1440,height:900}});
    const errors = [];
    page.on('pageerror',error=>errors.push(error.message));
    await page.context().grantPermissions(['clipboard-read','clipboard-write'],{origin:'https://word.test'});
    await page.route('https://word.test/**', async route=>{
      const url=new URL(route.request().url());
      if(url.pathname==='/') return route.fulfill({contentType:'text/html',body:'<link rel="stylesheet" href="/document-office.css"><style>body{margin:0}#host{height:100vh}</style><main id="host"></main>'});
      const file=path.join(__dirname,'..',url.pathname);
      await route.fulfill({contentType:file.endsWith('.css')?'text/css':'text/javascript',body:await fs.readFile(file)});
    });
    await page.goto('https://word.test/');
    await page.evaluate(async()=>{
      const {createWordEditor}=await import('/document-word.js');
      window.mount=async(readOnly,content)=>{
        window.editor?.destroy();
        window.editor=await createWordEditor({root:document.querySelector('#host'),readOnly,author:'成员',
          onChange:()=>{},content:content || {html:'<h2 data-block-id="heading">提案</h2><p data-block-id="a">First word</p><p data-block-id="b">Next stage</p>'}});
      };
      await window.mount(false);
    });
    const field=page.locator('[data-word-editor]');
    const button=name=>page.getByRole('button',{name,exact:true});
    const data=()=>page.evaluate(()=>window.editor.getContent());
    const selectBlock=id=>field.locator('[data-block-id="'+id+'"]').evaluate(el=>{
      el.closest('[contenteditable]').focus();
      const range=document.createRange();range.selectNodeContents(el);
      const selection=getSelection();selection.removeAllRanges();selection.addRange(range);
    });
    await selectBlock('a');await button('删除线').click();
    assert.match((await data()).html,/strike|line-through/i);
    await selectBlock('a');await page.getByLabel('字号',{exact:true}).selectOption('18');
    assert.match((await data()).html,/font-size:\s*18pt/);
    await selectBlock('a');await button('文字颜色').click();await button('红色').click();
    await selectBlock('a');await button('文字底纹').click();await button('黄色').click();
    let content=await data();
    assert.match(content.html,/color:\s*rgb\(216, 57, 49\)/);
    assert.match(content.html,/background-color:\s*rgb\(255, 241, 168\)/);
    await selectBlock('a');await page.getByRole('combobox',{name:'段落对齐',exact:true}).selectOption('center');
    assert.match((await data()).html,/text-align:\s*center/);
    await selectBlock('a');await page.getByLabel('段落样式').selectOption('h5');
    const outline=page.getByRole('navigation',{name:'文档大纲'});
    const heading=outline.getByRole('button',{name:'First word'});await heading.click();
    assert.equal(await heading.getAttribute('aria-current'),'location');
    assert.ok(await page.evaluate(()=>document.querySelector('h5[data-block-id="a"]').contains(getSelection().anchorNode)));

    await page.evaluate(()=>{
      const current=window.editor.getContent();
      window.editor.setContent({...current,html:current.html.replace('Next stage','Remote text')});
    });
    await field.focus();await page.keyboard.press('Control+z');
    assert.equal(await field.locator('h5').count(),0);
    assert.equal(await field.locator('[data-block-id="b"]').innerText(),'Remote text');
    await page.keyboard.press('Control+Shift+z');assert.equal(await field.locator('h5').count(),1);
    await page.evaluate(()=>{const results=window.editor.findMatches('word');window.editor.replaceMatches(results,'word','project');});
    assert.ok((await data()).html.includes('project'));
    await button('撤销').click();assert.ok((await data()).html.includes('word'));
    const restored=await data();
    await page.evaluate(async content=>window.mount(true,content),restored);
    assert.equal(await field.getAttribute('contenteditable'),'false');
    assert.equal(await button('删除线').count(),0);
    await outline.getByRole('button',{name:'提案'}).click();
    await page.setViewportSize({width:390,height:730});
    await page.evaluate(async content=>window.mount(false,content),restored);
    const geometry=await page.locator('.word-tools').evaluate(tools=>({
      toolbar:tools.getBoundingClientRect().height, total:tools.scrollWidth, visible:tools.clientWidth,
      pageWidth:document.documentElement.scrollWidth, available:window.innerWidth
    }));
    assert.ok(geometry.toolbar<=52 && geometry.total>geometry.visible,JSON.stringify(geometry));
    assert.ok(geometry.pageWidth<=geometry.available,JSON.stringify(geometry));
    await button('大纲').click();await outline.getByRole('button',{name:'First word'}).click();
    assert.equal(await outline.isVisible(),false);
    await field.locator('[data-block-id="b"]').click();await page.keyboard.press('End');
    await page.getByLabel('字号',{exact:true}).selectOption('24');await page.keyboard.type('Next');
    const typed=await data();
    assert.match(typed.html,/font-size:\s*24pt[^>]*>Next/);
    assert.ok(await field.locator('[data-block-id="b"]').innerText().then(text=>text.includes('Next')),typed.html);
    await page.evaluate(()=>{
      const local=window.editor.getContent();
      const template=document.createElement('template');template.innerHTML=local.html;
      template.content.querySelector('[data-block-id="b"]').textContent='Peer replacement';
      window.editor.setContent({...local,html:template.innerHTML});
    });
    assert.equal(await button('撤销').isDisabled(),true,typed.html);

    await page.setViewportSize({width:1440,height:900});
    await page.evaluate(()=>window.mount(false));
    const main=page.getByRole('menu',{name:'段落操作',exact:true});
    async function openBlock(id){
      await selectBlock(id);await page.keyboard.press('Shift+F10');await main.waitFor();
    }
    async function action(section,name){
      await main.getByRole('menuitem',{name:section,exact:true}).click();
      await page.getByRole('menu',{name:section,exact:true}).getByLabel(name,{exact:true}).click();
    }
    const beforeMenu=await data();
    const blockA=field.locator('[data-block-id="a"]');
    await blockA.hover();
    const handle=button('段落操作');
    await handle.click();
    await main.waitFor();
    const handleBounds=await handle.boundingBox();
    const menuBounds=await main.boundingBox();
    assert.equal(handleBounds.width,42);
    assert.equal(handleBounds.height,26);
    assert.equal(menuBounds.width,232);
    assert.ok(menuBounds.y>=handleBounds.y+handleBounds.height-1,JSON.stringify({handleBounds,menuBounds}));
    await page.locator('.word-block-highlight').waitFor();
    assert.deepEqual(await data(),beforeMenu,'Block highlighting must not be saved as document content');
    await page.keyboard.press('Escape');
    await main.waitFor({state:'hidden'});
    await page.locator('.word-block-highlight').waitFor({state:'hidden'});
    assert.deepEqual(await data(),beforeMenu,'Closing the menu must leave the document intact');
    await blockA.hover();
    const grip=await handle.boundingBox();
    const nextBlock=await field.locator('[data-block-id="b"]').boundingBox();
    await page.mouse.move(grip.x+grip.width-7,grip.y+grip.height/2);await page.mouse.down();
    await page.mouse.move(nextBlock.x+10,nextBlock.y+nextBlock.height-2,{steps:8});await page.mouse.up();
    assert.deepEqual(await field.locator(':scope > *').evaluateAll(nodes=>nodes.map(node=>node.dataset.blockId)),['heading','b','a']);
    await button('撤销').click();
    assert.equal((await data()).html,beforeMenu.html);
    await openBlock('a');
    const quick=main.getByRole('group',{name:'快速转换段落'});
    const quickTypes=await quick.locator('button').evaluateAll(buttons=>buttons.map(btn=>btn.getAttribute('aria-label').replace(/^转换为/,'').replace(/\s/g,'')));
    assert.deepEqual(quickTypes,['正文','标题1','标题2','标题3','有序列表','无序列表','任务','代码块','引用','高亮块','同步块']);
    const menuRows=await main.getByRole('menuitem').evaluateAll(buttons=>buttons.filter(button=>!button.closest('[role=group]')).map(button=>button.getAttribute('aria-label') || button.textContent.trim()));
    assert.deepEqual(menuRows,['问问豆包','缩进和对齐','颜色','评论','剪切','复制','翻译','删除','分享','保存为模板','复制链接','在下方添加']);
    const conversions=[
      ['任务','p:has(input[type=checkbox])'],['高亮块','[data-word-callout]'],['同步块','[data-word-sync]']
    ];
    for(const [label,selector] of conversions){
      await quick.getByLabel('转换为'+label,{exact:true}).click();
      const converted=field.locator(selector+'[data-block-id="a"]');
      assert.ok((await converted.innerText()).includes('First word'));
      await button('撤销').click();
      assert.equal((await data()).html,beforeMenu.html);
      await openBlock('a');
    }
    await quick.getByLabel(/标题\s*1$/).click();
    assert.equal(await field.locator('h1[data-block-id="a"]').count(),1);
    await openBlock('a');await quick.getByLabel(/代码块$/).click();
    assert.equal(await field.locator('pre[data-block-id="a"]').innerText(),'First word');
    await openBlock('a');
    await main.getByRole('menuitem',{name:'缩进和对齐',exact:true}).hover();
    const align=page.getByRole('menu',{name:'缩进和对齐',exact:true});
    await align.waitFor();
    assert.deepEqual(await align.locator('button:visible').evaluateAll(buttons=>buttons.map(button=>button.getAttribute('aria-label') || button.textContent.trim())),['左对齐','居中对齐','右对齐','增加缩进','减少缩进']);
    await align.getByText('增加缩进',{exact:true}).click();
    await openBlock('a');await action('缩进和对齐','右对齐');
    await openBlock('a');await action('颜色','字体颜色 · 蓝');
    await openBlock('a');await action('颜色','背景颜色 · 黄');
    const formatted=await field.locator('[data-block-id="a"]').getAttribute('style');
    for(const expected of ['margin-left: 24pt','text-align: right','color: rgb(36, 91, 219)','background-color: rgb(255, 255, 204)'])assert.ok(formatted.includes(expected),formatted);
    await openBlock('a');await action('颜色','恢复默认');
    assert.ok(!(await field.locator('[data-block-id="a"]').getAttribute('style')).includes('color'));
    await openBlock('a');
    await main.getByRole('menuitem',{name:'在下方添加',exact:true}).click();
    const insertMenu=page.getByRole('menu',{name:'插入内容',exact:true});
    await insertMenu.locator('button[data-group="常用"][aria-label="表格"]').hover();
    await page.getByRole('menu',{name:'插入选项',exact:true}).getByRole('menuitem',{name:'2 行 × 2 列',exact:true}).click();
    assert.equal(await field.locator('[data-block-id="a"]+table td').count(),4);
    await button('撤销').click();assert.equal(await field.locator('table').count(),0);
    await openBlock('a');await main.getByRole('menuitem',{name:'评论',exact:true}).click();
    await page.getByRole('dialog',{name:'添加批注'}).getByRole('textbox').fill('审阅此段');
    await page.getByRole('button',{name:'添加',exact:true}).click();
    await page.getByText('审阅此段',{exact:true}).waitFor();
    assert.equal((await data()).comments[0].blockId,'a');
    await openBlock('b');await main.getByRole('menuitem',{name:'剪切',exact:true}).click();
    await field.locator('[data-block-id="b"]').waitFor({state:'detached'});
    assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),'Next stage');
    await button('撤销').click();assert.equal(await field.locator('[data-block-id="b"]').innerText(),'Next stage');
    await openBlock('a');await main.getByRole('menuitem',{name:'删除',exact:true}).click();
    assert.equal(await field.locator('[data-block-id="a"]').count(),0);
    await button('撤销').click();
    await page.setViewportSize({width:390,height:730});
    await openBlock('a');await main.getByRole('menuitem',{name:'缩进和对齐',exact:true}).click();
    const submenu=page.getByRole('menu',{name:'缩进和对齐',exact:true});
    const rect=await submenu.boundingBox();
    assert.ok(rect.x>=0 && rect.x+rect.width<=390 && rect.y>=0 && rect.y+rect.height<=730);
    await submenu.getByText('返回',{exact:true}).click();
    await quick.getByLabel(/标题\s*3$/).click();
    assert.equal(await field.locator('h3[data-block-id="a"]').count(),1);
    await page.evaluate(async()=>window.mount(true,window.editor.getContent()));
    await openBlock('a');
    assert.equal(await main.getByRole('menuitem',{name:'删除',exact:true}).count(),0);
    assert.equal(await main.getByRole('menuitem',{name:'剪切',exact:true}).count(),0);
    await main.getByRole('menuitem',{name:'复制',exact:true}).click();
    await page.waitForFunction(async()=>await navigator.clipboard.readText()==='First word');
    assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),'First word');
    assert.deepEqual(errors,[]);
    console.log('PASS: Word formatting, outline, collaborative undo/redo, block menu, clipboard, comments, readonly and mobile');
  } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
