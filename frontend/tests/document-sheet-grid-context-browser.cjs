const assert = require('node:assert/strict');
const path = require('node:path');
const {chromium} = require('playwright');

(async () => {
  const browser=await chromium.launch({channel:'msedge',headless:true});
  try {
    const page=await browser.newPage({viewport:{width:1100,height:740}});
    const origin='http://fit.test';
    await page.route('**/*',route=>{
      const url=new URL(route.request().url());
      if(url.origin!==origin)return route.abort();
      if(url.pathname==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><main style="height:660px"></main>'});
      return route.fulfill({path:path.join(__dirname,'..',url.pathname)});
    });
    await page.goto(origin);
    const errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    await page.evaluate(async()=>{
      const {createSpreadsheetEditor}=await import('/document-spreadsheet.js');
      window.mount=async options=>{
        window.book?.destroy();
        window.book=await createSpreadsheetEditor({root:document.querySelector('main'),...options});
      };
      await mount({});
      const data=book.getContent(),sheet=data.sheets[data.order[0]];
      sheet.rows=[{hpx:21},{hpx:74},{hpx:63},{hpx:32}];
      sheet.cells={A1:{t:'s',v:'序号',style:{fill:'#91a9d0',fontSize:11}},B1:{t:'s',v:'标题'},
        A2:{t:'s',v:'第一行\n第二行',style:{wrap:true}},B2:{t:'s',v:'合并区域'},
        A3:{t:'n',v:29},B4:{t:'n',v:8},C4:{t:'n',f:'B4+1'}};
      sheet.merges=[{s:{r:1,c:1},e:{r:2,c:1}}];
      book.setContent(data);
    });
    const row=n=>page.locator('[role=rowheader][data-sheet-index="'+(n-1)+'"]');
    const col=n=>page.locator('[role=columnheader][data-sheet-index="'+(n-1)+'"]');
    const cell=a=>page.locator('[data-address="'+a+'"]');
    const coord=page.getByLabel('单元格位置');
    const menu=page.locator('.sheet-context-menu:popover-open').first();
    const action=(name)=>menu.getByRole('menuitem',{name,exact:true});
    const labels=()=>menu.locator(':scope > button').evaluateAll(nodes=>nodes.map(n=>n.firstChild.textContent));
    await cell('A1').click({button:'right'});
    assert.deepEqual(await labels(),['复制','复制为图片','剪切','粘贴','选择性粘贴','插入','删除','清除','查看单元格详情','设置单元格数字格式','复制选区链接','设置保护范围','添加评论','添加备注','数据验证','删除重复项','单元格历史记录']);
    await action('插入').hover();
    assert.equal(await page.locator('.sheet-context-menu:popover-open').count(),2);
    await page.keyboard.press('Escape');
    await row(1).click();
    await row(2).click({modifiers:['Shift']});
    assert.equal(await coord.inputValue(),'1:2');
    assert.equal(await cell('F2').getAttribute('aria-selected'),'true');
    assert.equal(await cell('F3').getAttribute('aria-selected'),null);
    await row(1).click({button:'right'});
    assert.deepEqual((await labels()).slice(5,12),['向上插入 2 行','向下插入 2 行','行高设为 21 像素…','行高自适应','删除行','隐藏行','清除']);
    await page.keyboard.press('Escape');
    await page.locator('[data-vertical=center]').click();
    async function centered(address){
      return cell(address).evaluate(node=>{
        const box=node.getBoundingClientRect(),range=document.createRange();range.selectNodeContents(node);
        const text=range.getBoundingClientRect();
        return Math.abs((text.top+text.bottom-box.top-box.bottom)/2);
      });
    }
    for(const a of ['A1','A2','B2'])assert.ok(await centered(a)<2.5,a+' text should be vertically centered: '+await centered(a));
    await col(2).click();
    await col(2).click({button:'right'});
    const columns=await labels();
    assert.deepEqual(columns.slice(5,12),['向左插入 1 列','向右插入 1 列','列宽设为 120 像素…','列宽自适应','删除列','隐藏列','清除']);
    assert.ok(columns.indexOf('排序')<columns.indexOf('合并单元格'));
    await page.keyboard.press('Escape');
    const start=await col(2).boundingBox(),end=await col(4).boundingBox();
    await page.mouse.move(start.x+25,start.y+10);await page.mouse.down();await page.mouse.move(end.x+25,end.y+10,{steps:10});await page.mouse.up();
    assert.equal(await coord.inputValue(),'B:D');assert.equal(await cell('C5').getAttribute('aria-selected'),'true');
    await cell('B4').click({button:'right'});
    await action('插入').hover();await page.getByRole('menuitem',{name:'插入单元格，现有单元格右移'}).click();
    assert.deepEqual(await page.evaluate(()=>{const s=book.getContent().sheets['sheet-1'];return [s.cells.C4.v,s.cells.D4.f];}),[8,'C4+1']);
    await page.getByRole('button',{name:'撤销',exact:true}).click();
    await cell('A1').click();
    await page.keyboard.press('Shift+Space');assert.equal(await coord.inputValue(),'1:1');
    await page.keyboard.press('Control+Space');assert.equal(await coord.inputValue(),'A:A');
    const result=await page.evaluate(async()=>{
      const blob=await book.exportFile();await mount({blob});
      const cell=document.querySelector('[data-address=A1]'),blank=document.querySelector('[data-address=G1]');
      return [getComputedStyle(cell).alignContent,getComputedStyle(blank).alignContent];
    });
    assert.deepEqual(result,['center','center']);
    await cell('A3').click({button:'right'});
    await action('设置单元格数字格式').click();
    const dialog=page.getByRole('dialog',{name:'设置单元格数字格式'});
    await dialog.getByRole('combobox').selectOption('0.00');await dialog.getByRole('button',{name:'应用'}).click();
    await page.waitForFunction(()=>book.getContent().sheets['sheet-1'].cells.A3.z==='0.00');
    await cell('A3').click({button:'right'});await action('设置保护范围').click();
    await page.getByRole('dialog').getByRole('button',{name:'保护选区'}).click();
    await page.waitForFunction(()=>book.getContent().sheets['sheet-1'].entryLocks?.length===1);
    await cell('A3').click();await page.keyboard.press('Delete');
    assert.equal(await page.evaluate(()=>book.getContent().sheets['sheet-1'].cells.A3.v),29);
    await row(3).click();await row(4).click({modifiers:['Shift']});
    await row(3).click({button:'right'});await action('分组').click();
    await page.getByRole('button',{name:'折叠行分组'}).click();
    assert.equal(await row(4).count(),0);
    await page.getByRole('button',{name:'展开行分组'}).click();
    assert.equal(await row(4).count(),1);
    await cell('B4').click();
    await page.evaluate(()=>{
      const transfer=new DataTransfer(),grid=document.querySelector('.sheet-grid');
      grid.dispatchEvent(new ClipboardEvent('copy',{clipboardData:transfer,bubbles:true}));
      const item={types:['text/plain','text/html'],getType:async type=>new Blob([transfer.getData(type)],{type})};
      Object.defineProperty(navigator,'clipboard',{configurable:true,value:{read:async()=>[item]}});
    });
    await cell('D5').click({button:'right'});await action('选择性粘贴').hover();
    await page.getByRole('menuitem',{name:'将行与列转置'}).click();
    await page.waitForFunction(()=>book.getContent().sheets['sheet-1'].cells.D5?.v===8);
    await page.evaluate(async()=>{
      const content=book.getContent();
      await mount({content,initialSelection:{sheetId:content.order[0],range:'C3:D5'},
        selectionLink:(id,rect)=>{window.copiedRange={id,rect};}});
    });
    assert.equal(await cell('D5').getAttribute('aria-selected'),'true');assert.equal(await cell('C3').getAttribute('aria-selected'),'true');
    await cell('C4').click({button:'right'});await action('复制选区链接').click();
    assert.deepEqual(await page.evaluate(()=>copiedRange),{id:'sheet-1',rect:{top:2,left:2,bottom:4,right:3}});
    await page.evaluate(async()=>{
      const {showCellHistory}=await import('/document-sheet-cell-history.js');
      const bytes=await (await book.exportFile()).arrayBuffer();
      showCellHistory({root:document.querySelector('main'),path:'/versions',name:'Sheet1',key:'D5',XLSX,
        request:async()=>({versions:[{id:1,archived_at:'2026-01-01T00:00:00Z'}],before:0}),readVersion:async()=>bytes});
    });
    await page.getByRole('dialog',{name:'单元格历史记录'}).locator('li').filter({hasText:'· 8'}).waitFor();
    assert.deepEqual(errors,[]);
    console.log('PASS cell/row/column context menus and order, nested insert with formula movement, whole-axis drag/shift/keyboard selection, short/multiline/merged vertical centering, XLSX round-trip');
  }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
