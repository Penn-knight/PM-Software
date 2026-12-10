const assert=require('node:assert/strict');
const path=require('node:path');
const {chromium}=require('playwright');
const gridBox=require('./sheet-grid-box.cjs');

(async()=>{
  const browser=await chromium.launch({channel:'msedge',headless:true});
  try{
    const page=await browser.newPage({viewport:{width:1100,height:750}});
    const origin='http://sheet-zoom.test';
    await page.route('**/*',route=>{
      const url=new URL(route.request().url());
      if(url.origin!==origin)return route.abort();
      if(url.pathname==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/document-office.css"><dialog id="documentOfficeEditor"><main style="height:650px"></main></dialog><script>document.querySelector("dialog").showModal()</script>'});
      return route.fulfill({path:path.join(__dirname,'..',url.pathname)});
    });
    await page.goto(origin);
    await page.evaluate(async()=>{
      const {createSpreadsheetEditor}=await import('/document-spreadsheet.js');
      window.mount=async readOnly=>{
        window.book?.destroy();window.edits=0;
        const content={version:1,order:['x'],sheets:{x:{name:'计划',freeze:{rows:1,columns:1},cells:{Z85:{t:'s',v:'末行'}}}}};
        window.book=await createSpreadsheetEditor({root:document.querySelector('main'),content,readOnly,onChange:()=>window.edits++});
      };
      await mount(false);
    });
    const grid=page.getByRole('grid'),run=action=>page.evaluate(action=>book.runView(action),action);
    async function menu(group,action){
      await page.getByRole('button',{name:'菜单',exact:true}).click();
      await page.getByRole('menuitem',{name:group,exact:true}).click();
      await page.getByRole('menuitem',{name:action,exact:true}).click();
    }
    await menu('查看','缩放…');const zoom=page.getByRole('dialog',{name:'工作表缩放'});
    await zoom.getByLabel('缩放比例').selectOption('150');await zoom.getByRole('button',{name:'应用'}).click();
    assert.equal(await page.evaluate(()=>book.getZoom()),150);
    assert.equal(Math.round((await gridBox(grid,'[data-address=B2]')).width),180);
    assert.equal(await page.evaluate(()=>edits),0);
    const b=await gridBox(grid,'[role=columnheader]','B'),x=b.right-2,y=b.y+b.height/2;
    await page.mouse.move(x,y);await page.mouse.down();await page.mouse.move(x+45,y,{steps:5});await page.mouse.up();
    assert.equal(await page.evaluate(()=>book.getContent().sheets.x.columns[1].wpx),150,'45 viewport pixels change a 150% column by 30 source pixels');
    assert.equal(Math.round((await gridBox(grid,'[data-address=B2]')).width),225);
    await run('zoomIn');assert.equal(await page.evaluate(()=>book.getZoom()),175);await run('zoomOut');
    await page.getByLabel('单元格位置').fill('Z80');await page.getByLabel('单元格位置').press('Enter');
    const far=await gridBox(grid,'[data-address=Z80]'),area=await grid.boundingBox();
    assert.ok(far.right<=area.x+area.width+1 && far.bottom<=area.y+area.height+1,'the selected cell scrolls into the scaled viewport');
    const frozen=await grid.evaluate(node=>{const rect=node.getBoundingClientRect();return document.elementFromPoint(rect.x+85,rect.y+56)?.closest('[data-address]')?.dataset.address;});
    assert.equal(frozen,'A1','first row and column remain pinned when zoomed and scrolled');
    await menu('帮助','键盘快捷键');const guide=page.getByRole('dialog',{name:'键盘快捷键'});
    assert.match(await guide.innerText(),/F2/);await page.keyboard.press('Escape');assert.equal(await guide.isVisible(),false);
    await menu('查看','全屏模式');await page.waitForFunction(()=>!!document.fullscreenElement);
    assert.equal(await page.evaluate(()=>document.fullscreenElement?.classList.contains('document-spreadsheet')),true);
    await run('fullscreen');assert.equal(await page.evaluate(()=>document.fullscreenElement),null);
    await run('zoomReset');assert.equal(await page.evaluate(()=>book.getZoom()),100);
    assert.equal(await page.evaluate(()=>edits),1,'view commands do not dirty the file');
    await page.evaluate(()=>mount(true));await run('zoomOut');
    assert.equal(Math.round((await gridBox(grid,'[data-address=B2]')).width),108);
    await run('shortcuts');assert.doesNotMatch(await guide.innerText(),/F2/);
    assert.equal(await page.evaluate(()=>edits),0);
    console.log('PASS native fullscreen in project editor modal, zoomed grid, drag and frozen viewport, guide, read-only and no file writes');
  }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
