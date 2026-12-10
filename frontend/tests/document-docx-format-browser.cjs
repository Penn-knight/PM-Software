const assert = require('node:assert/strict');
const path = require('node:path');
const {chromium} = require('playwright');
const JSZip = require('jszip');

(async () => {
  const browser = await chromium.launch({channel:process.env.BROWSER_CHANNEL || 'msedge',headless:true});
  try {
    const page = await browser.newPage();
    const origin = 'http://word.test';
    await page.route('**/*',route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (url.pathname === '/') return route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><main></main>'});
      return route.fulfill({path:path.join(__dirname,'..',url.pathname)});
    });
    await page.goto(origin);
    const discussion=await page.evaluate(async()=>{
      const {exportDocumentDocx}=await import('/document-docx-export.js');
      const {importDocumentDocx}=await import('/document-docx-import.js');
      const {commentRange}=await import('/document-word-comments.js');
      const html='<p data-block-id="one">开头<strong>重复</strong>重复</p><p data-block-id="two">结尾</p>';
      const notes=[{id:'first',blockId:'one',endBlockId:'one',start:4,end:6,quote:'重复',author:'甲',text:'选中了第二处',resolved:true},
        {id:'reply',parentId:'first',blockId:'one',author:'乙',text:'收到'},
        {id:'second',blockId:'one',endBlockId:'two',start:5,end:1,quote:'复结',author:'丙',text:'跨段'}];
      const file=await exportDocumentDocx({html,comments:notes});
      const data=await importDocumentDocx(file);
      const article=document.createElement('article');article.innerHTML=data.html;
      return data.comments.map(note=>({note,selection:commentRange(article,note)?.toString()}));
    });
    assert.equal(discussion.length,3);
    const [comment,reply,multiline]=discussion;
    assert.equal(comment.selection,'重复');assert.equal(comment.note.start,4);assert.equal(comment.note.resolved,true);
    assert.equal(reply.note.parentId,comment.note.id);assert.equal(reply.note.text,'收到');
    assert.equal(multiline.selection,'复结');assert.equal(multiline.note.author,'丙');
    const bytes = await page.evaluate(async () => {
      const {exportDocumentDocx} = await import('/document-docx-export.js');
      const html = '<h3 style="text-align:center">周报</h3><p style="text-align:justify;color:#334466;margin-left:48pt">' +
        '相同<span style="color:#c34f21;background-color:#fff4cc;font-size:17.5pt"><s><u>相同</u></s></span>相同</p>' +
        '<blockquote style="text-align:right"><p>嵌套引用</p></blockquote><ol style="margin-left:24pt"><li>列表</li></ol>' +
        '<pre style="margin-left:72pt;background-color:#e6effa"><code>function f() {\n\treturn "&lt;xml&gt;";\n}</code></pre>' +
        '<table><tr><td><p style="text-align:center"><span style="font-size:20px">表格</span></p></td></tr></table>';
      const blob = await exportDocumentDocx({html});
      return Array.from(new Uint8Array(await blob.arrayBuffer()));
    });
    const zip = await JSZip.loadAsync(bytes);
    const xml = await zip.file('word/document.xml').async('string');
    for (const value of ['C34F21','FFF4CC','w:val="35"','w:val="30"','w:val="both"','w:val="Heading3"','w:val="Quote"','<w:strike','<w:u ',
      'w:left="960"','w:left="480"','w:left="1440"','w:val="CodeBlock"','<w:tab/','E6EFFA']) {
      assert.ok(xml.includes(value),value);
    }
    // Word often emits a named highlight rather than custom run shading.
    zip.file('word/document.xml',xml.replace(/<w:shd\b[^>]*\/>/,'<w:highlight w:val="yellow"/>'));
    const withHighlight = await zip.generateAsync({type:'nodebuffer'});
    async function read(data) {
      return page.evaluate(async array => {
        const {importDocumentDocx} = await import('/document-docx-import.js');
        const result = await importDocumentDocx(new Blob([new Uint8Array(array)]));
        const root = document.querySelector('main');
        root.innerHTML = result.html;
        const marked = Array.from(root.querySelectorAll('span')).find(s=>s.style.backgroundColor);
        return {
          heading:root.querySelector('h3')?.style.textAlign, headingText:root.querySelector('h3')?.textContent,
          align:root.querySelector('p')?.style.textAlign, text:root.querySelector('p')?.textContent,
          mark:marked && [marked.textContent,marked.style.fontSize,marked.style.color,marked.style.backgroundColor],indent:root.querySelector('p')?.style.marginLeft,
          underline:!!marked?.closest('u'), strike:!!marked?.closest('s') || marked?.style.textDecorationLine === 'line-through',
          quote:root.querySelector('blockquote')?.style.textAlign, quoteText:root.querySelector('blockquote')?.textContent,
          list:root.querySelector('ol li')?.textContent,listIndent:root.querySelector('ol')?.style.marginLeft, table:root.querySelector('td p')?.style.textAlign,
          code:root.querySelector('pre')?.textContent, codeIndent:root.querySelector('pre')?.style.marginLeft,
          codeBg:root.querySelector('pre')?.style.backgroundColor,
          cellSize:root.querySelector('td span')?.style.fontSize
        };
      },Array.from(data));
    }
    const expected = {
      heading:'center',headingText:'周报',align:'justify',text:'相同相同相同',
      mark:['相同','17.5pt','rgb(195, 79, 33)','rgb(255, 244, 204)'],underline:true,strike:true,
      quote:'right',quoteText:'嵌套引用',list:'列表',listIndent:'24pt',table:'center',cellSize:'15pt',indent:'48pt',
      code:'function f() {\n\treturn "<xml>";\n}',codeIndent:'72pt',codeBg:'rgb(230, 239, 250)'
    };
    assert.deepEqual(await read(bytes),expected);
    expected.mark[3]='rgb(255, 255, 0)';
    assert.deepEqual(await read(withHighlight),expected);
    const embeddedBytes=await page.evaluate(async()=>{
      const {exportDocumentDocx}=await import('/document-docx-export.js');
      const {createSheetBlock}=await import('/document-word-sheet-block.js');
      const source=await createSheetBlock();
      const model=JSON.parse(source.dataset.wordSheet);
      model.sheets[model.order[0]].cells.A1={t:'n',v:4};
      model.sheets[model.order[0]].cells.B1={t:'n',v:8,f:'A1*2'};
      model.order.push('second');model.sheets.second={name:'补充',cells:{P36:{t:'s',v:'预览范围之外'}}};
      source.dataset.wordSheet=JSON.stringify(model);
      const file=await exportDocumentDocx({html:'<table><tr><td>原有表格</td></tr></table>'+source.outerHTML});
      return Array.from(new Uint8Array(await file.arrayBuffer()));
    });
    const embedded=await JSZip.loadAsync(embeddedBytes);
    const xlsx=await JSZip.loadAsync(await embedded.file('word/embeddings/pm-sheet-1.xlsx').async('uint8array'));
    assert.match(await xlsx.file('xl/worksheets/sheet1.xml').async('string'),/<f>A1\*2<\/f>/);
    const readEmbedded=buffer=>page.evaluate(async array=>{
      const {importDocumentDocx}=await import('/document-docx-import.js');
      const content=await importDocumentDocx(new Blob([Uint8Array.from(array)]));
      const template=document.createElement('template');template.innerHTML=content.html;
      return [...template.content.querySelectorAll('table')].map(t=>{
        if(!t.hasAttribute('data-word-sheet'))return null;
        const book=JSON.parse(t.dataset.wordSheet);
        return [book.sheets[book.order[0]].cells.B1.f,book.sheets[book.order[1]].cells.P36.v];
      });
    },Array.from(buffer));
    assert.deepEqual(await readEmbedded(embeddedBytes),[null,['A1*2','预览范围之外']]);
    const relationsPath='word/_rels/document.xml.rels';
    embedded.file(relationsPath,(await embedded.file(relationsPath).async('string')).replace('Id="rIdPMEmbeddedSheet1"','Id="rIdPMEmbeddedSheet1" TargetMode="External"'));
    assert.deepEqual(await readEmbedded(await embedded.generateAsync({type:'uint8array'})),[null,null]);
    const widgetBytes=await page.evaluate(async()=>{
      const {exportDocumentDocx}=await import('/document-docx-export.js');
      const root=document.createElement('div');
      root.innerHTML='<h1>计划</h1><h2>交付</h2>';
      for(const [type,title,value] of [
        ['HTML 块','','<main><article><h2>组件内标题</h2><p>内嵌说明</p></article></main>'],
        ['目录导航','',''],['网页卡片','','https://example.org/spec?a=1&b=2'],
        ['内嵌网页','CodePen','https://codepen.io/sample/pen/abc'],
        ['倒计时','上线窗口','2020-04-05T04:00:00Z'],['倒计时','',''],['时间轴','','开发\n\n验收'],
        ['文本绘图','','flowchart LR\n  A --> B']
      ]) {
        const block=document.createElement('div');block.dataset.wordWidget=JSON.stringify({type,title,value});
        block.dataset.blockId='widget-'+type;
        const edit=document.createElement('button');edit.textContent='编辑小组件';block.append(edit);root.append(block);
      }
      const file=await exportDocumentDocx({html:root.innerHTML,comments:[{blockId:'widget-时间轴',text:'节点已核对',author:'测试'}]});
      return Array.from(new Uint8Array(await file.arrayBuffer()));
    });
    const widgetZip=await JSZip.loadAsync(widgetBytes);
    const widgetXML=await widgetZip.file('word/document.xml').async('string'),relations=await widgetZip.file(relationsPath).async('string');
    assert.match(relations,/Target="https:\/\/example\.org\/spec\?a=1&amp;b=2"/);
    assert.match(relations,/Target="https:\/\/codepen\.io\/sample\/pen\/abc"/);
    assert.equal((widgetXML.match(/w:anchor="PMDocumentHeading\d+"/g) || []).length,2);
    for(const id of ['PMDocumentHeading1','PMDocumentHeading2']) {
      assert.ok(widgetXML.includes('w:name="'+id+'"'));assert.ok(widgetXML.includes('w:anchor="'+id+'"'));
    }
    for(const text of ['内嵌说明','CodePen','上线窗口','2020','导出时已到期','尚未设置目标时间','开发','验收','flowchart LR','PMTimeline','commentRangeStart']) assert.ok(widgetXML.includes(text),text);
    assert.doesNotMatch(widgetXML,/编辑小组件|加载网页|data-word-widget|<iframe|Invalid Date/);
    console.log('PASS DOCX formatted content, embedded workbook, native widget links, outline bookmarks, countdown and timeline.');
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});

