const {filterRows}=require('./sheet-menu-actions.cjs');
const assert = require('node:assert/strict');
const path = require('node:path');
const {chromium} = require('playwright');
const gridBox = require('./sheet-grid-box.cjs');

(async () => {
  const browser = await chromium.launch({channel:'msedge',headless:true});
  try {
    const page = await browser.newPage({viewport:{width:1100,height:680}});
    const origin = 'http://sheet-view.test';
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (url.pathname === '/') return route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><main style="height:650px"></main>'});
      return route.fulfill({path:path.join(__dirname,'..',url.pathname)});
    });
    await page.goto(origin);
    await page.evaluate(async () => {
      const {createSpreadsheetEditor} = await import('/document-spreadsheet.js');
      window.openSheet = async readOnly => {
        window.book?.destroy();
        window.changes = 0;
        window.book = await createSpreadsheetEditor({
          root:document.querySelector('main'), readOnly, onChange:() => { window.changes++; }
        });
        const initial = book.getContent(), sheet = initial.sheets[initial.order[0]];
        sheet.cells.B3 = {t:'s',v:'保留底色',style:{fill:'#d7a96b',color:'#652922'}};
        sheet.cells.A5 = {t:'s',v:'命中'};
        sheet.cells.A9 = {t:'s',v:'命中'};
        sheet.columns = Array.from({length:7},(_,i)=>i===6?{wpx:9}:{});
        sheet.freeze = {rows:1,columns:1};
        sheet.merges = [{s:{r:2,c:3},e:{r:3,c:4}}];
        book.setContent(initial);
        window.snapshot = JSON.stringify(book.getContent());
      };
      await openSheet(false);
    });
    const grid = page.getByRole('grid');
    const cell = addr => grid.locator('[data-address="'+addr+'"]');
    const appearance = target => target.evaluate(node => {
      const style = getComputedStyle(node);
      return {background:style.backgroundColor,ink:style.color,shadow:style.boxShadow,
        bottom:style.borderBottomColor,right:style.borderRightColor,text:node.textContent};
    });
    const setOption = (key,on) => page.evaluate(([key,on]) => book.setViewOption(key,on),[key,on]);
    const defaults = {highlightRowColumn:false,gridlines:true};

    for (const readOnly of [false,true]) {
      if (readOnly) await page.evaluate(() => openSheet(true));
      assert.deepEqual(await page.evaluate(() => book.getViewOptions()),defaults);
      const narrow = await gridBox(grid,'[role=columnheader]','G');
      assert.equal(narrow.width,9,'a narrow imported heading fits its column');
      assert.equal((await gridBox(grid,'[data-address=G2]')).width,9,'a narrow imported cell fits its column');
      const neighbor = await page.evaluate(({x,y,width,height}) =>
        document.elementFromPoint(x+width+1,y+height/2)?.closest('[role=columnheader]')?.textContent,narrow);
      assert.equal(neighbor,'H','the narrow heading leaves its neighbor clickable');
      await cell('B2').click();
      const active = await appearance(cell('B2'));
      const rowPeer = await appearance(cell('C2'));
      const filled = await appearance(cell('B3'));
      const freezeCorner = await appearance(cell('A1'));
      await page.getByRole('button',{name:'菜单',exact:true}).click();
      await page.getByRole('menuitem',{name:'查看',exact:true}).click();
      const highlight = page.getByRole('menuitemcheckbox',{name:'高亮所在行列'});
      const gridlines = page.getByRole('menuitemcheckbox',{name:'网格线'});
      await highlight.click();
      await gridlines.click();
      assert.equal(await highlight.getAttribute('aria-checked'),'true');
      assert.equal(await gridlines.getAttribute('aria-checked'),'false');
      await page.keyboard.press('Escape');
      assert.deepEqual(await page.evaluate(() => book.getViewOptions()),{highlightRowColumn:true,gridlines:false});

      const shaded = await appearance(cell('C2'));
      assert.notEqual(shaded.background,rowPeer.background,'active row is visible');
      assert.notEqual((await appearance(cell('B4'))).background,(await appearance(cell('F4'))).background,'active column is visible');
      const after = await appearance(cell('B3'));
      for (const key of ['background','ink','text']) assert.equal(after[key],filled[key],'filled cell retains '+key);
      assert.notEqual(after.shadow,filled.shadow,'filled cells have a separate column marker');
      assert.equal((await appearance(cell('B2'))).shadow,active.shadow,'selection outline remains visible');
      assert.equal(shaded.bottom,'rgba(0, 0, 0, 0)');
      assert.equal(shaded.right,'rgba(0, 0, 0, 0)');
      const frozen = await appearance(cell('A1'));
      assert.equal(frozen.bottom,freezeCorner.bottom,'frozen row boundary remains visible');
      assert.equal(frozen.right,freezeCorner.right,'frozen column boundary remains visible');
      assert.notEqual(frozen.bottom,shaded.bottom);
      assert.notEqual(frozen.right,shaded.right);
      await cell('F4').click();
      assert.equal(await cell('D3').evaluate(n=>n.classList.contains('sheet-highlight-row')),true,'merged cell includes row 4');
      assert.equal(await cell('C2').evaluate(n=>n.classList.contains('sheet-highlight-row')),false,'moving selection clears the old highlight');
      await filterRows(page,'命中');
      await cell('B9').click();
      assert.equal(await grid.locator('[role=rowheader].sheet-highlight-heading').textContent(),'9','filtered highlight follows the physical row');
      assert.equal(await grid.locator('[role=columnheader].sheet-highlight-heading').textContent(),'B');
      assert.equal(await cell('C9').evaluate(n=>n.classList.contains('sheet-highlight-row')),true);
      assert.equal(await cell('C5').evaluate(n=>n.classList.contains('sheet-highlight-row')),false);
      await filterRows(page,'');
      assert.equal(await setOption('highlightRowColumn',false),false);
      assert.equal(await setOption('gridlines',true),true);
      assert.deepEqual(await appearance(cell('C2')),rowPeer,'original appearance restored');
      assert.equal(await page.evaluate(() => JSON.stringify(book.getContent())===snapshot),true);
      assert.equal(await page.evaluate(() => changes),0,'no save or undo entry for view settings');
      // Leave both options changed for the independent editor opened by the next iteration.
      await setOption('highlightRowColumn',true);
      await setOption('gridlines',false);
    }
    console.log('PASS editable and read-only view menu, live crosshair, fills, selection, merges, filtered rows, freeze boundaries, and session isolation');
  } finally {
    await browser.close();
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
