const {filterRows}=require('./sheet-menu-actions.cjs');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const {chromium}=require('playwright');
const JSZip=require('jszip');

(async()=>{
  const browser=await chromium.launch({channel:process.env.BROWSER_CHANNEL || 'msedge',headless:true});
  try{
    const page=await browser.newPage({viewport:{width:1900,height:760}});
    const origin='http://ribbon.test';
    const index=await fs.readFile(path.join(__dirname,'../index.html'),'utf8');
    const styles=index.match(/<link\b[^>]*rel="stylesheet"[^>]*>/gi).join('\n');
    await page.route('**/*',route=>{
      const url=new URL(route.request().url());
      if(url.origin!==origin)return route.abort();
      if(url.pathname==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html><html lang="zh-CN"><meta charset="utf-8">'+styles+'<body class="ui-a-theme is-dashboard" data-account-theme="apricot"><dialog id="documentOfficeEditor" open><main style="height:700px"></main></dialog></body></html>'});
      return route.fulfill({path:path.join(__dirname,'..',url.pathname)});
    });
    await page.goto(origin);
    await page.evaluate(async()=>{
      const {createSpreadsheetEditor}=await import('/document-spreadsheet.js');
      window.mount=async options=>{
        window.book?.destroy();
        window.book=await createSpreadsheetEditor({root:document.querySelector('main'),fileName:'试算.xlsx',onFind:()=>{},...options});
      };
      await mount({content:{order:['s'],sheets:{s:{name:'试算',cells:{A1:{t:'s',v:'分类'},B1:{t:'s',v:'金额'},A2:{t:'s',v:'一'},A3:{t:'s',v:'二'},B2:{t:'n',v:3.456},B3:{t:'n',v:2}}}}}});
    });
    const button=name=>page.getByRole('button',{name,exact:true});
    const cell=key=>page.getByRole('gridcell').and(page.locator('[data-address='+key+']'));
    async function main(category,command){
      await button('菜单').click();
      await page.getByRole('menuitem',{name:category,exact:true}).click();
      await page.getByRole('menuitem',{name:command,exact:true}).click();
    }
    const ribbon=page.getByRole('toolbar'),more=button('更多');
    assert.equal(await more.isVisible(),false);
    const metrics=await ribbon.evaluate(el=>{
      const bar=el.getBoundingClientRect(),undo=el.querySelector('[data-action=undo]'),icon=undo.querySelector('svg');
      const box=n=>{const b=n.getBoundingClientRect();return [Math.round(b.y-bar.y),b.height];};
      const style=getComputedStyle(undo);
      return {height:bar.height,background:getComputedStyle(el).backgroundColor,text:getComputedStyle(el).color,
        label:[style.fontSize,style.lineHeight],disabled:style.color,size:getComputedStyle(el.querySelector('[data-sheet-size]')).fontSize,
        active:getComputedStyle(el.querySelector('[data-flow=overflow]')).backgroundColor,
        undo:box(undo),icon:box(icon),iconWidth:icon.getBoundingClientRect().width,
        top:box(el.querySelector('[data-vertical=top]')),bottom:box(el.querySelector('[data-horizontal=left]'))};
    });
    // The Office toolbar uses the light surface and secondary text, plus muted and selected state colors.
    assert.deepEqual(metrics,{height:58,background:'rgb(255, 255, 255)',text:'rgb(71, 85, 105)',
      label:['12px','20px'],disabled:'rgb(100, 116, 139)',size:'14px',active:'rgb(224, 236, 255)',undo:[7,44],icon:[11,16],iconWidth:16,top:[3,24],bottom:[31,24]});
    const groups=await ribbon.evaluate(toolbar=>{
      const x=toolbar.getBoundingClientRect().left;
      return [...toolbar.querySelectorAll('.sheet-menu-trigger,.sheet-edit-tools > *,.sheet-ribbon-data,.sheet-toolbar > .sheet-ribbon-commands')].map(el=>{
        const box=el.getBoundingClientRect();return [Math.round(box.left-x),Math.round(box.width)];
      });
    });
    assert.deepEqual(groups.slice(0,8),[[15,40],[72,188],[277,40],[334,234],[585,88],[690,92],[799,120],[936,296]]);
    assert.equal(groups.at(-1)[0],1249);
    assert.equal(await ribbon.getByRole('searchbox').count(),0);
    assert.equal(await ribbon.locator('.sheet-align-picker').count(),0);
    await page.evaluate(()=>{
      const model=book.getContent();model.sheets.s.cells.H12={t:'s',v:'跨越空白单元格的文本'.repeat(10)};
      model.sheets.s.cells.J12={t:'s',v:'下一个有值的单元格'};book.setContent(model);
    });
    await cell('H12').click();
    assert.equal(await button('溢出').getAttribute('aria-pressed'),'true');
    const extent=await cell('H12').locator('.sheet-spill-text').boundingBox(),stop=await cell('J12').boundingBox();
    assert.ok(extent.x+extent.width<=stop.x && extent.width>120);
    await button('右对齐').click();
    const owner=await cell('H12').boundingBox(),right=await cell('H12').locator('.sheet-spill-text').boundingBox();
    assert.ok(right.x<owner.x && right.x+right.width<=owner.x+owner.width);
    await button('水平居中').click();
    const centered=await cell('H12').locator('.sheet-spill-text').boundingBox();
    assert.ok(centered.x<owner.x && centered.x+centered.width>owner.x+owner.width && centered.x+centered.width<=stop.x);
    await button('截断').click();assert.equal(await cell('H12').locator('.sheet-spill-text').count(),0);
    await button('自动换行').click();assert.equal(await cell('H12').evaluate(el=>el.classList.contains('sheet-wrap')),true);
    await button('撤销').click();assert.equal(await button('截断').getAttribute('aria-pressed'),'true');
    const names=await ribbon.locator('.sheet-ribbon-data').evaluate(el=>[...el.children].map(n=>n.innerText.trim().split('\n')[0]));
    assert.deepEqual(names,['冻结','筛选','排序','条件格式','下拉列表','公式']);
    await cell('D4').click();await page.getByLabel('冻结窗格').selectOption('selection');
    assert.deepEqual(await page.evaluate(()=>book.getContent().sheets.s.freeze),{rows:4,columns:4});
    await page.getByLabel('冻结窗格').selectOption('none');
    await page.getByLabel('插入公式',{exact:true}).selectOption('library');
    const library=page.getByRole('dialog',{name:'插入函数'});
    await library.getByLabel('搜索函数').fill('四舍五入');
    await library.getByLabel('函数参数').fill('B2, 1');
    await library.getByRole('button',{name:'插入函数'}).click();
    assert.equal(await cell('D4').innerText(),'3.5');
    await cell('D5').click();await main('插入','选择日期');
    const datePicker=page.getByRole('dialog',{name:'选择日期'});
    await datePicker.getByLabel('日期',{exact:true}).fill('2026-12-16');
    await datePicker.getByRole('button',{name:'插入日期'}).click();
    await page.waitForFunction(()=>document.querySelector('[data-address=D5]')?.textContent==='2026-12-16');
    await cell('D4').click();
    await page.getByRole('grid').evaluate(node=>{
      window.selectionCopy=new DataTransfer();
      node.dispatchEvent(new ClipboardEvent('copy',{bubbles:true,cancelable:true,clipboardData:selectionCopy}));
    });
    await cell('F2').click();await main('编辑','仅粘贴值');
    const paste=page.getByRole('dialog',{name:'仅粘贴值'});
    await paste.getByRole('textbox').evaluate(node=>node.dispatchEvent(new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData:selectionCopy})));
    await paste.getByRole('button',{name:'粘贴'}).click();
    await page.waitForFunction(()=>book.getContent().sheets.s.cells.F2?.v===3.5);
    assert.deepEqual(await page.evaluate(()=>book.getContent().sheets.s.cells.F2),{t:'n',v:3.5});
    await page.evaluate(()=>{
      const model=book.getContent(),cells=model.sheets.s.cells;
      cells.G2={t:'n',f:'B2*2'};cells.G3={t:'n',f:'G2+1'};
      cells.A6={t:'s',v:'筛选样本'};cells.A8={t:'s',v:'筛选样本'};
      book.setContent(model);
    });
    const grid=page.getByRole('grid');
    await cell('G2').click();
    await grid.evaluate(n=>{
      window.cutData=new DataTransfer();
      n.dispatchEvent(new ClipboardEvent('cut',{bubbles:true,cancelable:true,clipboardData:cutData}));
    });
    await cell('H2').click();
    await grid.evaluate(n=>n.dispatchEvent(new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData:cutData})));
    assert.deepEqual(await page.evaluate(()=>{const c=book.getContent().sheets.s.cells;return [c.G2,c.H2.f,c.G3.f];}),[undefined,'B2*2','H2+1']);
    await filterRows(page,'筛选样本');await cell('D6').click();
    await grid.evaluate(n=>{
      const t=new DataTransfer();t.setData('text/plain','第一行\n第二行');
      n.dispatchEvent(new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData:t}));
    });
    assert.deepEqual(await page.evaluate(()=>{const c=book.getContent().sheets.s.cells;return [c.D6.v,c.D7,c.D8.v];}),['第一行',undefined,'第二行']);
    await filterRows(page,'');
    const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+cEu0AAAAASUVORK5CYII=','base64');
    await cell('C2').click();
    const chooser=page.waitForEvent('filechooser');await main('插入','图片');
    await (await chooser).setFiles({name:'样本.png',mimeType:'image/png',buffer:png});
    await cell('C2').getByAltText('样本.png').waitFor();
    await page.evaluate(()=>{
      const m=book.getContent();
      m.sheets.s.charts=[{id:'plot',title:'金额',type:'column',range:'A1:B3'}];book.setContent(m);
    });
    const nextDownload=page.waitForEvent('download');
    await main('表格','下载为 Excel 工作簿');
    const file=await nextDownload;assert.equal(file.suggestedFilename(),'试算.xlsx');
    const bytes=await fs.readFile(await file.path()),zip=await JSZip.loadAsync(bytes);
    const drawings=Object.keys(zip.files).filter(p=>/^xl\/drawings\/[^/]+\.xml$/.test(p));
    assert.equal(drawings.length,1,'pictures and charts share one standard worksheet drawing');
    assert.match(await zip.file(drawings[0]).async('string'),/oneCellAnchor/);
    assert.match(await zip.file(drawings[0]).async('string'),/:pic>/);
    assert.ok(Object.keys(zip.files).some(p=>p.startsWith('xl/media/')&&p.endsWith('.png')));
    await page.evaluate(b=>mount({blob:new Blob([Uint8Array.from(b)])}),[...bytes]);
    await cell('H12').click();assert.equal(await button('截断').getAttribute('aria-pressed'),'true');
    await cell('C2').getByAltText('样本.png').waitFor();
    const restored=await page.evaluate(()=>{const m=book.getContent(),s=m.sheets[m.order[0]];return {advanced:!!m.hasAdvancedObjects,charts:s.charts?.length,formula:s.cells.D4.f};});
    assert.deepEqual(restored,{advanced:false,charts:1,formula:'ROUND(B2, 1)'});
    await page.setViewportSize({width:1080,height:760});await more.waitFor();
    await more.click();await page.getByLabel('冻结窗格').selectOption('row');
    await page.keyboard.press('Escape');
    assert.ok(await button('查找和替换').isVisible());assert.ok(await button('评论').isVisible());
    await page.setViewportSize({width:405,height:760});
    const geometry=await ribbon.evaluate(r=>({height:r.clientHeight,view:document.documentElement.clientWidth,total:document.documentElement.scrollWidth}));
    assert.ok(geometry.height<74 && geometry.total===geometry.view);
    // A tall command list must not move the category under the pointer, even when scrolled with the keyboard.
    await button('菜单').click();
    const categories=page.getByRole('menu',{name:'工作表菜单'});
    const format=categories.getByRole('menuitem',{name:'格式',exact:true});
    const anchor=await format.boundingBox();
    await format.hover();
    const commands=page.getByRole('menu',{name:'格式命令'});
    assert.equal(await commands.isVisible(),true);
    assert.deepEqual(await format.boundingBox(),anchor);
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('End');
    assert.equal(await commands.evaluate(el=>{
      const last=el.lastElementChild,box=last.getBoundingClientRect(),panel=el.getBoundingClientRect();
      return document.activeElement===last && el.scrollTop>0 && box.top>=panel.top && box.bottom<=panel.bottom;
    }),true);
    assert.deepEqual(await format.boundingBox(),anchor);
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('Escape');
    await main('帮助','键盘快捷键');await page.getByRole('dialog',{name:'键盘快捷键'}).waitFor();
    console.log('PASS ribbon order, overflow, current freeze, formula library, picture + chart XLSX export/reopen, narrow-screen help');
  }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
