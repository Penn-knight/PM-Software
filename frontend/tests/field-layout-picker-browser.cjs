const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const {chromium} = require('playwright');
(async () => {
  const browser = await chromium.launch({channel:'chrome',headless:true,timeout:15000});
  try { for (const target of ['task','bug']) {
    const page = await browser.newPage({viewport:{width:1500,height:950}});
    const errors=[]; page.on('pageerror', e=>errors.push(e.message));
    const user={id:1,username:'owner',company_role:'admin'};
    const grants={'field:manage':true,'field:update':true,'field:reorder':true};
    const item={id:101,title:'字段布局验证',project_id:1,status:'new',priority:'P2',severity:'major',assignee_id:1,created_by:1,custom_fields:{release:'第一批'}};
    const fields=[{field_id:'release',title:'发布批次',field_type:'text',options:[]}];
    let creates=0,writes=0;
    await page.addInitScript(({target,user})=>{localStorage.setItem('token','fixture');localStorage.setItem('user',JSON.stringify(user));localStorage.setItem('activeProjectId','1');localStorage.setItem('activeView',target==='task'?'tasks':'bugs');},{target,user});
    await page.route('https://**',r=>r.abort());
    await page.route('http://layout.test/**',async r=>{
      const u=new URL(r.request().url()), p=u.pathname;
      if(p.startsWith('/api/')) {
        let data={user,token:'fixture',projects:[{id:1,name:'测试项目',owner_id:1,permission_actor_id:1,effective_permissions:grants}],users:[user],members:[user],permissions:[],matrix:{version:1,grants:{}},effective_permissions:grants,tasks:[item],bugs:[item],task_lists:[],task_groups:[],task_custom_fields:fields,field_configurations:[],versions:[],modules:[],notifications:[],activity_logs:[],test_cases:[],test_runs:[]};
        if(p.endsWith('/task-custom-fields')&&r.request().method()==='POST'){creates++;const f=r.request().postDataJSON();fields.push(f);data={task_custom_field:f};}
        if(p===`/api/v1/${target==='task'?'tasks':'bugs'}/101`||p===`/api/v1/${target==='task'?'tasks':'bugs'}/101/fields`){if(r.request().method()==='PATCH'){writes++;Object.assign(item,r.request().postDataJSON());}data={[target]:item,comments:[],attachments:[],subtasks:[]};}
        return r.fulfill({json:data});
      }
      const file=path.join(process.cwd(),'frontend',p==='/'?'index.html':p);
      return r.fulfill({body:fs.readFileSync(file),contentType:({'.html':'text/html','.js':'application/javascript','.mjs':'application/javascript','.css':'text/css','.svg':'image/svg+xml'})[path.extname(file)]||'text/plain'});
    });
    await page.goto('http://layout.test/',{waitUntil:'networkidle'});
    const openDetail=async()=>{await page.locator(`[data-${target}-detail-trigger]`).first().press('Enter');await page.locator(`#${target}DetailDrawer.is-open`).waitFor();await page.locator(`[data-detail-field-config="${target}"]`).waitFor({state:"attached"});};
    const openPicker=async()=>{await page.locator(`#${target}DetailDrawer .bug-detail-side`).hover();await page.locator(`[data-detail-field-config="${target}"]`).click();await page.locator('#fieldLayoutPicker').waitFor();};
    const picker=page.locator('#fieldLayoutPicker');
    async function checkText(locator, size, weight, lineHeight = size * 1.5 + 'px') {
      const actual = await locator.evaluate(element => {
        const style = getComputedStyle(element);
        return [style.fontFamily === getComputedStyle(document.body).fontFamily, style.fontSize, style.fontWeight, style.lineHeight];
      });
      assert.deepEqual(actual, [true, size + 'px', String(weight), lineHeight]);
    }
    async function checkFieldTypography() {
      await checkText(picker.locator('#fieldLayoutTitle'), 18, 600);
      const styles = await picker.locator('.field-layout-grid label > span, .field-layout-selected li > span').evaluateAll(labels =>
        labels.map(label => {
          const style = getComputedStyle(label);
          return [style.fontFamily, style.fontSize, style.fontWeight, style.lineHeight];
        })
      );
      assert(styles.length > 1);
      assert.equal(styles[0][1], '14px');
      for (const style of styles) assert.deepEqual(style, styles[0]);
    }
    async function dragField(from, to, edge, expectedMarker) {
      const before = await picker.locator('li').evaluateAll(rows=>rows.map(row=>row.dataset.key));
      const marker = await picker.evaluate((root,{from,to,edge})=>{
        const row = key => [...root.querySelectorAll('li')].find(el=>el.dataset.key===key);
        window.fieldDragData = new DataTransfer();
        row(from).dispatchEvent(new DragEvent('dragstart',{bubbles:true,cancelable:true,dataTransfer:window.fieldDragData}));
        const rect=row(to).getBoundingClientRect();
        row(to).dispatchEvent(new DragEvent('dragover',{bubbles:true,cancelable:true,dataTransfer:window.fieldDragData,clientY:edge==='before'?rect.top+2:rect.bottom-2}));
        const indicator=root.querySelector('.is-drop-before, .is-drop-after');
        return indicator ? [indicator.dataset.key,indicator.classList.contains('is-drop-before')?'before':'after'] : null;
      },{from,to,edge});
      assert.deepEqual(marker,expectedMarker || [to,edge]);
      await page.screenshot({path:`.cache/${target}-field-drop-guide.png`});
      await picker.evaluate((root,{to,edge})=>{
        const row=[...root.querySelectorAll('li')].find(el=>el.dataset.key===to),rect=row.getBoundingClientRect();
        row.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:window.fieldDragData,clientY:edge==='before'?rect.top+2:rect.bottom-2}));
      },{to,edge});
      assert.equal(await picker.locator('.is-drop-before, .is-drop-after, .is-dragging').count(),0);
      const after=await picker.locator('li').evaluateAll(rows=>rows.map(row=>row.dataset.key));
      const markerKey=(expectedMarker || [to,edge])[0], markerEdge=(expectedMarker || [to,edge])[1];
      assert.equal(after.indexOf(from),after.indexOf(markerKey)+(markerEdge==='before'?-1:1));
      assert.equal(after.length,before.length);
    }
    await openDetail();
    const recordTitle = target === 'task' ? '.task-detail-title-button' : '.bug-detail-title';
    await checkText(page.locator(`#${target}DetailDrawer ${recordTitle}`), 20, 600);
    await openPicker();
    await checkFieldTypography();
    const lastKey=await picker.locator('li').last().getAttribute('data-key');
    await dragField('priority',lastKey,'after');
    await dragField('priority','status','before');
    // Canceling a drag removes its guide without changing the draft order.
    const draftOrder=await picker.locator('li').evaluateAll(rows=>rows.map(row=>row.dataset.key));
    await picker.evaluate(root=>{
      const rows=root.querySelectorAll('li'),dataTransfer=new DataTransfer();
      rows[0].dispatchEvent(new DragEvent('dragstart',{bubbles:true,cancelable:true,dataTransfer}));
      rows[2].dispatchEvent(new DragEvent('dragover',{bubbles:true,cancelable:true,dataTransfer,clientY:rows[2].getBoundingClientRect().bottom-2}));
      rows[0].dispatchEvent(new DragEvent('dragend',{bubbles:true,dataTransfer}));
    });
    assert.equal(await picker.locator('.is-drop-before, .is-drop-after, .is-dragging').count(),0);
    assert.deepEqual(await picker.locator('li').evaluateAll(rows=>rows.map(row=>row.dataset.key)),draftOrder);

    assert.equal(await picker.locator('#fieldLayoutTitle').innerText(),'设置详情字段');
    await picker.locator('input[data-key="priority"]').uncheck();
    await picker.getByRole('button',{name:'取消',exact:true}).click();
    assert.equal(await page.locator(`#${target}DetailDrawer .bug-detail-side`).getByText('优先级',{exact:true}).count(),1);
    await openPicker();
    await picker.locator('input[data-key="priority"]').uncheck();
    await picker.locator('input[type=search]').fill('发布');
    await picker.locator('input[data-key="custom:release"]').check();
    await picker.locator('input[type=search]').fill('');
    await picker.locator('li[data-key="custom:release"] .field-layout-drag').focus();
    await page.keyboard.press('ArrowUp');
    await page.screenshot({path:`.cache/${target}-detail-field-layout.png`});
    await picker.locator('[data-save]').click();
    await picker.waitFor({state:'detached'});
    const side=page.locator(`#${target}DetailDrawer .bug-detail-side`);
    assert.equal(await side.getByText('优先级',{exact:true}).count(),0);
    await side.locator('[data-detail-custom-input="release"]').fill('第二批');
    await side.locator('[data-detail-custom-input="release"]').press('Tab');
    await page.waitForFunction(()=>document.querySelector('[data-detail-custom-input="release"]')?.value==='第二批');
    await page.waitForTimeout(300);assert.equal(item.custom_fields.release,'第二批');assert.equal(writes,1);
    await page.locator(`[data-${target}-detail-close]`).click();
    const toolbar=page.locator(target==='task'?'#taskFieldConfigButton':'#bugColumnMenuButton');
    await toolbar.click();await page.locator(`#${target}FieldConfigAddButton`).click();
    assert.equal(await picker.locator('#fieldLayoutTitle').innerText(),'设置列表字段');
    await checkFieldTypography();
    if(target==='task') await dragField('priority','task-id','before',['title','before']);
    else await dragField('priority','number','before');
    assert.equal(await picker.locator('input[data-key="priority"]').isChecked(),true,'detail selection must not change table');
    await picker.locator('[data-create]').click();
    await checkText(page.locator('.field-create-popover > label').first(), 14, 500);
    await checkText(page.locator('.field-create-popover [name=title]'), 14, 400, 'normal');
    await page.locator('.field-create-popover [name=title]').fill('新建验收字段');
    await page.locator('.field-create-popover [data-create-only]').click();
    await page.locator('.field-create-popover').waitFor({state:'detached'});
    await picker.waitFor({state:'visible'});
    assert.equal(creates,1);
    await picker.locator('label').filter({hasText:'新建验收字段'}).locator('input').check();
    assert.equal(await picker.getByText('新建验收字段',{exact:true}).count(),2);
    await page.screenshot({path:`.cache/${target}-list-field-layout.png`});
    await picker.locator('[data-save]').click();
    await page.locator(`#${target}Table thead`).getByText('新建验收字段',{exact:true}).waitFor();
    await page.reload({waitUntil:'networkidle'});await openDetail();
    assert.equal(await page.locator(`#${target}DetailDrawer .bug-detail-side`).getByText('优先级',{exact:true}).count(),0);
    assert.equal(await page.locator(`[data-detail-custom-input="release"]`).inputValue(),'第二批');
    assert.deepEqual(errors,[]);console.log(`PASS ${target}: detail selection, cancel, keyboard ordering, custom value save, list isolation, create unchanged and persistence`);
    await page.close();
  }} finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});
