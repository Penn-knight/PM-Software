const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const JSZip = require('jszip');
const {chromium} = require('playwright');

(async()=>{
  const browser=await chromium.launch({channel:process.env.BROWSER_CHANNEL || 'chrome',headless:true});
  try {
    const page=await browser.newPage(), errors=[];
    page.on('pageerror',err=>errors.push(err.message));
    const root=path.resolve(__dirname,'..');
    const styles=(await fs.readFile(path.join(root,'index.html'),'utf8'))
      .match(/<link\b[^>]*rel="stylesheet"[^>]*>/g).join('\n');
    await page.route('http://base.test/**',route=>{
      const {pathname}=new URL(route.request().url());
      if(pathname==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8">'+styles+
        '<body class="ui-a-theme"><main><article contenteditable="true"></article></main></body>'});
      return route.fulfill({path:path.join(root,pathname)});
    });
    await page.goto('http://base.test/');
    await page.evaluate(async()=>{
      const api=await import('/document-word-base.js'),page=document.querySelector('article'),signal=new AbortController().signal;
      api.mountBaseBlocks({page,signal,changed:()=>{}});
      for(const view of api.baseEntries){
        const button=document.createElement('button');button.textContent=view;document.querySelector('main').append(button);
        button.onclick=async()=>{
          const block=await api.createBaseBlock(view,{page,signal});
          if(block){block.dataset.blockId='test-'+page.children.length;page.append(block);}
        };
      }
      window.reopen=()=>page.replaceChildren(...[...page.children].map(api.sanitizeBaseBlock));
    });
    const add=name=>page.locator('main > button').filter({hasText:new RegExp('^'+name+'$')}).click();
    const blocks=page.locator('article > div[data-word-base]'),owner=blocks.nth(0),dialog=page.locator('dialog[open]');
    const ok=()=>dialog.getByRole('button',{name:'确定',exact:true}).click();
    async function checkMenuItem(item){
      assert.deepEqual(await item.evaluate(el=>{
        const style=getComputedStyle(el);
        return [el.offsetHeight,style.fontSize,style.paddingLeft,style.paddingRight];
      }),[32,'14px','10px','10px']);
    }
    async function viewOption(block,name){
      await block.locator('.base-view-picker > summary').click();
      const option=block.getByRole('button',{name,exact:true});
      await checkMenuItem(option);
      await option.click();
    }
    async function appendRecord(block){
      await block.getByRole('button',{name:'添加记录',exact:true}).click();
      await block.getByRole('button',{name:/打开第 \d+ 条记录/}).last().click();
    }
    await add('表格');
    assert.deepEqual(await owner.locator('th > span').allTextContents(),['文本','文本 2','单选']);
    assert.equal(await owner.locator('tbody tr').count(),3);
    assert.equal(await owner.locator('.base-record-count').innerText(),'3 条记录');
    assert.deepEqual(await owner.evaluate(block=>['header','thead tr','tbody tr','tfoot tr','footer'].map(selector=>Math.round(block.querySelector(selector).getBoundingClientRect().height))),[36,36,32,32,32]);
    const boundaries=await owner.evaluate(block=>[...block.querySelectorAll('thead th')].map(th=>th.getBoundingClientRect().left-block.getBoundingClientRect().left));
    assert.ok([0,59,315,495,675].every((x,i)=>Math.abs(boundaries[i]-x)<=1));
    assert.equal(await page.evaluate(async()=>{
      const {sanitizeBaseBlock}=await import('/document-word-base.js');
      const old=document.createElement('div');
      old.dataset.wordBase=JSON.stringify({view:'表格',title:'旧排期',fields:[{id:'version',name:'版本'}],rows:[{id:'r1',title:'上线',status:'进行中',start:'2026-10-02',end:'2026-10-04',values:{version:'1.0'}}]});
      const table=sanitizeBaseBlock(old);
      return table.querySelector('tbody').rows.length===1 && table.querySelector('[data-field-id=end]').textContent==='2026-10-04' && table.querySelector('[data-field-id=version]').textContent==='1.0';
    }),true);
    await owner.getByRole('checkbox',{name:'选择全部记录'}).click();
    assert.equal(await owner.locator('.base-record-count').innerText(),'已选 3 条记录');
    await owner.getByRole('checkbox',{name:'选择全部记录'}).click();
    await viewOption(owner,'重命名数据表');
    await dialog.getByLabel('数据表名称').fill('项目排期');await ok();
    await owner.getByRole('button',{name:'添加字段'}).click();await dialog.getByLabel('字段名称').fill('版本');await ok();
    await appendRecord(owner);
    await dialog.getByLabel('文本',{exact:true}).fill('验收');await dialog.getByLabel('单选').selectOption('进行中');
    await dialog.getByLabel('开始日期').fill('2026-11-01');await dialog.getByLabel('结束日期').fill('2026-11-03');
    await dialog.getByLabel('版本').fill('1.2');await ok();
    await appendRecord(owner);
    await dialog.getByLabel('文本',{exact:true}).fill('发布');
    await dialog.getByLabel('开始日期').fill('2026-11-05');await dialog.getByLabel('结束日期').fill('2026-11-05');await ok();
    for(const name of ['看板','甘特图','画册']) {
      await viewOption(owner,name);
      await owner.locator('.base-grid-content[data-view="'+name+'"]').getByRole('button',{name:/验收/}).first().waitFor();
      if(name==='看板'){
        const completed=owner.locator('[data-base-group="已完成"]');
        await owner.getByRole('button',{name:/验收/}).dragTo(completed);
        await completed.getByRole('button',{name:/验收/}).waitFor();
        assert.equal(JSON.parse(await owner.getAttribute('data-word-base')).rows.find(row=>row.title==='验收').status,'已完成');
      }
      if(name==='甘特图'){
        const bars=owner.locator('.base-axis > button');
        const intervals=await bars.evaluateAll(items=>items.map(bar=>[parseFloat(bar.style.left),parseFloat(bar.style.width)]));
        const expected=[[6,3],[10,1]];
        assert.ok(intervals.every((range,i)=>range.every((fraction,j)=>Math.abs(fraction*13/100-expected[i][j])<.001)));
      }
    }
    await add('关联已有多维表格');
    await dialog.getByLabel('本文档的数据表').selectOption('test-0');await ok();
    const linked=blocks.nth(1);
    await linked.getByRole('cell',{name:'验收',exact:true}).dblclick();
    await dialog.getByLabel('文本',{exact:true}).fill('联调');await ok();
    await owner.getByRole('button',{name:/联调/}).waitFor();
    await page.evaluate(()=>window.reopen());
    await linked.getByRole('cell',{name:'联调',exact:true}).waitFor();
    await add('关联已有多维表格');
    await dialog.getByLabel('多维表格链接').fill('https://invalid.test/foo');await ok();
    await dialog.getByRole('alert').getByText(/请输入/).waitFor();
    await dialog.getByLabel('多维表格链接').fill('https://example.feishu.cn/base/abc123');await ok();
    assert.equal(await blocks.nth(2).getByRole('link').getAttribute('href'),'https://example.feishu.cn/base/abc123');
    const bytes=await page.evaluate(async()=>{
      const {exportDocumentDocx}=await import('/document-docx-export.js');
      const blob=await exportDocumentDocx({html:document.querySelector('article').innerHTML,comments:[{id:'note',blockId:'test-0',author:'测试人员',text:'请核对排期'}]});
      const {importDocumentDocx}=await import('/document-docx-import.js');
      const imported=document.createElement('template');imported.innerHTML=(await importDocumentDocx(blob)).html;
      if (!imported.content.querySelector('table') || !imported.content.textContent.includes('联调') || imported.content.querySelector('button,[data-word-base],[data-base-action]')) throw Error('DOCX 未还原为普通数据表');
      return Array.from(new Uint8Array(await blob.arrayBuffer()));
    });
    const zip=await JSZip.loadAsync(bytes),xml=await zip.file('word/document.xml').async('string');
    assert.match(xml,/<w:tbl>/);assert.match(xml,/联调/);assert.match(xml,/commentRangeStart/);assert.doesNotMatch(xml,/添加记录/);
    await page.locator('article').evaluate(el=>el.contentEditable='false');
    await linked.getByRole('cell',{name:'联调',exact:true}).dblclick();assert.equal(await dialog.count(),0);
    const original=await linked.getAttribute('data-word-base');
    await viewOption(linked,'看板');
    await linked.locator('.base-grid-content[data-view="看板"]').waitFor();assert.equal(await linked.getAttribute('data-word-base'),original);
    const sourceBefore=await owner.getAttribute('data-word-base');
    await linked.getByRole('button',{name:/联调/}).dragTo(linked.locator('[data-base-group="未开始"]'));
    assert.equal(await owner.getAttribute('data-word-base'),sourceBefore);
    await page.evaluate(()=>{window.removedSource=document.querySelector('article').firstElementChild;window.removedSource.remove();});
    await page.getByText('关联的数据表不在此文档中').waitFor();
    assert.equal(await page.locator('article [data-base-action=add]').count(),0);
    await page.evaluate(()=>document.querySelector('article').prepend(window.removedSource));
    await linked.getByRole('cell',{name:'联调',exact:true}).waitFor();
    await page.evaluate(async()=>{
      document.body.innerHTML='<main id="office" style="height:90vh"></main>';
      const {createWordEditor}=await import('/document-word.js');
      window.editor=await createWordEditor({root:document.querySelector('#office'),content:{html:'<p><br></p>'},onChange:()=>{},teamContext:{
        projectID:1,accountID:1,request:async()=>({members:[{user_id:1}],users:[{id:1,display_name:'文档成员'}]}),
      }});
    });
    const article=page.locator('.word-page');
    async function insert(group,name){
      const line=article.locator(':scope > p').last();
      await line.click();await line.hover();
      await page.getByRole('button',{name:'插入内容块'}).click();
      await page.locator('.word-add-panel [data-group="'+group+'"][aria-label="'+name+'"]').click();
    }
    await insert('多维表格','表格');await article.locator('[data-word-base]').waitFor();
    const editorBases=article.locator(':scope > [data-word-base]'),editorOwner=editorBases.first();
    if(process.env.WORD_BASE_SCREENSHOT)await editorOwner.screenshot({path:process.env.WORD_BASE_SCREENSHOT});
    await appendRecord(editorOwner);
    await dialog.getByLabel('文本',{exact:true}).fill('撤销验收');await ok();
    await editorOwner.getByRole('cell',{name:'撤销验收'}).waitFor();
    await insert('多维表格','关联已有多维表格');
    await dialog.getByLabel('本文档的数据表').selectOption(await editorOwner.getAttribute('data-block-id'));await ok();
    const editorLinked=editorBases.nth(1);
    await editorLinked.getByRole('button',{name:'打开第 4 条记录'}).click();
    await dialog.getByRole('button',{name:'删除记录'}).click();
    await editorLinked.getByRole('cell',{name:'撤销验收'}).waitFor({state:'detached'});
    assert.equal(await article.getByRole('cell',{name:'撤销验收'}).count(),0);
    await article.press('Control+z');
    await editorOwner.getByRole('cell',{name:'撤销验收'}).waitFor();
    await editorLinked.getByRole('cell',{name:'撤销验收'}).waitFor();
    await article.press('Control+y');
    await editorLinked.getByRole('cell',{name:'撤销验收'}).waitFor({state:'detached'});
    assert.equal(await editorOwner.getByRole('cell',{name:'撤销验收'}).count(),0);
    await insert('多维表格','看板');
    const newBoard=editorBases.nth(2);
    assert.deepEqual(await newBoard.locator('[data-base-group]').evaluateAll(items=>items.map(item=>[item.dataset.baseGroup,item.querySelectorAll('button[data-row-id]').length])),[['未开始',3],['进行中',0],['已完成',0]]);
    assert.deepEqual(await newBoard.locator('button[data-row-id]').allTextContents(),['任务 1','任务 2','任务 3']);
    const inProgress=newBoard.locator('[data-base-group="进行中"]');
    await inProgress.getByRole('button',{name:'在进行中末尾添加记录'}).click();
    assert.equal(await dialog.getByLabel('单选').inputValue(),'进行中');
    await dialog.getByLabel('文本',{exact:true}).fill('从看板添加');await ok();
    await inProgress.getByRole('button',{name:'从看板添加'}).waitFor();
    await inProgress.getByLabel('进行中分组选项').click();await inProgress.getByRole('button',{name:'收起分组'}).click();
    await inProgress.getByRole('button',{name:'从看板添加'}).waitFor({state:'hidden'});
    await inProgress.getByLabel('进行中分组选项').click();await inProgress.getByRole('button',{name:'展开分组'}).click();
    await inProgress.getByRole('button',{name:'从看板添加'}).waitFor();
    await insert('多维表格','甘特图');
    const gantt=editorBases.nth(3),chart=gantt.locator('.base-grid-content');
    const schedule=JSON.parse(await gantt.getAttribute('data-word-base')).rows;
    assert.equal(schedule.length,6);
    assert.deepEqual(schedule.filter(row=>row.title).map(row=>[row.title,(Date.parse(row.end)-Date.parse(row.start))/86400000]),[['任务 1',3],['任务 2',3],['任务 3',3]]);
    assert.equal(await chart.locator('.base-gantt-ticks > span').count(),13);
    assert.equal(await chart.locator('.base-axis .base-today').count(),6);
    await gantt.getByLabel('甘特图设置').click();
    const hideToday=gantt.getByRole('button',{name:'隐藏今日线'});
    await checkMenuItem(hideToday);
    await hideToday.click();
    assert.equal(await chart.locator('.base-today').count(),0);
    await gantt.getByLabel('甘特图设置').click();await gantt.getByRole('button',{name:'显示今日线'}).click();
    const firstWeek=await chart.getAttribute('data-from');
    await gantt.getByRole('button',{name:'下一时间段'}).click();
    assert.notEqual(await chart.getAttribute('data-from'),firstWeek);
    await gantt.getByRole('button',{name:'定位到今天'}).click();
    assert.equal(await chart.getAttribute('data-from'),firstWeek);
    await gantt.getByRole('button',{name:'周',exact:true}).click();
    assert.equal(await chart.locator('.base-gantt-ticks > span').count(),7);
    await gantt.getByRole('button',{name:'季',exact:true}).click();
    assert.equal(await chart.locator('.base-gantt-ticks > span').count(),13);
    await gantt.getByRole('button',{name:'年',exact:true}).click();
    assert.equal(await chart.locator('.base-gantt-ticks > span').count(),12);
    await gantt.getByRole('button',{name:'收起任务名'}).click();
    await gantt.getByRole('button',{name:'展开任务名'}).waitFor();
    await gantt.getByRole('button',{name:'添加记录',exact:true}).click();
    assert.equal(await chart.locator('.base-timeline-row').count(),7);
    await insert('多维表格','画册');
    const gallery=editorBases.nth(4),cards=gallery.locator('.base-gallery-card');
    assert.deepEqual(await cards.allTextContents(),['卡片 1','卡片 2','卡片 3']);
    const cardBox=await cards.first().boundingBox();assert.equal(cardBox.width,256);assert.equal(cardBox.height,216);
    await gallery.getByLabel('排序',{exact:true}).click();
    await gallery.getByRole('button',{name:'标题降序'}).click();
    assert.deepEqual(await cards.allTextContents(),['卡片 3','卡片 2','卡片 1']);
    await gallery.getByLabel('筛选',{exact:true}).click();
    await gallery.getByRole('button',{name:'已完成',exact:true}).click();assert.equal(await cards.count(),0);
    await gallery.getByLabel('筛选',{exact:true}).click();
    await gallery.getByRole('button',{name:'全部记录',exact:true}).click();
    await gallery.getByLabel('设置',{exact:true}).click();await gallery.getByRole('button',{name:'隐藏封面'}).click();
    assert.equal(await gallery.locator('.base-gallery-cover').count(),0);
    await gallery.getByRole('button',{name:'打开画册'}).click();
    assert.equal(await gallery.evaluate(el=>el===document.fullscreenElement || el.classList.contains('base-expanded')),true);
    await gallery.getByRole('button',{name:'打开画册'}).click();
    await insert('团队协作','人员');
    await dialog.getByRole('button',{name:'文档成员'}).click();await article.getByRole('button',{name:'人员：文档成员'}).waitFor();
    const attached=await page.evaluate(()=>{const model=editor.getContent();editor.setContent(model);return model.html;});
    assert.match(attached,/data-word-base=/);assert.match(attached,/data-word-team=/);
    await article.getByRole('button',{name:'人员：文档成员'}).waitFor();
    assert.deepEqual(await cards.allTextContents(),['卡片 3','卡片 2','卡片 1']);
    assert.equal(await gallery.locator('.base-gallery-cover').count(),0);
    assert.deepEqual(errors,[]);
    await page.evaluate(()=>{
      const source=document.createElement('div');source.dataset.blockId='statistics';
      source.dataset.wordBase=JSON.stringify({view:'表格',schema:2,title:'统计',fields:[{id:'text2',name:'文本 2'}],
        rows:['重复','重复','','不同'].map((title,index)=>({id:'row'+index,title,status:index===1?'已完成':'',values:{text2:index%2===0?'另列':''}}))});
      editor.setContent({html:source.outerHTML,comments:[]});
    });
    const grid=editorBases.first(),tools=grid.locator('.base-table-tools');
    const summary=column=>grid.locator('.base-statistic[data-column="'+column+'"]');
    const stat=async(column,choice)=>{
      await summary(column).click();
      const menu=page.getByRole('menu',{name:'统计方式',exact:true});
      assert.equal(await menu.evaluate(el=>el.offsetWidth),180);
      assert.deepEqual(await menu.getByRole('menuitemradio').allTextContents(),['不展示','记录总数','未填写','已填写','唯一值','未填写占比','已填写占比','唯一值占比']);
      const option=menu.getByRole('menuitemradio',{name:choice,exact:true});
      await checkMenuItem(option);
      await option.click();
      return summary(column).locator('span').textContent();
    };
    await page.mouse.move(0,0);await page.locator('main').evaluate(el=>document.activeElement.blur());
    assert.equal(await tools.evaluate(el=>getComputedStyle(el).opacity),'0');
    await grid.hover();assert.equal(await tools.evaluate(el=>getComputedStyle(el).opacity),'1');
    assert.equal(await stat('title','未填写'),'未填写 1');
    assert.equal(await stat('title','已填写'),'已填写 3');
    assert.equal(await stat('title','唯一值'),'唯一值 2');
    assert.equal(await stat('title','未填写占比'),'未填写占比 25%');
    assert.equal(await stat('title','已填写占比'),'已填写占比 75%');
    assert.equal(await stat('text2','唯一值占比'),'唯一值占比 25%');
    assert.equal(await stat('status','不展示'),'');
    await page.evaluate(()=>editor.setContent(editor.getContent()));
    assert.equal(await summary('text2').innerText(),'唯一值占比 25%');
    assert.equal(await summary('title').innerText(),'已填写占比 75%');
    await tools.getByLabel('筛选',{exact:true}).click();await tools.getByRole('button',{name:'未开始',exact:true}).click();
    assert.equal(await summary('text2').innerText(),'唯一值占比 0%');
    await tools.getByLabel('筛选',{exact:true}).click();await tools.getByRole('button',{name:'全部记录',exact:true}).click();
    await tools.getByLabel('字段设置').click();await tools.getByRole('button',{name:'文本 2',exact:true}).click();
    assert.equal(await summary('text2').count(),0);
    await tools.getByLabel('字段设置').click();await tools.getByRole('button',{name:'文本 2',exact:true}).click();
    assert.equal(await summary('text2').innerText(),'唯一值占比 25%');
    await tools.getByLabel('分组',{exact:true}).click();await tools.getByRole('button',{name:'单选',exact:true}).click();
    assert.deepEqual(await grid.locator('.base-table-group').allTextContents(),['未填写','已完成']);
    await tools.getByLabel('行高',{exact:true}).click();await tools.getByRole('button',{name:'中等',exact:true}).click();
    assert.equal(await grid.locator('td[data-field-id=title]').first().evaluate(el=>el.offsetHeight),48);
    await tools.getByLabel('设置',{exact:true}).click();await tools.getByRole('button',{name:'隐藏网格线'}).click();
    assert.equal(await grid.locator('table.base-hide-grid').count(),1);
    await tools.getByLabel('批注',{exact:true}).click();
    const composer=page.getByRole('article',{name:'添加评论',exact:true});
    assert.equal(await composer.getAttribute('data-block-id'),await grid.getAttribute('data-block-id'));
    await composer.getByRole('textbox',{name:'批注内容'}).fill('核对统计结果');
    await composer.getByRole('button',{name:'取消',exact:true}).click();
    await composer.waitFor({state:'detached'});
    assert.equal(await page.evaluate(()=>editor.getContent().comments.length),0);
    const before=await page.evaluate(()=>editor.getContent().html);
    await page.evaluate(()=>editor.setReadingMode(true));
    assert.equal(await stat('title','记录总数'),'4 条记录');
    assert.equal(await page.evaluate(()=>editor.getContent().html),before);
    console.log('PASS record editing, deletion/undo/redo, board drag-and-drop, date ranges, linked sources, DOCX round-trip and read-only mode.');
  }finally{await browser.close();}
})().catch(err=>{console.error(err);process.exitCode=1;});
