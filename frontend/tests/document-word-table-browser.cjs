const assert=require('node:assert/strict');
const path=require('node:path');
const {chromium}=require('playwright');

(async()=>{
  const browser=await chromium.launch({channel:process.env.BROWSER_CHANNEL || 'chrome',headless:true});
  try{
    const page=await browser.newPage({viewport:{width:1400,height:900}});
    await page.route('https://table.test/**',route=>{
      const name=new URL(route.request().url()).pathname;
      if(name==='/')return route.fulfill({contentType:'text/html; charset=utf-8',body:'<!doctype html><link rel="stylesheet" href="/document-office.css"><main></main>'});
      return route.fulfill({path:path.join(__dirname,'..',name)});
    });
    await page.goto('https://table.test/');
    await page.evaluate(async()=>{
      const {createWordEditor}=await import('/document-word.js');
      window.mount=async(html='<p><br></p>',readOnly=false)=>{
        window.editor?.destroy();
        window.editor=await createWordEditor({root:document.querySelector('main'),content:{html},readOnly,onChange:()=>{}});
      };
      await mount();
    });
    const body=page.getByRole('textbox',{name:'文档正文'}),table=body.locator('table').first();
    const tools=page.getByRole('toolbar',{name:'表格选区操作'});
    const corner=page.getByRole('button',{name:'全选表格',exact:true});
    const cell=(r,c)=>table.locator('tr').nth(r).locator('td,th').nth(c);
    async function select(r,c){await cell(r,c).click();}
    // The row/column bars select a logical index. Insertion dots mark boundaries,
    // so boundary 0 is before the first row/column and boundary n follows item n.
    async function selectAxis(axis,index){
      await page.getByRole('button',{name:`选中第 ${index+1} ${axis}`,exact:true}).click();
      await tools.waitFor({state:'visible'});
    }
    async function deleteAxis(axis,index){
      await selectAxis(axis,index);
      await tools.getByRole('button',{name:'删除'+axis,exact:true}).click();
    }
    async function insertAt(axis,boundary){
      await page.getByRole('button',{name:'插入'+axis,exact:true}).nth(boundary).click();
    }
    const contents=()=>table.evaluate(t=>Array.from(t.rows,r=>Array.from(r.cells,c=>c.textContent.replace(/\s+/g,''))));
    const active=()=>page.evaluate(()=>{const n=getSelection().anchorNode;const c=(n.nodeType===1?n:n.parentElement).closest('td,th');return [c.parentElement.rowIndex,c.cellIndex];});
    await body.locator('p').hover();await page.getByRole('button',{name:'插入内容块'}).click();
    const menu=page.getByRole('menu',{name:'插入内容',exact:true});
    await menu.getByRole('menuitem',{name:'表格',exact:true}).first().hover();
    await page.getByRole('menuitem',{name:'2 行 × 2 列'}).click();
    await select(0,0);await page.keyboard.insertText('A');
    await page.keyboard.press('Tab');assert.deepEqual(await active(),[0,1]);await page.keyboard.insertText('B');
    await page.keyboard.press('Tab');assert.deepEqual(await active(),[1,0]);await page.keyboard.insertText('C');
    await page.keyboard.press('Tab');await page.keyboard.insertText('D');
    await page.keyboard.press('Shift+Tab');assert.deepEqual(await active(),[1,0]);
    await select(1,1);await page.keyboard.press('Tab');assert.deepEqual(await active(),[2,0]);
    await deleteAxis('行',2);await select(0,1);await insertAt('列',1);
    assert.deepEqual(await contents(),[['A','','B'],['C','','D']]);
    await select(1,1);await deleteAxis('列',1);await select(0,0);await insertAt('行',0);
    assert.deepEqual(await contents(),[['',''],['A','B'],['C','D']]);
    await select(0,0);await deleteAxis('行',0);
    await select(1,1);await insertAt('行',2);
    await select(0,1);await insertAt('列',2);
    const expected=[['A','B',''],['C','D',''],['','','']];
    assert.deepEqual(await contents(),expected);
    await page.evaluate(()=>mount(editor.getContent().html));
    assert.deepEqual(await contents(),expected);
    const roundTrip=()=>page.evaluate(async()=>{
      const {importDocumentDocx}=await import('/document-docx-import.js');
      const blob=await editor.exportFile(editor.getContent());
      await mount((await importDocumentDocx(blob)).html);
    });
    await roundTrip();assert.deepEqual(await contents(),expected);
    await page.evaluate(()=>mount('<table><tbody><tr><td rowspan="2">A</td><td>B</td></tr><tr><td>C</td></tr><tr><td colspan="2">D</td></tr></tbody></table>'));
    await select(1,0);await insertAt('行',1);assert.equal(await cell(0,0).getAttribute('rowspan'),'3');
    await select(0,1);await insertAt('列',1);assert.equal(await cell(3,0).getAttribute('colspan'),'3');
    const beforeDelete=await contents();
    await select(0,0);await deleteAxis('行',0);assert.equal(await cell(0,0).getAttribute('rowspan'),'2');assert.equal(await cell(0,0).textContent(),'A');
    const afterDelete=await contents();
    await body.press('Control+z');
    assert.deepEqual(await contents(),beforeDelete);
    assert.equal(await cell(0,0).getAttribute('rowspan'),'3');
    await body.press('Control+Shift+z');
    assert.deepEqual(await contents(),afterDelete);
    await roundTrip();assert.equal(await cell(0,0).getAttribute('rowspan'),'2');assert.equal(await cell(2,0).getAttribute('colspan'),'3');
    assert.deepEqual(await contents(),afterDelete);
    // A merged heading intersects the selected column, but shouldn't select or
    // delete its neighbours, nor allow a destructive partial merge.
    await page.evaluate(()=>mount('<table><tr><td colspan="3">表头</td></tr><tr><td>左</td><td>中</td><td>右</td></tr></table>'));
    await select(1,1);await selectAxis('列',1);
    assert.equal(await tools.getByRole('button',{name:'合并单元格',exact:true}).isDisabled(),true);
    assert.equal(await table.locator('[data-table-selected]').count(),2);
    await tools.getByRole('button',{name:'删除列',exact:true}).click();
    assert.equal(await cell(0,0).getAttribute('colspan'),'2');
    assert.deepEqual(await contents(),[['表头'],['左','右']]);
    await selectAxis('行',1);
    await tools.getByRole('button',{name:'合并单元格',exact:true}).click();
    assert.equal(await cell(1,0).getAttribute('colspan'),'2');
    assert.deepEqual(await contents(),[['表头'],['左右']]);
    await page.evaluate(()=>mount('<table><thead><tr><th>表头</th></tr></thead><tbody><tr><td rowspan="0">全高</td></tr><tr></tr><tr></tr></tbody></table>'));
    await roundTrip();assert.equal(await cell(1,0).getAttribute('rowspan'),'3');assert.equal(await table.locator('tr').count(),4);
    await select(1,0);await deleteAxis('行',3);
    assert.equal(await table.locator('tr').count(),3);
    assert.equal(await cell(1,0).getAttribute('rowspan'),'2');
    assert.equal(await cell(1,0).textContent(),'全高');
    await select(0,0);assert.equal(await corner.count(),1);
    await selectAxis('行',0);assert.equal(await tools.count(),1);
    await page.evaluate(()=>editor.setReadingMode(true));assert.equal(await tools.count(),0);assert.equal(await corner.count(),0);
    await page.evaluate(()=>mount('<table data-word-columns="2"><tr><td>左栏</td><td>右栏</td></tr></table>'));
    await select(0,1);assert.equal(await tools.count(),0);assert.equal(await corner.count(),0);
    await page.evaluate(()=>mount('<table><tr><td>只读表格</td></tr></table>',true));
    await select(0,0);assert.equal(await tools.count(),0);assert.equal(await corner.count(),0);
    console.log('PASS table insertion, row/column edits, Tab navigation, spans, save/reopen, native DOCX and read-only behavior.');
  }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
