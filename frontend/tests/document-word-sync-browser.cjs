const assert=require('node:assert/strict');
const path=require('node:path');
const {chromium}=require('playwright');

(async()=>{
  const browser=await chromium.launch({channel:process.env.BROWSER_CHANNEL || 'chrome',headless:true});
  try{
    const context=await browser.newContext({viewport:{width:1280,height:850},permissions:['clipboard-read','clipboard-write']});
    const page=await context.newPage();page.setDefaultTimeout(9000);
    await page.route('https://sync.test/**',route=>{
      const name=new URL(route.request().url()).pathname;
      if(name==='/')return route.fulfill({contentType:'text/html; charset=utf-8',body:'<!doctype html><link rel="stylesheet" href="/document-office.css"><main></main>'});
      return route.fulfill({path:path.join(__dirname,'..',name)});
    });
    await page.goto('https://sync.test/');
    await page.evaluate(async()=>{
      const {createWordEditor}=await import('/document-word.js');
      window.source={kind:'document',can_edit:true,revision:'1',content:{html:'<div data-word-sync="legacy"><strong>来源文字</strong></div><p>无关内容</p>'}};
      window.reads=[];window.writes=0;
      const request=async path=>{
        reads.push(path);
        if(window.forbidden || !path.startsWith('/api/v1/projects/1/documents/11/editor'))throw Object.assign(new Error(),{status:403});
        if(path.endsWith('?since_revision='+source.revision))return {unchanged:true,revision:source.revision,can_edit:source.can_edit};
        return structuredClone(source);
      };
      window.mount=async(id,html,projectID=1)=>{
        window.editor?.destroy();
        window.editor=await createWordEditor({root:document.querySelector('main'),content:{html},readOnly:false,onChange:()=>{},
          teamContext:{projectID,documentID:id,request,readSyncSource:async id=>{
            if(id!==11 || window.forbidden)throw new Error('unauthorized download');
            return structuredClone(window.imported);
          },saveSyncSource:async(path,revision,content)=>{
            if(!source.can_edit)throw Object.assign(new Error(),{status:403});
            if(revision!==source.revision)throw Object.assign(new Error(),{status:409});
            window.writes++;source.content=content;source.revision=String(Number(revision)+1);
          }}});
      };
      await mount(11,source.content.html);
    });
    const body=page.getByRole('textbox',{name:'文档正文'}),copied=body.locator('[data-word-sync]').first();
    await copied.hover();await page.getByRole('button',{name:/段落操作/}).click();
    await page.getByRole('menuitem',{name:'复制',exact:true}).click();
    await page.waitForFunction(async()=>{const [item]=await navigator.clipboard.read();return item?.types.includes('text/html') && (await(await item.getType('text/html')).text()).includes('data-word-sync-reference');});
    const html=await page.evaluate(async()=>(await(await navigator.clipboard.read())[0].getType('text/html')).text());
    assert.match(html,/data-word-sync-reference="legacy"/);assert.doesNotMatch(html,/来源文字/);
    assert.match(await page.evaluate(()=>navigator.clipboard.readText()),/document=11.*syncBlock=legacy/);
    await page.evaluate(()=>mount(22,'<p><br></p>',2));
    await body.locator('p').click();await page.keyboard.press('Control+v');
    const ref=body.locator('[data-word-sync-reference]').first();
    await ref.getByText('来源文字',{exact:true}).waitFor();
    const saved=await page.evaluate(()=>editor.getContent().html);
    assert.match(saved,/data-word-sync-document="11"/);assert.doesNotMatch(saved,/来源文字/);
    const native=await page.evaluate(async()=>{
      const {importDocumentDocx}=await import('/document-docx-import.js');
      const blob=await editor.exportFile(editor.getContent());
      return (await importDocumentDocx(blob)).html;
    });
    assert.doesNotMatch(native,/来源文字/);assert.match(native,/data-word-sync-reference="legacy"/);
    await page.evaluate(html=>mount(22,html,2),saved);
    await ref.getByText('来源文字',{exact:true}).waitFor();
    await page.evaluate(()=>{source.content.html=source.content.html.replace('来源文字','更新后');source.revision='2';window.dispatchEvent(new Event('focus'));});
    await ref.getByText('更新后',{exact:true}).waitFor();
    await ref.getByRole('button',{name:'编辑同步块'}).click();
    let dialog=page.getByRole('dialog',{name:'编辑同步块'});
    await dialog.getByRole('textbox').fill('从目标修改');
    await page.evaluate(()=>{source.content.html=source.content.html.replace('无关内容','保留并发的其他段落');source.content.polls={removed:{options:[{id:'a'},{id:'b'}]}};source.revision='3';});
    await dialog.getByRole('button',{name:'保存到源文档'}).click();
    await ref.getByText('从目标修改',{exact:true}).waitFor();
    assert.match(await page.evaluate(()=>source.content.html),/保留并发的其他段落/);
    assert.equal(await page.evaluate(()=>source.content.polls),undefined);
    await ref.getByRole('button',{name:'编辑同步块'}).click();
    dialog=page.getByRole('dialog',{name:'编辑同步块'});await dialog.getByRole('textbox').fill('冲突草稿');
    await page.evaluate(()=>{source.content.html=source.content.html.replace('从目标修改','别人已改');source.revision='5';});
    await dialog.getByRole('button',{name:'保存到源文档'}).click();
    await dialog.getByText(/来源已被修改/).waitFor();assert.equal(await page.evaluate(()=>writes),1);
    await dialog.getByRole('button',{name:'取消'}).click();
    await page.evaluate(()=>{source.can_edit=false;window.dispatchEvent(new Event('focus'));});
    await ref.getByText('别人已改',{exact:true}).waitFor();assert.equal(await ref.getByRole('button',{name:'编辑同步块'}).count(),0);
    await page.evaluate(()=>{source.can_edit=true;window.dispatchEvent(new Event('focus'));});
    await ref.getByRole('button',{name:'编辑同步块'}).click();
    await page.evaluate(()=>{window.forbidden=true;window.dispatchEvent(new Event('focus'));});
    await ref.getByText('来源不可访问或已删除').waitFor();assert.equal(await body.getByText('别人已改',{exact:true}).count(),0);
    assert.equal(await page.getByRole('dialog',{name:'编辑同步块'}).count(),0);
    await page.evaluate(()=>{window.forbidden=false;source.content.html='<p>已删除</p>';source.revision='6';window.dispatchEvent(new Event('focus'));});
    await ref.getByText('来源中没有此同步块').waitFor();
    await page.evaluate(html=>mount(22,html.replace('https://sync.test','https://other.test'),2),saved);
    await ref.getByText('来源不可访问或已删除').waitFor();
    assert.ok(await page.evaluate(()=>reads.every(path=>path.startsWith('/api/v1/projects/1/documents/11/editor'))));
    await page.evaluate(()=>mount(11,'<div data-word-sync="legacy">本地内容</div><p><br></p>'));
    await body.locator('[data-word-sync]').click();await page.evaluate(()=>getSelection().selectAllChildren(document.querySelector('[data-word-sync]')));
    await page.keyboard.press('Control+c');assert.match(await page.evaluate(()=>navigator.clipboard.readText()),/document=11.*syncBlock=legacy/);
    await body.locator('p').click();await page.keyboard.press('Control+v');
    assert.equal(await body.locator('[data-word-sync]').count(),2);
    await page.evaluate(async()=>{
      const {importDocumentDocx}=await import('/document-docx-import.js');
      imported=await importDocumentDocx(await editor.exportFile(editor.getContent()));
      source.content=null;source.revision='7';source.can_edit=true;
    });
    await page.evaluate(html=>mount(22,html,2),native);
    await ref.getByText('本地内容',{exact:true}).waitFor();
    assert.match(await ref.getByRole('link',{name:'查看源文档'}).getAttribute('href'),/document=11.*syncBlock=legacy/);
    await page.evaluate(async savedHTML=>{
      editor.destroy();document.querySelector('main').replaceChildren();
      const {openDocumentOffice}=await import('/document-office.js');
      const {exportDocumentDocx}=await import('/document-docx-export.js');
      const original=await exportDocumentDocx({html:'<div data-word-sync="legacy">导入来源</div><p>保留原段落</p>'});
      window.remoteFile=null;
      await openDocumentOffice({attachment:{id:22,file_name:'目标.docx'},projectID:2,accountID:1,current:()=>true,author:'编辑者',
        readFile:async id=>{if(id!==11)throw new Error('wrong source');return original;},
        request:async(path,options)=>{
          if(path.endsWith('/subscription'))return {subscribed:false};
          if(path.includes('/projects/2/documents/22/editor'))return {kind:'document',revision:'dest',content:{html:savedHTML},can_edit:true};
          if(!path.includes('/projects/1/documents/11/editor'))throw new Error('unexpected endpoint');
          if(options.method==='PUT'){
            if(options.body.revision!=='uploaded-version')throw new Error('expected original revision');
            remoteFile=options.body;
            return {revision:'new-version'};
          }
          return {kind:'document',revision:remoteFile?'new-version':'uploaded-version',content:remoteFile?.content || null,can_edit:true};
        }});
    },native);
    const office=page.locator('#documentOfficeEditor'),view=office.locator('[data-word-sync-reference]');
    await view.getByText('导入来源',{exact:true}).waitFor();await view.getByRole('button',{name:'编辑同步块'}).click();
    const form=office.getByRole('dialog',{name:'编辑同步块'});
    await form.getByRole('textbox').fill('已写入原始文件');await form.getByRole('button',{name:'保存到源文档'}).click();
    await view.getByText('已写入原始文件',{exact:true}).waitFor();
    const reimported=await page.evaluate(async()=>{
      const {importDocumentDocx}=await import('/document-docx-import.js');
      const bytes=Uint8Array.from(atob(remoteFile.file_base64),c=>c.charCodeAt(0));
      return (await importDocumentDocx(new Blob([bytes]))).html;
    });
    assert.match(reimported,/data-word-sync="legacy"/);assert.match(reimported,/已写入原始文件/);assert.match(reimported,/保留原段落/);
    console.log('PASS native clipboard, cross-project references, live source revisions, permission changes, conflicts, reopen and legacy local copies.');
  }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
