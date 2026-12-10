const assert=require('node:assert/strict');
const path=require('node:path');
const {chromium}=require('playwright');

(async()=>{
  const browser=await chromium.launch({channel:process.env.BROWSER_CHANNEL || 'chrome',headless:true});
  try{
    const page=await browser.newPage({viewport:{width:1550,height:860}});
    page.setDefaultTimeout(6000);
    const errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.route('https://comments.test/**',route=>{
      const name=new URL(route.request().url()).pathname;
      if(name==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset=utf-8><link rel=stylesheet href=/document-office.css><main style="height:96vh"></main>'});
      return route.fulfill({path:path.join(__dirname,'..',name)});
    });
    await page.goto('https://comments.test/');
    await page.evaluate(async()=>{
      const {createWordEditor}=await import('/document-word.js');
      window.mount=async(content,blob)=>{
        window.editor?.destroy();
        window.editor=await createWordEditor({root:document.querySelector('main'),content,blob,readOnly:false,author:'审阅人',onChange(){}});
      };
      await mount({html:'<p data-block-id="first"><strong>重复词</strong>说明<a href="https://comments.test/link"><em>重复词</em></a>末尾</p><p data-block-id="second"><u>第二段</u>后续</p>'});
    });
    const body=page.getByRole('textbox',{name:'文档正文'}),notes=page.getByLabel('文档批注');
    async function add(text){
      await page.getByRole('button',{name:'选区批注',exact:true}).click();
      const dialog=page.getByRole('dialog',{name:'添加批注'});
      await dialog.getByLabel('批注内容').fill(text);await dialog.getByRole('button',{name:'添加',exact:true}).click();
      await notes.getByText(text,{exact:true}).waitFor();
    }
    async function locate(message){
      const thread=notes.locator(':scope >div').filter({has:page.getByText(message,{exact:true})});
      await thread.getByRole('button',{name:'审阅人',exact:true}).click();
      return body.evaluate(el=>{
        const sel=getSelection(),range=sel.getRangeAt(0),prefix=document.createRange();
        prefix.selectNodeContents(el);prefix.setEnd(range.startContainer,range.startOffset);
        return [prefix.toString(),range.toString()];
      });
    }
    await body.evaluate(el=>{
      const target=el.querySelector('em').firstChild;
      el.focus();getSelection().setBaseAndExtent(target,0,target,target.length);
    });
    await add('核对第二处用词');
    assert.deepEqual(await locate('核对第二处用词'),['重复词说明','重复词']);
    await body.evaluate(el=>{
      const start=el.querySelector('em').firstChild,end=el.querySelector('u').firstChild;
      el.focus();getSelection().setBaseAndExtent(start,2,end,2);
    });
    await add('核对跨段衔接');
    assert.deepEqual(await locate('核对跨段衔接'),['重复词说明重复','词末尾第二']);
    await body.evaluate(el=>{el.focus();getSelection().collapse(el.querySelector('strong').firstChild,0);});
    await page.keyboard.insertText('补充：');
    assert.deepEqual(await locate('核对第二处用词'),['补充：重复词说明','重复词']);
    assert.deepEqual(await locate('核对跨段衔接'),['补充：重复词说明重复','词末尾第二']);
    const thread=notes.locator(':scope >div').filter({has:page.getByText('核对第二处用词',{exact:true})});
    await thread.getByRole('button',{name:'回复',exact:true}).click();
    const reply=page.getByRole('dialog',{name:'回复评论'});await reply.getByLabel('回复内容').fill('已查阅原文');
    await reply.getByRole('button',{name:'回复',exact:true}).click();await thread.getByText(/已查阅原文/).waitFor();
    await thread.getByRole('button',{name:'解决评论'}).click();
    await notes.getByRole('button',{name:/查看已解决评论/}).click();await thread.getByRole('button',{name:'重新打开'}).waitFor();
    await body.evaluate(el=>{const r=document.createRange();r.selectNodeContents(el);el.focus();getSelection().removeAllRanges();getSelection().addRange(r);});
    await add('整篇复核');
    await page.evaluate(async()=>{const file=await editor.exportFile(editor.getContent());await mount(null,file);});
    await notes.getByRole('button',{name:/查看已解决评论/}).click();
    await thread.getByRole('button',{name:'重新打开'}).waitFor();
    await thread.getByText(/已查阅原文/).waitFor();
    assert.deepEqual(await locate('核对第二处用词'),['补充：重复词说明','重复词']);
    assert.deepEqual(await locate('核对跨段衔接'),['补充：重复词说明重复','词末尾第二']);
    assert.deepEqual(await locate('整篇复核'),['','补充：重复词说明重复词末尾第二段后续']);
    await page.evaluate(async()=>{
      const state=editor.getContent(),reply=state.comments.find(note=>note.text==='已查阅原文');
      state.comments.push({id:'nested-reply',parentId:reply.id,text:'第三位审阅人\n已确认\t两项',author:'复核人'});
      const file=await editor.exportFile(state);await mount(null,file);
    });
    await notes.getByRole('button',{name:/查看已解决评论/}).click();
    await thread.getByText(/复核人.*第三位审阅人/).waitFor();
    assert.equal(await page.evaluate(()=>editor.getContent().comments.find(c=>c.author==='复核人').text),'第三位审阅人\n已确认\t两项');
    await thread.getByRole('button',{name:'删除批注'}).click();
    await page.getByRole('dialog',{name:'删除批注？'}).getByRole('button',{name:'删除批注'}).click();
    await thread.waitFor({state:'detached'});
    assert.deepEqual(await page.evaluate(()=>editor.getContent().comments.map(c=>c.text)),['核对跨段衔接','整篇复核']);
    assert.deepEqual(errors,[]);
    console.log('PASS selected duplicate inside hyperlink, cross-paragraph offsets, prefix edits, nested replies, resolved, thread deletion and DOCX reopen.');
  }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
