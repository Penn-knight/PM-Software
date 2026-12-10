const {filterRows}=require('./sheet-menu-actions.cjs');
const assert=require('node:assert/strict');
const path=require('node:path');
const {chromium}=require('playwright');

(async()=>{
  const browser=await chromium.launch({channel:'msedge',headless:true});
  try{
    const page=await browser.newPage({viewport:{width:1200,height:800}});
    const origin='http://filter-sort.test';
    await page.route('**/*',route=>{
      const url=new URL(route.request().url());
      if(url.origin!==origin)return route.abort();
      if(url.pathname==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><main style="height:720px"></main>'});
      return route.fulfill({path:path.join(__dirname,'..',url.pathname)});
    });
    await page.goto(origin);
    await page.evaluate(async()=>{
      const {createSpreadsheetEditor}=await import('/document-spreadsheet.js');
      const sheet={name:'计划',cells:{},freeze:{rows:1,columns:1},rows:[null,{hpx:51}]};
      const rows=[['组别','工作量','编号'],['A',30,'一'],['B',10,'二'],['A',25,'三'],['A',15,'四']];
      rows.forEach((row,r)=>row.forEach((v,c)=>sheet.cells['ABC'[c]+(r+1)]={t:typeof v==='number'?'n':'s',v}));
      sheet.cells.C2={...sheet.cells.C2,style:{bold:true},c:[{a:'甲',t:'记录一'}],l:{Target:'https://example.org/1'}};
      sheet.cells.D2={t:'n',f:'B2*2',v:60};
      window.base={version:1,order:['x','y'],sheets:{x:sheet,y:{name:'其他',cells:{A1:{t:'s',v:'其他标题'}}}}};
      window.mount=async(readOnly=false,content=base)=>{
        window.book?.destroy();window.edits=0;
        window.book=await createSpreadsheetEditor({root:document.querySelector('main'),content,readOnly,onChange:()=>window.edits++});
      };
      await mount();
    });
    const grid=page.getByRole('grid'),rows=()=>grid.getByRole('rowheader').allTextContents();
    const cell=address=>grid.locator('[data-address="'+address+'"]');
    const filter=page.getByRole('button',{name:'筛选',exact:true}),panel=page.getByRole('dialog',{name:'列筛选'});
    const sort=page.getByLabel('排序',{exact:true}),status=page.getByRole('status');
    async function dataTool(target){
      if(!await target.isVisible())await page.getByRole('button',{name:'更多',exact:true}).click();
    }
    async function openColumn(number){
      await dataTool(filter);
      await filter.click();await panel.getByLabel('筛选列').selectOption(String(number));
    }
    async function sortBy(value){await dataTool(sort);await sort.selectOption(value);}
    async function apply(){await panel.getByRole('button',{name:'应用',exact:true}).click();}
    await openColumn(0);await panel.getByRole('checkbox',{name:'A',exact:true}).check();await apply();
    assert.deepEqual(await rows(),['1','2','4','5']);
    await openColumn(1);await panel.getByLabel('筛选条件').selectOption('greater');
    await panel.getByLabel('比较值').fill('20');await apply();
    assert.deepEqual(await rows(),['1','2','4']);assert.equal(await status.innerText(),'匹配 2 行');
    await filterRows(page,'三');
    assert.deepEqual(await rows(),['1','4']);
    await filterRows(page,'');
    await sortBy('asc');assert.match(await status.innerText(),/先清除筛选/);
    assert.equal(await page.evaluate(()=>window.edits),0);
    await page.getByRole('tab',{name:'其他'}).click();assert.ok((await rows()).includes('3'));
    await page.getByRole('tab',{name:'计划'}).click();assert.deepEqual(await rows(),['1','2','4']);
    await openColumn(0);await panel.getByRole('button',{name:'清除此列'}).click();
    await openColumn(1);await panel.getByRole('button',{name:'清除全部'}).click();
    await cell('B2').click();await sortBy('custom');
    const custom=page.getByRole('dialog',{name:'自定义排序'});
    await custom.getByLabel('主要排序列').selectOption('0');await custom.getByLabel('次要排序列').selectOption('1');
    await custom.getByRole('button',{name:'排序',exact:true}).click();
    assert.deepEqual(await page.evaluate(()=>{const s=book.getContent().sheets.x;
      return {codes:[2,3,4,5].map(r=>s.cells['C'+r].v),fx:s.cells.D4.f,bold:s.cells.C4.style.bold,note:s.cells.C4.c[0].t,link:s.cells.C4.l.Target,height:s.rows[3].hpx,header:s.cells.B1.v};
    }),{codes:['四','三','一','二'],fx:'B4*2',bold:true,note:'记录一',link:'https://example.org/1',height:51,header:'工作量'});
    await page.getByRole('button',{name:'撤销',exact:true}).click();assert.equal(await cell('B2').innerText(),'30');
    await page.evaluate(()=>{const m=book.getContent();m.sheets.x.merges=[{s:{r:2,c:3},e:{r:2,c:4}}];book.setContent(m);});
    await sortBy('asc');assert.match(await status.innerText(),/合并单元格/);
    await page.evaluate(()=>{const m=book.getContent();delete m.sheets.x.merges;
      m.sheets.x.validations=[{ranges:[{top:1,left:1,bottom:1,right:1}],attributes:{type:'list'},formula1:'"a,b"'}];book.setContent(m);});
    await sortBy('asc');assert.match(await status.innerText(),/数据验证/);
    await page.evaluate(()=>mount(true));
    assert.equal(await sort.isVisible(),false);
    await openColumn(2);await panel.getByLabel('筛选条件').selectOption('equals');await panel.getByLabel('比较值').fill('二');await apply();
    assert.deepEqual(await rows(),['1','3']);assert.equal(await page.evaluate(()=>window.edits),0);
    assert.ok(await page.evaluate(()=>JSON.stringify(book.getContent())===JSON.stringify(base)));
    console.log('PASS compound column filters, frozen header, read-only and sheet isolation, multi-key full row sorting, associations, undo and unsafe ranges');
  }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
