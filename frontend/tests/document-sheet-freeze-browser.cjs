const {filterRows}=require('./sheet-menu-actions.cjs');
const assert = require('node:assert/strict');
const path = require('node:path');
const JSZip = require('jszip');
const {chromium} = require('playwright');
const gridBox = require('./sheet-grid-box.cjs');

(async () => {
  const browser = await chromium.launch({channel:'msedge',headless:true});
  try {
    const page = await browser.newPage({viewport:{width:1080,height:650}});
    const origin = 'http://freeze.test';
    await page.route('**/*',route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (url.pathname === '/') return route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><main style="height:600px"></main>'});
      return route.fulfill({path:path.join(__dirname,'..',url.pathname)});
    });
    await page.goto(origin);
    await page.evaluate(async () => {
      const {createSpreadsheetEditor} = await import('/document-spreadsheet.js');
      window.openSheet = async options => {
        window.book?.destroy();
        window.changeCount=0;
        window.book = await createSpreadsheetEditor({root:document.querySelector('main'),onChange:()=>{window.changeCount++;},...options});
      };
      await window.openSheet({});
      const initial = book.getContent(), sheet = initial.sheets[initial.order[0]];
      sheet.cells.A1 = {t:'s',v:'名称'};
      sheet.cells.A30 = {t:'s',v:'命中'};
      sheet.cells.A40 = {t:'s',v:'命中'};
      sheet.cells.Z90 = {t:'n',v:9};
      sheet.rows = [{hpx:38}]; sheet.columns = [{wpx:150}];
      book.setContent(initial);
    });
    const select = page.getByLabel('冻结窗格');
    async function freeze(value){
      if(!await select.isVisible())await page.getByRole('button',{name:'更多',exact:true}).click();
      await select.selectOption(value);
      if(await page.locator('.sheet-ribbon-data[popover]:popover-open').isVisible())await page.keyboard.press('Escape');
    }
    const grid = page.getByRole('grid');
    const heading=(role,text)=>grid.getByRole(role).filter({hasText:new RegExp('^'+text+'$')});
    async function measure(role,text) {
      const rect=await gridBox(grid,'[role="'+role+'"]',text);
      return Math.round(role==='columnheader'?rect.width:rect.height);
    }
    async function resize(role,text,delta,beforeRelease) {
      const rect=await gridBox(grid,'[role="'+role+'"]',text);
      const column=role==='columnheader';
      const x=rect.x+(column?rect.width-2:rect.width/2),y=rect.y+(column?rect.height/2:rect.height-2);
      const hit=await page.evaluate(({x,y,role})=>document.elementFromPoint(x,y)?.closest('[role="'+role+'"]')?.textContent.trim(),{x,y,role});
      assert.equal(hit,text,'resize starts on the displayed heading');
      await page.mouse.move(x,y);await page.mouse.down();
      if(delta)await page.mouse.move(x+(column?delta:0),y+(column?0:delta),{steps:6});
      if(beforeRelease)await beforeRelease();
      await page.mouse.up();
      await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
    }
    const col='columnheader',row='rowheader';
    const undo=page.getByRole('button',{name:'撤销',exact:true}),redo=page.getByRole('button',{name:'重做',exact:true});
    const beforeWidth=await measure(col,'B');
    await resize(col,'B',36,async()=>{
      await page.waitForFunction(expected=>Math.round(document.querySelector('[data-address=B2]').getBoundingClientRect().width)===expected,beforeWidth+36);
      assert.equal(await page.evaluate(()=>window.changeCount),0,'drag preview does not notify autosave');
      assert.equal(await page.evaluate(()=>{const model=book.getContent();return model.sheets[model.order[0]].columns[1]?.wpx??null;}),null);
    });
    assert.equal(await measure(col,'B'),beforeWidth+36,'grow B with the mouse');
    assert.equal(await page.evaluate(()=>window.changeCount),1,'one committed change per completed drag');
    await undo.click();assert.equal(await measure(col,'B'),beforeWidth);
    await redo.click();assert.equal(await measure(col,'B'),beforeWidth+36);
    await resize(col,'B',-15);assert.equal(await measure(col,'B'),beforeWidth+21);
    const beforeHeight=await measure(row,'2');
    await resize(row,'2',26);assert.equal(await measure(row,'2'),beforeHeight+26);
    await resize(row,'2',-11);assert.equal(await measure(row,'2'),beforeHeight+15);
    await undo.click();assert.equal(await measure(row,'2'),beforeHeight+26);
    await redo.click();assert.equal(await measure(row,'2'),beforeHeight+15);
    const edits=await page.evaluate(()=>window.changeCount);
    await resize(row,'2',0);await resize(col,'B',0);
    await resize(col,'B',34,()=>page.keyboard.press('Escape'));
    assert.equal(await measure(col,'B'),beforeWidth+21,'Escape discards an in-flight resize');
    for(const reason of ['pointercancel','lostpointercapture']){
      await grid.evaluate(node=>node.addEventListener('pointerdown',e=>{window.dragPointer=e.pointerId;},{once:true}));
      await resize(col,'B',22,()=>grid.evaluate((node,why)=>{
        if(!node.hasPointerCapture(window.dragPointer))throw Error('Grid does not hold the active pointer');
        if(why==='pointercancel')node.dispatchEvent(new PointerEvent(why,{bubbles:true,pointerId:window.dragPointer}));
        else node.releasePointerCapture(window.dragPointer);
      },reason));
      assert.equal(await measure(col,'B'),beforeWidth+21,reason+' restores the prior column width');
    }
    assert.equal(await page.evaluate(()=>window.changeCount),edits,'no write when an edge is only clicked');
    await undo.click();assert.equal(await measure(row,'2'),beforeHeight+26,'no spurious undo entries');
    await redo.click();
    const resizedCell=await gridBox(grid,'[data-address=B2]');
    assert.equal(Math.round(resizedCell.width),beforeWidth+21,'cells follow the column header');
    assert.equal(Math.round(resizedCell.height),beforeHeight+15,'cells follow the row header');
    const bounds = async () => grid.evaluate(async node => {
      node.scrollTo(740,570);
      await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
      const rect = node.getBoundingClientRect();
      return [document.elementFromPoint(rect.left+60,rect.top+45)?.closest('[data-address]')?.dataset.address,
        node.querySelectorAll('[role=gridcell]').length];
    });
    for (const [mode,expected] of [['row',/^[B-Z]+1$/],['column',/^A(?:[2-9]|\d{2,})$/],['both',/^A1$/]]) {
      await freeze(mode);
      const [address,rendered] = await bounds();
      assert.match(address,expected,mode); assert.ok(rendered<400,'viewport stays virtual');
    }
    const frozenWidth=await measure(col,'A'),frozenHeight=await measure(row,'1');
    await resize(col,'A',20);assert.equal(await measure(col,'A'),frozenWidth+20);
    await resize(row,'1',12);assert.equal(await measure(row,'1'),frozenHeight+12);
    const jWidth=await measure(col,'J'),r31=await measure(row,'31');
    await resize(col,'J',30);assert.equal(await measure(col,'J'),jWidth+30);
    await resize(row,'31',9);assert.equal(await measure(row,'31'),r31+9);
    const a1 = page.locator('[data-address=A1]');
    await a1.dblclick();
    const input = page.getByLabel('编辑 A1');
    await input.fill('标题');
    const before = await input.boundingBox();
    await grid.evaluate(async node => {
      node.scrollTo(850,710);
      await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
    });
    const after = await input.boundingBox();
    assert.equal(after.x,before.x); assert.equal(after.y,before.y);
    await input.press('Enter');
    assert.equal(await a1.innerText(),'标题');
    await filterRows(page,'命中');
    assert.equal(await a1.innerText(),'标题');
    assert.equal(await page.locator('[data-address=A30]').innerText(),'命中');
    assert.equal(await page.getByRole('status').innerText(),'匹配 2 行');
    const r40=await measure(row,'40');
    await resize(row,'40',18);
    assert.equal(await measure(row,'40'),r40+18,'filtered result changes original row 40');
    assert.equal(await measure(row,'30'),beforeHeight,'first filtered result stays at its original height');
    await filterRows(page,'无结果');
    assert.equal(await a1.innerText(),'标题');
    assert.equal(await page.getByRole('status').innerText(),'匹配 0 行');
    await filterRows(page,'');
    await page.getByRole('button',{name:'新建工作表'}).click();
    assert.equal(await select.inputValue(),'');
    await freeze('row');
    await page.getByRole('tab',{name:'Sheet1'}).click();
    assert.equal(await select.inputValue(),'both');
    const bytes = await page.evaluate(async () => {
      const native = book.getContent();
      await openSheet({content:native});
      return Array.from(new Uint8Array(await (await book.exportFile()).arrayBuffer()));
    });
    assert.equal(await select.inputValue(),'both');
    const zip = await JSZip.loadAsync(bytes);
    const xml = await zip.file('xl/worksheets/sheet1.xml').async('string');
    function xmlSize(tag,key,index,attribute) {
      const element=(xml.match(new RegExp('<'+tag+'\\b[^>]*>','g'))||[]).find(node=>node.includes(' '+key+'="'+index+'"'));
      assert.ok(element,'missing '+tag+' '+index);
      return Number(element.match(new RegExp(' '+attribute+'="([^"]+)"'))?.[1]);
    }
    assert.ok(Math.abs(xmlSize('col','min',2,'width')*7-(beforeWidth+21))<0.1);
    assert.ok(Math.abs(xmlSize('col','min',10,'width')*7-(jWidth+30))<0.1);
    for(const [number,height] of [[2,beforeHeight+15],[31,r31+9],[40,r40+18]])assert.equal(xmlSize('row','r',number,'ht'),height*0.75);
    assert.match(xml,/<pane\b[^>]*state="frozen"/);
    assert.match(xml,/<pane\b[^>]*xSplit="1"/);
    assert.match(xml,/<pane\b[^>]*ySplit="1"/);
    assert.match(xml,/<pane\b[^>]*topLeftCell="B2"/);
    const second = await zip.file('xl/worksheets/sheet2.xml').async('string');
    assert.match(second,/<pane\b[^>]*topLeftCell="A2"/);
    await page.evaluate(binary => openSheet({blob:new Blob([new Uint8Array(binary)]),readOnly:true}),bytes);
    assert.equal(await select.inputValue(),'both');
    assert.ok(await select.isDisabled()); assert.equal((await bounds())[0],'A1');
    assert.equal(await grid.locator('[data-sheet-resize]').count(),0,'read-only headers have no resizing handles');
    assert.equal(await measure(col,'J'),jWidth+30);assert.equal(await measure(row,'31'),r31+9);
    await resize(col,'A',25);await resize(row,'1',15);
    assert.equal(await measure(col,'A'),frozenWidth+20);
    assert.equal(await measure(row,'1'),frozenHeight+12);
    assert.equal(await page.evaluate(()=>window.changeCount),0,'read-only edges do not write');
    await page.evaluate(async () => openSheet({content:book.getContent()}));
    await freeze('none');
    assert.doesNotMatch((await bounds())[0],/^A[0-9]+$|^[A-Z]+1$/);
    const unfrozen = await page.evaluate(async () => Array.from(new Uint8Array(await (await book.exportFile()).arrayBuffer())));
    const clear = await JSZip.loadAsync(unfrozen);
    assert.doesNotMatch(await clear.file('xl/worksheets/sheet1.xml').async('string'),/<pane\b/);
    await page.evaluate(async()=>{
      const model=book.getContent(),sheet=model.sheets[model.order[0]];
      sheet.columns[1]={wpx:9};
      sheet.rows[1]={hpx:24,hidden:true};sheet.rows[2]={hpx:8};
      await openSheet({content:model});
    });
    assert.equal(await heading(row,'2').count(),0,'hidden rows have no target for resizing');
    assert.equal(await measure(col,'B'),9);assert.equal(await measure(row,'3'),8);
    await resize(col,'B',0);await resize(row,'3',0);
    assert.equal(await measure(col,'B'),9);assert.equal(await measure(row,'3'),8);
    assert.equal(await page.evaluate(()=>window.changeCount),0,'clicking an imported size below the usual minimum leaves it intact');
    console.log('PASS header drag resizing, undo/redo, frozen and filtered coordinates, editing, native and XLSX reopen, read-only and unfreeze');
  } finally { await browser.close(); }
})().catch(error => {console.error(error);process.exitCode=1;});
