const assert=require('node:assert/strict');
const path=require('node:path');
const {chromium}=require('playwright');

(async()=>{
  const browser=await chromium.launch({channel:process.env.BROWSER_CHANNEL || 'chrome',headless:true});
  try{
    const page=await browser.newPage({viewport:{width:1280,height:720}}),errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    await page.route('https://select.test/**',route=>{
      const {pathname}=new URL(route.request().url());
      if(pathname==='/')return route.fulfill({contentType:'text/html',body:'<meta charset=utf-8><link rel="stylesheet" href="/document-office.css"><main style="height:95vh"></main>'});
      return route.fulfill({path:path.join(__dirname,'..',pathname)});
    });
    await page.goto('https://select.test/');
    await page.evaluate(async()=>{
      const {createWordEditor}=await import('/document-word.js');
      window.editor=await createWordEditor({root:document.querySelector('main'),author:'编辑者',readOnly:false,onChange:()=>{},content:{html:'<p>选择完整的文字段落</p><p>另一行</p>'}});
    });
    const article=page.locator('.word-page'),first=article.locator(':scope > *').first(),toolbar=page.getByRole('toolbar',{name:'选中文字格式'}),format=name=>toolbar.getByRole('button',{name:'选区'+name,exact:true});
    const points=await first.evaluate(el=>{
      const range=document.createRange();range.selectNodeContents(el);const box=range.getBoundingClientRect();
      return [box.left+1,box.right-1,box.top+box.height/2];
    });
    await page.mouse.move(points[0],points[2]);await page.mouse.down();await page.mouse.move(points[1],points[2],{steps:9});await page.mouse.up();
    await toolbar.waitFor();
    assert.equal(await toolbar.evaluate(el=>el.offsetHeight),42);
    assert.deepEqual(await toolbar.locator('button[data-format]').evaluateAll(buttons=>buttons.map(b=>b.dataset.format)),
      ['文字样式','段落对齐','粗体','删除线','斜体','下划线','链接','行内代码','文字颜色快捷应用','文字颜色','更多','分享','批注']);
    assert.deepEqual(await format('粗体').evaluate(el=>[el.offsetWidth,el.offsetHeight,el.querySelector('svg').getBoundingClientRect().width]),[28,28,16]);
    async function select(el,start,end){
      await el.evaluate((node,offsets)=>{
        const walker=document.createTreeWalker(node,NodeFilter.SHOW_TEXT),texts=[];
        for(let text=walker.nextNode();text;text=walker.nextNode())texts.push(text);
        function at(offset){for(const text of texts){if(offset<=text.length)return [text,offset];offset-=text.length;}return [texts.at(-1),texts.at(-1).length];}
        node.closest('.word-page').focus();getSelection().setBaseAndExtent(...at(offsets[0]),...at(offsets[1]));
      },[start,end]);await toolbar.waitFor();
    }
    await format('粗体').click();assert.ok(await first.locator('b,strong').count());
    await select(first,0,6);await format('文字样式').click();await toolbar.getByRole('menuitem',{name:'二级标题',exact:true}).click();
    assert.equal(await first.evaluate(el=>el.tagName),'H2');
    await select(first,0,6);await format('段落对齐').click();
    const center=toolbar.getByRole('menuitem',{name:'居中对齐',exact:true});
    assert.deepEqual(await center.evaluate(el=>{
      const css=getComputedStyle(el);
      return [el.offsetHeight,css.fontSize,css.paddingLeft,css.paddingRight,css.columnGap];
    }),[32,'14px','10px','10px','10px']);
    await center.click();
    assert.equal(await first.evaluate(el=>el.style.textAlign),'center');
    await select(first,0,6);await format('行内代码').click();assert.equal(await first.locator('code').innerText(),'选择完整的文');
    await select(first,2,4);await format('行内代码').click();assert.deepEqual(await first.locator('code').allTextContents(),['选择','的文']);
    assert.equal(await first.innerText(),'选择完整的文字段落');
    await article.press('Control+z');assert.equal(await first.locator('code').innerText(),'选择完整的文');
    await page.setViewportSize({width:390,height:740});
    await select(first,0,2);await format('文字颜色').click();
    const red=toolbar.getByRole('menuitem',{name:'字体颜色 · 红',exact:true});
    assert.deepEqual(await red.evaluate(el=>[el.offsetWidth,el.offsetHeight,getComputedStyle(el).fontSize]),[24,24,'14px']);
    for(const panel of [toolbar,toolbar.getByRole('menu')]){
      const rect=await panel.boundingBox();
      assert.ok(rect.x>=0 && rect.x+rect.width<=390 && rect.y>=0 && rect.y+rect.height<=740,JSON.stringify(rect));
    }
    await red.click();
    assert.match(await page.evaluate(()=>editor.getContent().html),/rgb\(216, 57, 49\)/);
    await select(first,0,2);await format('更多').click();await toolbar.getByRole('menuitem',{name:'上标',exact:true}).click();
    assert.equal(await first.locator('sup').innerText(),'选择');
    await select(first,0,2);await format('批注').click();await page.locator('.word-comment-card.is-composer[aria-label="添加评论"]').waitFor();
    assert.deepEqual(errors,[]);console.log('PASS text selection placement, native formatting, color, inline code toggle, undo, extensions and comments.');
  }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
