const assert = require('node:assert/strict');
const path = require('node:path');
const {chromium} = require('playwright');

(async () => {
  const browser = await chromium.launch({channel:process.env.BROWSER_CHANNEL || 'chrome'});
  try {
    const page = await browser.newPage({viewport:{width:1400,height:900}});
    const errors = [];
    page.on('pageerror',error => errors.push(error.message));
    await page.route('https://timeline.test/**',route => {
      const {pathname} = new URL(route.request().url());
      if (pathname === '/') return route.fulfill({contentType:'text/html',body:
        '<meta charset=utf-8><link rel=stylesheet href=/document-office.css><link rel=stylesheet href=/document-word-widgets.css><main style="height:95vh"></main>'});
      return route.fulfill({path:path.join(__dirname,'..',pathname)});
    });
    await page.goto('https://timeline.test/');
    await page.evaluate(async () => {
      const {createWordEditor} = await import('/document-word.js');
      window.mount = async (content,readOnly=false) => {
        window.editor?.destroy();
        window.editor = await createWordEditor({root:document.querySelector('main'),content,readOnly,author:'测试',onChange(){}});
      };
      await mount({html:'<p><br></p>'});
    });
    const body = page.getByRole('textbox',{name:'文档正文'});
    const track = page.getByRole('list',{name:'时间轴'});
    const titles = track.getByRole('textbox',{name:'输入标题'}), details = track.getByRole('textbox',{name:'输入详情'}), times = track.getByRole('textbox',{name:'输入时间'});
    await body.locator('p').click();await page.keyboard.type('/');await page.keyboard.insertText('时间轴');await page.keyboard.press('Enter');
    await track.waitFor();
    assert.equal(await page.getByRole('dialog').count(),0);assert.equal(await titles.count(),2);assert.equal(await details.count(),2);assert.equal(await times.count(),2);
    const measure = await track.evaluate(el => {
      const outer=el.parentElement.getBoundingClientRect(),items=[...el.children];
      const cards=items.map(item=>item.firstElementChild.getBoundingClientRect());
      return {height:outer.height,width:cards[0].width,cardHeight:cards[0].height,second:cards[1].x-cards[0].x,alternate:cards[1].y>cards[0].bottom};
    });
    assert.deepEqual(measure,{height:270,width:160,cardHeight:72,second:240,alternate:true});
    await titles.first().fill('立项');await details.first().fill('分析\n评审');await times.first().fill('11月26日');
    await titles.last().fill('交付');await details.last().fill('回归');await times.last().fill('12月1日');
    await titles.first().focus();await track.getByRole('button',{name:'添加节点'}).first().click();
    assert.equal(await titles.count(),3);assert.equal(await titles.nth(1).inputValue(),'');
    await titles.nth(1).fill('设计');await track.getByRole('button',{name:'删除节点'}).nth(1).click();assert.equal(await titles.count(),2);
    await page.keyboard.press('Control+z');await page.waitForFunction(()=>document.querySelectorAll('[data-timeline-field=title]').length===3);
    assert.equal(await titles.nth(1).inputValue(),'设计');
    await titles.nth(1).focus();await page.keyboard.press('Control+Shift+z');await page.waitForFunction(()=>document.querySelectorAll('[data-timeline-field=title]').length===2);
    const saved = await page.evaluate(()=>editor.getContent());
    assert.doesNotMatch(saved.html,/textarea|删除节点/);
    await page.evaluate(content=>mount(content),saved);
    assert.equal(await details.first().inputValue(),'分析\n评审');assert.equal(await times.last().inputValue(),'12月1日');
    await page.evaluate(()=>editor.setMode('suggest'));await page.waitForFunction(()=>document.querySelector('[data-timeline-field=title]').readOnly);
    assert.equal(await track.getByRole('button').count(),0);
    await page.evaluate(()=>editor.setMode('edit'));await page.waitForFunction(()=>!document.querySelector('[data-timeline-field=title]').readOnly);
    const imported = await page.evaluate(async () => {
      const {importDocumentDocx} = await import('/document-docx-import.js');
      const {loadLibrary} = await import('/attachment-document-preview.js?v=20261125-native');
      const bytes = await (await editor.exportFile(editor.getContent())).arrayBuffer();
      const {CFB} = await loadLibrary('XLSX','/vendor/xlsx.full.min.js');
      const zip = CFB.read(new Uint8Array(bytes),{type:'array'}),part=CFB.find(zip,'/word/document.xml');
      const xml = new TextDecoder().decode(part.content);
      if(!xml.includes('PMTimeline') || !xml.includes('11月26日')) throw Error('缺少可读时间轴单元格');
      part.content=new TextEncoder().encode(xml.replace('11月26日','11月27日'));part.size=part.content.length;
      return importDocumentDocx(new Blob([Uint8Array.from(CFB.write(zip,{fileType:'zip',type:'array'}))]));
    });
    await page.evaluate(content=>mount(content,true),imported);await track.waitFor();
    assert.equal(await times.first().inputValue(),'11月27日');assert.equal(await details.first().inputValue(),'分析\n评审');
    assert.equal(await titles.last().inputValue(),'交付');assert.equal(await titles.first().getAttribute('readonly'),'');
    assert.equal(await track.getByRole('button').count(),0);
    await page.evaluate(async () => {
      const block=document.createElement('div');block.dataset.wordWidget=JSON.stringify({type:'时间轴',title:'',value:'需求\n\n设计'});
      await mount({html:block.outerHTML});
    });
    assert.equal(await titles.first().inputValue(),'需求');assert.equal(await titles.last().inputValue(),'设计');
    const plain = await page.evaluate(async () => {
      const {importDocumentDocx}=await import('/document-docx-import.js');
      return importDocumentDocx(await editor.exportFile({html:'<p>时间轴</p><ol><li>立项</li><li>交付</li></ol>'}));
    });
    assert.match(plain.html,/<ol>/);assert.match(plain.html,/交付/);assert.doesNotMatch(plain.html,/data-word-widget/);
    assert.deepEqual(errors,[]);console.log('PASS direct timeline insertion, measured alternating cards, inline edits, node operations, undo/redo, permissions, legacy data and edited Word tables.');
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
