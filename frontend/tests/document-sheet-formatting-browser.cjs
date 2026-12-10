const {filterRows}=require('./sheet-menu-actions.cjs');
const assert=require('node:assert/strict');
const path=require('node:path');
const {chromium}=require('playwright');

(async()=>{
  const browser=await chromium.launch({channel:'msedge',headless:true});
  try{
    const page=await browser.newPage({viewport:{width:1530,height:780}});
    const origin='http://sheet-format.test';
    await page.route('**/*',route=>{
      const u=new URL(route.request().url());
      if(u.origin!==origin)return route.abort();
      if(u.pathname==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset=utf-8><main style="height:720px"></main>'});
      return route.fulfill({path:path.join(__dirname,'..',u.pathname)});
    });
    await page.goto(origin);
    await page.evaluate(async()=>{
      const {createSpreadsheetEditor}=await import('/document-spreadsheet.js');
      window.openSheet=async options=>{
        window.editor?.destroy();window.writes=0;
        window.editor=await createSpreadsheetEditor({root:document.querySelector('main'),onChange:()=>writes++,...options});
      };
      await openSheet({});
      const book=editor.getContent(),sheet=book.sheets[book.order[0]];
      sheet.cells={
        A1:{t:'n',v:1234.125,z:'[$¥-804]#,##0.00'},
        B1:{t:'n',v:0.125,z:'0.0%;[Red](0.0%);"-";@'},
        C1:{t:'n',v:44900,z:'yyyy-mm-dd'},D1:{t:'n',v:0.125,z:'# ?/?'},
        A2:{t:'s',v:'保留'},A3:{t:'s',v:'隐藏'},A4:{t:'s',v:'保留'},
        E1:{t:'n',v:11,style:{border:{top:{style:'dashed',color:'#348834'},left:{style:'thin',color:'#223344'}}}},
        E2:{t:'n',v:0.25},F2:{t:'n',f:'1/2',v:0.5},G2:{t:'n',v:44900.5}
      };
      sheet.merges=[{s:{r:4,c:0},e:{r:5,c:1}}];
      editor.setContent(book);
      window.save=()=>editor.exportFile();
      window.values=()=>{const b=editor.getContent();return b.sheets[b.order[0]].cells;};
      window.xmlOf=async(blob,addr)=>{
        const zip=XLSX.CFB.read(new Uint8Array(await blob.arrayBuffer()),{type:'array'});
        const part=p=>new DOMParser().parseFromString(new TextDecoder().decode(XLSX.CFB.find(zip,'/'+p).content),'application/xml');
        const styles=part('xl/styles.xml'), item=part('xl/worksheets/sheet1.xml').querySelector('c[r="'+addr+'"]');
        if(!item)return null;
        const xf=styles.querySelector('cellXfs').children[Number(item.getAttribute('s'))||0];
        const border=styles.querySelector('borders').children[Number(xf.getAttribute('borderId'))||0];
        return Object.fromEntries(Array.from(border.children,x=>[x.localName,{style:x.getAttribute('style'),color:x.firstElementChild?.getAttribute('rgb')}]));
      };
      // Reopen the seed as an ordinary XLSX so subsequent edits exercise imported XFs.
      const blob=await save();await openSheet({blob});
    });
    const grid=page.getByRole('grid'), cell=key=>grid.locator('[data-address="'+key+'"]');
    const select=async(key,keys=[])=>{await cell(key).click();for(const k of keys)await grid.press('Shift+Arrow'+k);};
    const button=name=>page.getByRole('button',{name,exact:true});
    const border=async(name,customize)=>{
      await button('单元格边框').click();
      const panel=page.getByRole('dialog',{name:'单元格边框'});
      if(customize)await customize(panel);
      await panel.getByRole('button',{name,exact:true}).click();
    };
    const stroke=(key,side)=>cell(key).evaluate((n,s)=>{
      const css=getComputedStyle(n);
      return [css.getPropertyValue('border-'+s+'-style'),css.getPropertyValue('border-'+s+'-color')];
    },side);
    assert.deepEqual(await stroke('E1','top'),['dashed','rgb(52, 136, 52)']);
    await select('A1',['Right','Right','Right']);
    await button('增加小数位数').click();
    const formats=()=>page.evaluate(()=>['A1','B1','C1','D1'].map(k=>values()[k].z));
    assert.deepEqual(await formats(),['[$¥-804]#,##0.000','0.00%;[Red](0.00%);"-";@','yyyy-mm-dd','# ?/?']);
    await button('减少小数位数').click();
    assert.deepEqual(await formats(),['[$¥-804]#,##0.00','0.0%;[Red](0.0%);"-";@','yyyy-mm-dd','# ?/?']);
    await select('E2',['Right']);
    await button('百分比').click();await button('增加小数位数').click();
    assert.equal(await cell('E2').innerText(),'25.0%');
    assert.equal(await cell('F2').innerText(),'50.0%');
    await button('人民币格式').click();await button('减少小数位数').click();
    assert.match(await cell('E2').innerText(),/¥0\.3/);
    assert.equal(await page.evaluate(()=>values().F2.f),'1/2');
    await select('G2');
    const formatsMenu=page.getByLabel('单元格格式');
    for(const [format,expected] of [['[$$-409]#,##0.00',/^\$44,900\.50$/],['0.00E+00',/4\.49E\+04/],['yyyy/mm/dd',/^2022\/12\/05$/],
      ['hh:mm:ss',/^12:00:00$/],['yyyy-mm-dd hh:mm:ss',/^2022-12-05 12:00:00$/]]){
      await formatsMenu.selectOption(format);
      assert.match(await cell('G2').innerText(),expected);
    }
    const input=page.getByLabel('单元格内容或公式');
    assert.equal(await input.inputValue(),'2022-12-05 12:00:00');
    await input.fill('2026/11/27 15:12:09');await input.press('Enter');
    assert.equal(await cell('G2').innerText(),'2026-11-27 15:12:09');
    await select('G2');
    await formatsMenu.selectOption({label:'自定义格式…'});
    const prompt=page.getByRole('dialog',{name:'自定义数字格式'});
    await prompt.getByRole('textbox').fill('0.00"未闭合');await prompt.getByRole('button',{name:'应用'}).click();
    assert.equal(await prompt.isVisible(),true);
    await prompt.getByText('请补全引号、方括号或转义字符').waitFor();
    await prompt.getByRole('textbox').fill('#,##0.000" 件"');await prompt.getByRole('button',{name:'应用'}).click();
    await cell('G2').filter({hasText:/ 件$/}).waitFor();
    await select('E1');
    await border('右边框',async panel=>{
      await panel.getByLabel('边框线型').selectOption('double');
      await panel.getByLabel('边框颜色').fill('#cc3355');
    });
    assert.deepEqual(await stroke('E1','top'),['dashed','rgb(52, 136, 52)']);
    assert.deepEqual(await stroke('E1','right'),['double','rgb(204, 51, 85)']);
    await page.evaluate(()=>editor.setViewOption('gridlines',false));
    assert.deepEqual(await stroke('E1','right'),['double','rgb(204, 51, 85)']);
    let x=await page.evaluate(async()=>xmlOf(await save(),'E1'));
    assert.equal(x.top.style,'dashed');assert.equal(x.left.color,'FF223344');assert.equal(x.right.color,'FFCC3355');
    await select('A2',['Right','Down']);await border('内部边框');
    assert.equal(await page.evaluate(()=>values().A2.style.border.right.style),'double');
    assert.equal(await page.evaluate(()=>values().B3.style.border.right),undefined);
    await border('外侧边框');
    assert.equal(await page.evaluate(()=>values().B3.style.border.right.style),'double');
    await button('撤销').click();
    assert.equal(await page.evaluate(()=>values().B3.style.border.right),undefined);
    await border('清除边框');
    x=await page.evaluate(async()=>xmlOf(await save(),'A2'));assert.ok(!x.right.style);
    await select('A5');await border('所有边框');
    assert.deepEqual(await stroke('A5','right'),['double','rgb(204, 51, 85)']);
    x=await page.evaluate(async()=>xmlOf(await save(),'B6'));assert.equal(x.bottom.style,'double');assert.equal(x.right.style,'double');
    await filterRows(page,'保留');
    await select('C2',['Down']);await border('所有边框');
    const filtered=await page.evaluate(()=>[values().C2,values().C3,values().C4].map(x=>!!x?.style?.border));
    assert.deepEqual(filtered,[true,false,true]);
    await filterRows(page,'');
    await page.evaluate(async()=>{window.file=await save();await openSheet({blob:file,readOnly:true});});
    assert.deepEqual(await stroke('A5','bottom'),['double','rgb(204, 51, 85)']);
    assert.deepEqual(await stroke('E1','right'),['double','rgb(204, 51, 85)']);
    assert.deepEqual(await stroke('E1','top'),['dashed','rgb(52, 136, 52)']);
    assert.equal(await button('单元格边框').count(),0);
    assert.equal(await button('增加小数位数').count(),0);
    assert.equal(await page.evaluate(()=>values().E2.z),'[$¥-804]#,##0.0');
    assert.equal(await page.evaluate(()=>values().G2.z),'#,##0.000" 件"');
    console.log('PASS editable native borders, merged and filtered ranges, undo, currency and percent precision, XLSX styles and read-only reopen');
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
