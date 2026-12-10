const {chooseSheetCommand,filterRows}=require('./sheet-menu-actions.cjs');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs/promises');
const { chromium } = require('playwright');
const gridBox = require('./sheet-grid-box.cjs');

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1850, height: 800 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const origin = 'http://sheets.test';
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (url.pathname === '/') return route.fulfill({
        contentType:'text/html',
        body:'<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/styles-v2.css"><link rel="stylesheet" href="/mac-interface.css"><link rel="stylesheet" href="/document-office.css"><body class="ui-a-theme"><dialog id="documentOfficeEditor" open><div id="root" style="height:720px"></div></dialog>'
      });
      return route.fulfill({path:path.join(__dirname,'..',url.pathname)});
    });
    await page.goto(origin);
    await page.evaluate(async () => {
      const { createSpreadsheetEditor } = await import('/document-spreadsheet.js');
      window.mountSheet = async options => {
        window.controller?.destroy();
        window.controller = await createSpreadsheetEditor({
          root:document.querySelector('#root'),onChange:()=>{window.edits++;},...options
        });
      };
      window.edits=0;await window.mountSheet({});
    });
    const cell = key => page.locator('[role=gridcell][data-address="'+key+'"]');
    const grid = page.getByRole('grid');
    const formula = page.getByRole('textbox',{name:'单元格内容或公式'});
    const entry = async (key,text) => {await cell(key).click();await formula.fill(text);await formula.press('Enter');};
    const menuButton=page.getByRole('button',{name:'菜单',exact:true});
    const menuGroups=page.getByRole('menu',{name:'工作表菜单',exact:true});
    await cell('C2').dblclick();
    await page.getByRole('textbox',{name:'编辑 C2'}).fill('草稿');
    await page.evaluate(()=>controller.setMode('read'));
    assert.equal(await grid.getAttribute('aria-readonly'),'true');
    assert.equal(await formula.inputValue(),'草稿');
    assert.equal(await cell('C2').getAttribute('aria-selected'),'true');
    await grid.press('Delete');await grid.press('Control+z');await grid.press('F2');
    assert.equal(await page.locator('.sheet-cell-input').count(),0);
    assert.equal(await cell('C2').innerText(),'草稿');
    await page.evaluate(()=>controller.setMode('edit'));
    await grid.press('Control+z');
    assert.equal(await cell('C2').innerText(),'');
    await formula.fill('=2+3');
    await page.evaluate(()=>controller.setMode('read'));
    assert.equal(await cell('C2').innerText(),'5');
    await page.evaluate(()=>controller.setMode('edit'));
    await grid.press('Control+z');
    assert.equal(await cell('C2').innerText(),'');
    async function menuGroup(label) {
      await menuButton.click();
      await menuGroups.getByRole('menuitem',{name:label,exact:true}).click();
      return page.getByRole('menu',{name:label+'命令',exact:true});
    }
    await menuButton.press('ArrowDown');
    assert.equal(await page.evaluate(()=>document.activeElement.textContent),'表格');
    for(let i=0;i<3;i++)await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowRight');
    assert.equal(await page.evaluate(()=>document.activeElement.textContent),'加粗');
    await page.keyboard.press('ArrowLeft');await page.keyboard.press('Escape');
    assert.equal(await menuGroups.isVisible(),false);assert.ok(await menuButton.evaluate(n=>n===document.activeElement));
    await menuButton.click();await menuButton.click();
    assert.equal(await menuGroups.isVisible(),false,'clicking the trigger twice closes its menu');
    await menuButton.click();await cell('E6').click();
    assert.equal(await menuGroups.isVisible(),false,'outside click dismisses the menu');
    await cell('B2').click();await grid.press('Shift+ArrowDown');
    const formats=await menuGroup('格式');
    await formats.getByRole('menuitemcheckbox',{name:'加粗'}).click();
    assert.equal(await cell('B2').evaluate(n=>n.style.fontWeight),'700');
    assert.equal(await cell('B3').evaluate(n=>n.style.fontWeight),'700');
    const editing=await menuGroup('编辑');
    await editing.getByRole('menuitem',{name:'撤销',exact:true}).click();
    assert.equal(await cell('B3').evaluate(n=>n.style.fontWeight),'');
    const dataMenu=await menuGroup('数据');await dataMenu.getByRole('menuitem',{name:'筛选行'}).click();
    assert.equal(await page.evaluate(()=>document.activeElement.getAttribute('aria-label')),'筛选行');
    const view=await menuGroup('查看');
    const gridlines=view.getByRole('menuitemcheckbox',{name:'网格线'}),highlight=view.getByRole('menuitemcheckbox',{name:'高亮所在行列'});
    assert.equal(await gridlines.getAttribute('aria-checked'),'true');assert.equal(await highlight.getAttribute('aria-checked'),'false');
    await gridlines.click();await highlight.click();
    assert.deepEqual(await page.evaluate(()=>controller.getViewOptions()),{gridlines:false,highlightRowColumn:true});
    await gridlines.click();await highlight.click();await page.keyboard.press('Escape');
    const pasted = '名称\t金额\t税额\n商品一\t12\t=B2*0.1\n商品二\t20\t=B3*0.1\n合计\t=SUM(B2:B3)\t=ROUND(SUM(C2:C3),2)';
    await cell('A1').click();
    await grid.evaluate((node,text) => {
      const data=new DataTransfer();data.setData('text/plain',text);
      node.dispatchEvent(new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData:data}));
    },pasted);
    assert.equal(await cell('B4').innerText(),'32');
    assert.equal(await cell('C4').innerText(),'3.2');
    await entry('B2','15');
    assert.equal(await cell('C2').innerText(),'1.5');
    await page.getByRole('button',{name:'撤销',exact:true}).click();
    assert.equal(await cell('B2').innerText(),'12');
    await page.getByRole('button',{name:'重做',exact:true}).click();
    assert.equal(await cell('B4').innerText(),'35');

    await cell('C2').click();await grid.press('Shift+ArrowDown');
    await page.getByLabel('单元格格式').selectOption('0.00');
    assert.equal(await cell('C2').innerText(),'1.50');assert.equal(await cell('C3').innerText(),'2.00');
    await cell('C2').click();
    await grid.evaluate(node=>{
      window.testCopyData=new DataTransfer();
      node.dispatchEvent(new ClipboardEvent('copy',{bubbles:true,cancelable:true,clipboardData:window.testCopyData}));
    });
    await cell('D2').click();
    await grid.evaluate(node=>node.dispatchEvent(new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData:window.testCopyData})));
    assert.equal(await formula.inputValue(),'=C2*0.1');
    await page.getByRole('button',{name:'撤销',exact:true}).click();
    assert.equal(await cell('D2').innerText(),'');

    await cell('B2').click();
    await chooseSheetCommand(page,'插入','在上方插入行');
    assert.equal(await cell('B3').innerText(),'15');
    assert.equal(await cell('B5').innerText(),'35');
    await chooseSheetCommand(page,'编辑','删除选中行');
    assert.equal(await cell('B2').innerText(),'15');
    await chooseSheetCommand(page,'插入','在左侧插入列');
    assert.equal(await cell('C2').innerText(),'15');assert.equal(await cell('C4').innerText(),'35');
    await chooseSheetCommand(page,'编辑','删除选中列');
    await filterRows(page,'商品二');assert.equal(await cell('A2').count(),0);assert.equal(await cell('A3').innerText(),'商品二');
    await filterRows(page,'');
    await cell('B2').click(); await grid.press('Shift+ArrowDown');
    await page.getByLabel('排序',{exact:true}).selectOption('desc');
    assert.equal(await cell('A2').innerText(),'商品二');assert.equal(await cell('C2').innerText(),'2.00');
    await page.getByRole('button',{name:'新建工作表'}).click();
    await entry('A1',"'0008");
    await entry('B1','=Sheet1!B4*2');
    assert.equal(await cell('B1').innerText(),'70');
    await cell('A2').dblclick();
    const inline=page.getByRole('textbox',{name:'编辑 A2'});
    await inline.fill('处理中');
    assert.equal(await page.evaluate(()=>controller.getContent().sheets[controller.getContent().order[1]].cells.A2.v),'处理中');
    assert.equal(await inline.isVisible(),true,'autosave must preserve the editing caret');
    await inline.press('Enter');await entry('C1','2026-11-25');
    const renameTab=async()=>{
      await page.getByRole('tab',{selected:true}).click({button:'right'});
      await page.getByRole('menuitem',{name:'重命名',exact:true}).click();
    };
    await renameTab();
    const prompt=page.getByRole('textbox',{name:'工作表名称'});
    await prompt.fill('汇总');await prompt.press('Enter');
    await page.getByRole('tab',{name:'汇总'}).waitFor();
    await page.getByRole('tab',{name:'Sheet1'}).click();
    await renameTab();
    await prompt.fill('销售');await prompt.press('Enter');
    await page.getByRole('tab',{name:'销售'}).waitFor();
    await page.getByRole('tab',{name:'汇总'}).click();
    assert.equal(await cell('B1').innerText(),'70');
    const toolbar=page.getByRole('toolbar');
    const dimensions=()=>toolbar.evaluate(element=>{
      const y=[...element.querySelectorAll('button,select,[type=search]')].filter(n=>n.offsetWidth).map(n=>n.getBoundingClientRect().top);
      return {maxOffset:Math.max(...y)-Math.min(...y),height:element.getBoundingClientRect().height};
    });
    const deskTools=await dimensions();
    assert.ok(deskTools.maxOffset>=28 && deskTools.maxOffset<=30 && deskTools.height===58,'desktop toolbar has two 24px rows, separated by 4px, within 58px');
    const tabsBox=await page.getByRole('tablist').boundingBox(),toolbarBox=await toolbar.boundingBox();
    assert.ok(tabsBox.y+tabsBox.height<=toolbarBox.y+1,'sheet tabs precede the toolbar');
    await page.setViewportSize({width:480,height:800});
    assert.ok((await dimensions()).height<74,'narrow toolbar scrolls horizontally');
    await page.setViewportSize({width:1850,height:800});
    await cell('A1').click();await grid.press('Shift+ArrowRight');
    await page.getByRole('button',{name:'加粗',exact:true}).click();
    await grid.press('Control+i');
    await page.getByLabel('字体',{exact:true}).selectOption('Arial');
    await page.getByLabel('字号').selectOption('14');
    for(const [name,color] of [['文字颜色','#8651bd'],['填充颜色','#f8ebba']]){
      await page.getByRole('button',{name:'选择'+name,exact:true}).click();
      const palette=page.getByRole('dialog',{name:name+'色板',exact:true});
      await palette.getByRole('button',{name:'更多颜色'}).click();
      const hex=page.getByRole('textbox',{name:'HEX 颜色'});
      await hex.fill(color);await hex.press('Enter');await hex.press('Escape');
      await palette.getByRole('button',{name:'更多颜色'}).press('Escape');
      assert.equal(await palette.isVisible(),false);
    }
    await page.getByRole('button',{name:'水平居中',exact:true}).click();
    for(const key of ['A1','B1'])assert.deepEqual(await cell(key).evaluate(n=>[n.style.fontWeight,n.style.fontStyle,n.style.color,n.style.backgroundColor,n.style.textAlign]),
      ['700','italic','rgb(134, 81, 189)','rgb(248, 235, 186)','center']);
    await cell('A1').click();await page.getByRole('button',{name:'格式刷',exact:true}).click();
    await cell('B4').click();assert.equal(await cell('B4').evaluate(n=>n.style.fontSize),'14pt');
    await entry('B4','样式工具');assert.equal(await cell('B4').evaluate(n=>n.style.fontFamily),'Arial');
    await page.getByRole('button',{name:'清除格式',exact:true}).click();
    assert.equal(await cell('B4').innerText(),'样式工具');assert.equal(await cell('B4').evaluate(n=>n.style.fontWeight),'');
    await grid.press('Control+z');assert.equal(await cell('B4').evaluate(n=>n.style.fontWeight),'700');
    await entry('A6','跨组项目时间与计划的完整记录，需要在调整后的表格中连续阅读。'.repeat(3));
    await cell('A6').click();await page.getByRole('button',{name:'自动换行'}).click();
    assert.ok(await cell('A6').evaluate(n=>n.clientHeight>56&&n.scrollHeight<=n.clientHeight+1));
    async function size(axis,pixels){
      await chooseSheetCommand(page,'格式',axis==='row-height'?'设置行高':'设置列宽');
      const dialog=page.getByRole('dialog',{name:axis==='row-height'?'设置行高':'设置列宽'});
      await dialog.getByRole('textbox').fill(String(pixels));await dialog.getByRole('button',{name:'应用',exact:true}).click();
      await page.locator('[data-mac-sheet-dialog=prompt]').waitFor({state:'detached'});
    }
    await size('column-width',168);assert.equal(Math.round((await gridBox(grid,'[data-address=A6]')).width),168);
    await size('row-height',188);assert.equal(Math.round((await gridBox(grid,'[data-address=A6]')).height),188);
    await entry('A7','合并标题');await cell('A7').click();await grid.press('Shift+ArrowRight');await grid.press('Shift+ArrowDown');
    await page.getByLabel('合并单元格').selectOption('merge');assert.equal(await cell('B8').count(),0);
    assert.equal(await cell('A7').getAttribute('aria-rowspan'),'2');
    await page.getByLabel('合并单元格').selectOption('split');assert.equal(await cell('B8').count(),1);
    await grid.press('Control+z');assert.equal(await cell('B8').count(),0);
    const conditionButton=page.getByRole('button',{name:'条件格式',exact:true});
    const conditionPanel=page.getByRole('region',{name:'条件格式规则'});
    const colorAt=key=>cell(key).evaluate(node=>node.style.backgroundColor);
    async function rule(from,rows,operator,value,color){
      await cell(from).click();
      for(let i=1;i<rows;i++)await grid.press('Shift+ArrowDown');
      await conditionButton.click();
      await conditionPanel.locator('[data-condition-mode]').selectOption(operator);
      await conditionPanel.locator('[data-condition-value]').fill(value);
      await conditionPanel.locator('[data-condition-color]').selectOption(color);
      await conditionPanel.getByRole('button',{name:'添加规则'}).click();
      await conditionPanel.getByRole('button',{name:'关闭条件格式'}).click();
    }
    await entry('D2','通过');await entry('D3','待定');
    await rule('D2',2,'equal','通过','green');
    assert.equal(await colorAt('D2'),'rgb(217, 241, 225)');assert.equal(await colorAt('D3'),'');
    await entry('D3','通过');assert.equal(await colorAt('D3'),'rgb(217, 241, 225)');
    await entry('E2','10');await entry('E3','30');await entry('E4','40');
    await cell('E2').click();await grid.press('Shift+ArrowDown');
    assert.equal(await page.getByLabel('选区统计').innerText(),'计数 2 · 求和 40 · 平均值 20');
    await rule('E2',3,'greaterThan','20','red');
    assert.equal(await colorAt('E2'),'');assert.equal(await colorAt('E3'),'rgb(251, 225, 227)');
    await cell('E3').click();await conditionButton.click();
    await conditionPanel.getByRole('button',{name:'移除'}).click();
    await conditionPanel.getByRole('button',{name:'关闭条件格式'}).click();
    assert.equal(await colorAt('E3'),'');assert.equal(await colorAt('E4'),'rgb(251, 225, 227)');
    const searchResult=await page.evaluate(()=>{
      const matches=controller.findMatches('商品',{}), wrongCase=controller.findMatches('sum',{caseSensitive:true});
      const unchanged=controller.findMatches('商品',{wholeCell:true});
      controller.revealMatch(matches[0]);
      const replaced=controller.replaceMatches(matches,'商品','产品',{}), stale=controller.replaceMatches(matches,'商品','失效',{});
      return {matches:matches.length,wrongCase:wrongCase.length,whole:unchanged.length,replaced,stale};
    });
    assert.deepEqual(searchResult,{matches:2,wrongCase:0,whole:0,replaced:2,stale:0});
    await cell('A2').click();await grid.press('Control+z');assert.match(await cell('A2').innerText(),/商品/);
    await page.getByRole('tab',{name:'汇总'}).click();
    const output=await page.evaluate(async()=>{
      const firstFile=await controller.exportFile();
      // The second save starts solely with the exported XLSX, as for a new upload.
      const originalZip=XLSX.CFB.read(new Uint8Array(await firstFile.arrayBuffer()),{type:'array'});
      const sheetPath='xl/worksheets/sheet2.xml';
      const xml=new DOMParser().parseFromString(new TextDecoder().decode(XLSX.CFB.find(originalZip,'/'+sheetPath).content),'application/xml');
      const importedBar=new DOMParser().parseFromString('<conditionalFormatting xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" sqref="F2:F9"><cfRule type="dataBar" priority="18"><dataBar><cfvo type="min"/><cfvo type="max"/><color rgb="FF638EC6"/></dataBar></cfRule></conditionalFormatting>','application/xml');
      const existing=xml.getElementsByTagNameNS('*','conditionalFormatting')[0];
      if(!existing)throw Error('Exported worksheet has no conditional formatting');
      existing.after(xml.importNode(importedBar.documentElement,true));
      const source=XLSX.CFB.find(originalZip,'/'+sheetPath);
      source.content=new TextEncoder().encode(new XMLSerializer().serializeToString(xml));source.size=source.content.length;
      await mountSheet({blob:new Blob([XLSX.CFB.write(originalZip,{type:'array',fileType:'zip'})])});
      const imported=controller.getContent();
      imported.sheets[imported.order[1]].cells.A1.v='0008';
      controller.setContent(imported);
      const blob=await controller.exportFile();
      const buffer=new Uint8Array(await blob.arrayBuffer());
      const finalZip=XLSX.CFB.read(buffer,{type:'array'});
      const finalXML=new DOMParser().parseFromString(new TextDecoder().decode(XLSX.CFB.find(finalZip,'/'+sheetPath).content),'application/xml');
      const advanced=finalXML.querySelector('cfRule[type=dataBar]');
      const parsed=XLSX.read(buffer,{type:'array',cellNF:true});
      await mountSheet({blob,readOnly:true});
      controller.setMode('edit');
      assertReadOnly();
      function assertReadOnly(){if(!controller.isReading())throw Error('只读账号不能切换到编辑模式');}
      return {bytes:Array.from(buffer),names:parsed.SheetNames,number:parsed.Sheets['销售'].B4.v,
        preservedBar:[advanced?.parentElement.getAttribute('sqref'),advanced?.querySelector('color')?.getAttribute('rgb')],
        fx:parsed.Sheets['汇总'].B1.f, format:parsed.Sheets['销售'].C2.z,date:parsed.Sheets['汇总'].C1.z};
    });
    assert.deepEqual(output.names,['销售','汇总']);assert.equal(output.number,35);assert.equal(output.fx,"'销售'!B4*2");
    assert.equal(output.format,'0.00');assert.equal(output.date,'yyyy-mm-dd');
    assert.deepEqual(output.preservedBar,['F2:F9','FF638EC6']);
    assert.equal(await cell('B4').innerText(),'35');await page.getByRole('tab',{name:'汇总'}).click();assert.equal(await cell('A1').innerText(),'0008');
    assert.deepEqual(await cell('A1').evaluate(n=>[n.style.fontWeight,n.style.fontStyle,n.style.color,n.style.backgroundColor,n.style.textAlign]),
      ['700','italic','rgb(134, 81, 189)','rgb(248, 235, 186)','center']);
    assert.equal(await cell('B8').count(),0);
    assert.equal(await colorAt('D2'),'rgb(217, 241, 225)');assert.equal(await colorAt('E3'),'');assert.equal(await colorAt('E4'),'rgb(251, 225, 227)');
    assert.equal(Math.round((await gridBox(grid,'[data-address=A6]')).height),188);
    assert.equal(await page.getByRole('button',{name:'新建工作表'}).count(),0);
    await cell('B1').click();await grid.press('Delete');assert.equal(await cell('B1').innerText(),'70');
    assert.equal(await formula.getAttribute('readonly'),'');
    const readView=await menuGroup('查看');
    assert.deepEqual(await menuGroups.getByRole('menuitem').allTextContents(),['表格','编辑','数据','查看','帮助']);
    assert.equal(await readView.getByRole('menuitem',{name:'冻结首行和首列'}).count(),0);
    await readView.getByRole('menuitemcheckbox',{name:'高亮所在行列'}).click();
    assert.ok(await page.evaluate(()=>controller.getViewOptions().highlightRowColumn));
    await page.keyboard.press('Escape');
    if(process.argv[2]) await fs.writeFile(process.argv[2],Buffer.from(output.bytes));
    const merge=await page.evaluate(async()=>{
      const {mergeSpreadsheetContent}=await import('/document-spreadsheet.js');
      const base=controller.getContent();const local=structuredClone(base), remote=structuredClone(base);
      const id=base.order[0];local.sheets[id].cells.A2.v='个人编辑';remote.sheets[id].cells.A3.v='协作编辑';
      const merged=mergeSpreadsheetContent(base,local,remote);
      remote.sheets[id].cells.A2.v='同一单元格';
      return {mine:merged.content.sheets[id].cells.A2.v,theirs:merged.content.sheets[id].cells.A3.v,
        differentCells:merged.conflict,sameCell:mergeSpreadsheetContent(base,local,remote).conflict};
    });
    assert.deepEqual(merge,{mine:'个人编辑',theirs:'协作编辑',differentCells:false,sameCell:true});
    assert.deepEqual(errors,[]);console.log('Native spreadsheet: editing, formulas, clipboard, sort, filtering, history, XLSX round trip, read-only and cell merge passed.');
  } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});

