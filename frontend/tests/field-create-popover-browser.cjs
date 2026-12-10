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
    await page.goto('http://layout.test/',{waitUntil:'domcontentloaded'});
    if (target === 'bug') await page.evaluate(() => { document.body.dataset.accountTheme = 'apricot'; });
    await page.locator(target==='task'?'#taskFieldConfigButton':'#bugColumnMenuButton').click();
    await page.locator(`#${target}FieldConfigAddButton`).click();
    const picker=page.locator('#fieldLayoutPicker'),form=page.locator('.field-create-popover');
    const search = picker.getByRole('searchbox', {name:'搜索字段'});
    assert(await search.evaluate(el => el === document.activeElement));
    await search.fill('ID');
    await search.evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)));
    assert.deepEqual(await search.evaluate(el => {
      const style = getComputedStyle(el);
      return [style.outlineStyle, style.boxShadow, el.selectionStart];
    }), ['none','none',2]);
    await search.fill('');
    if (target === 'bug') {
      assert.equal(await search.evaluate(el => getComputedStyle(el).borderTopColor), 'rgb(199, 199, 205)');
      await picker.locator('.field-layout-dialog').screenshot({path:'.cache/bug-field-search-focus.png', caret:'initial'});
    }
    await picker.locator('[data-create]').click();
    assert.equal(await form.locator('[name=type]').inputValue(),'text');
    assert.deepEqual(await form.locator('footer button').allTextContents(),['取消','创建字段']);
    await form.locator('[name=title]').fill('仅创建字段');
    assert.equal(await form.locator('[name=description]').count(),0);
    await page.screenshot({path:`.cache/${target}-new-field-popover.png`});
    await form.locator('[data-create-only]').click();await form.waitFor({state:'detached'});
    const only=fields.find(f=>f.title==='仅创建字段');
    assert.equal(only.description || '', '');
    assert.equal(await picker.locator(`input[data-key="custom:${only.field_id}"]`).isChecked(),false);
    await picker.locator('[data-create]').click();
    await form.locator('[name=title]').fill('选项字段');
    await form.locator('[data-type-toggle]').click();
    assert.deepEqual(await form.locator('[data-field-type]').allTextContents(),['单行文本','多行文本','单选下拉','多选下拉','单选框','人名','日期','数值型']);
    await page.screenshot({path:`.cache/${target}-field-types.png`});
    await form.locator('[data-field-type=single-select]').click();
    await form.locator('[data-task-custom-field-option-input="0"]').fill('第一批');
    await form.locator('[data-task-custom-field-option-input="1"]').fill('第一批');
    await form.locator('[data-create-only]').click();
    assert.equal(await form.locator('[role=status]').innerText(),'请填写选项内容，选项不能为空或重复。');
    await form.locator('[data-task-custom-field-option-input="1"]').fill('第二批');
    await form.locator('[data-add-option]').click();
    await form.locator('[data-task-custom-field-option-remove="2"]').click();
    await form.locator('.task-custom-field-option-drag').first().press('ArrowDown');
    await form.locator('.task-custom-field-option-drag').last().press('ArrowUp');
    await form.locator('[data-task-custom-field-option-color="0"]').click();
    await page.getByRole('menuitemradio',{name:'蓝色',exact:true}).click();
    await page.screenshot({path:`.cache/${target}-field-option-rows.png`});
    await form.locator('[data-create-only]').click();await form.waitFor({state:'detached'});
    const applied=fields.find(f=>f.title==='选项字段');
    assert.deepEqual(applied.options,['第一批','第二批']);
    assert.equal(applied.description || '', '');
    assert.equal(await picker.locator(`input[data-key="custom:${applied.field_id}"]`).isChecked(),false);
    await picker.locator(`input[data-key="custom:${applied.field_id}"]`).check();
    const added=[];
    for(const type of ['multiline','radio','multi-select']) {
      await picker.locator('[data-create]').click();
      await form.locator('[name=title]').fill('新增类型'+type);
      await form.locator('[data-type-toggle]').click();
      await form.locator(`[data-field-type=${type}]`).click();
      if(type!=='multiline') {
        await form.locator('[data-task-custom-field-option-input="0"]').fill('甲');
        await form.locator('[data-task-custom-field-option-input="1"]').fill('乙');
      }
      await form.locator('[data-create-only]').click();await form.waitFor({state:'detached'});
      const record=fields.find(f=>f.title==='新增类型'+type); assert.equal(record.field_type,type); added.push(record);
    }
    await picker.locator('[data-save]').click();
    await page.locator(`#${target}Table thead`).getByText('选项字段',{exact:true}).waitFor();
    await page.reload({waitUntil:'domcontentloaded'});
    await page.locator(`[data-${target}-detail-trigger]`).first().press('Enter');
    await page.locator(`#${target}DetailDrawer .bug-detail-side`).hover();
    await page.locator(`[data-detail-field-config="${target}"]`).click();
    await picker.locator(`input[data-key="custom:${applied.field_id}"]`).check();
    for(const record of added) await picker.locator(`input[data-key="custom:${record.field_id}"]`).check();
    await picker.locator('[data-save]').click();
    assert.equal(await page.locator(`[data-detail-custom-input="${applied.field_id}"]`).getAttribute('title'),'选项字段');
    const selectedField=page.locator(`[data-detail-custom-input="${applied.field_id}"]`);
    const selectedTrigger=selectedField.locator('..').locator('.compact-dropdown__trigger');
    await selectedTrigger.click();
    const menu=page.locator('.compact-dropdown__menu:visible');
    assert.deepEqual(await menu.locator('.compact-dropdown__option-label').evaluateAll(nodes=>nodes.map(node=>getComputedStyle(node).backgroundColor)),['rgba(0, 0, 0, 0)','rgb(77, 131, 212)','rgb(136, 147, 165)']);
    await menu.locator('[data-value="第一批"]').click();
    await page.waitForFunction(id=>{const node=document.querySelector(`[data-detail-custom-input="${id}"]`);return node && !node.disabled && node.value==='第一批';},applied.field_id);
    assert.equal(await selectedTrigger.locator('.compact-dropdown__trigger-label').evaluate(node=>getComputedStyle(node).backgroundColor),'rgb(77, 131, 212)');
    for(const record of added) {
      const input=page.locator(`[data-detail-custom-input="${record.field_id}"]`);
      if(record.field_type==='multiline') { await input.fill('第一行\n第二行'); await input.dispatchEvent('change'); await page.waitForFunction(({id})=>[...document.querySelectorAll(`[data-detail-custom-input="${id}"]`)].length>0 && [...document.querySelectorAll(`[data-detail-custom-input="${id}"]`)].every(input=>!input.disabled),{id:record.field_id}); assert.equal(item.custom_fields[record.field_id],'第一行\n第二行'); }
      else if(record.field_type==='multi-select') {
        await input.selectOption(['甲','乙'],{force:true});
        await page.waitForFunction(id=>{const node=document.querySelector(`[data-detail-custom-input="${id}"]`);return node && !node.disabled && node.selectedOptions.length===2;},record.field_id);
        assert.deepEqual(await input.locator('..').locator('.compact-dropdown__selected-tag').evaluateAll(nodes=>nodes.map(node=>getComputedStyle(node).backgroundColor)),['rgb(136, 147, 165)','rgb(136, 147, 165)']);
      }
      else { await input.nth(1).check(); await page.waitForFunction(({id})=>[...document.querySelectorAll(`[data-detail-custom-input="${id}"]`)].length>0 && [...document.querySelectorAll(`[data-detail-custom-input="${id}"]`)].every(input=>!input.disabled),{id:record.field_id}); assert.deepEqual(item.custom_fields[record.field_id],record.field_type==='checkbox'?['乙']:'乙'); }
    }
    await page.reload({waitUntil:'domcontentloaded'});
    await page.locator(`[data-${target}-detail-trigger]`).first().press('Enter');
    await page.locator(`#${target}DetailDrawer.is-open`).waitFor();
    await page.screenshot({path:`.cache/${target}-new-field-detail.png`});
    for(const record of added) { const input=page.locator(`[data-detail-custom-input="${record.field_id}"]`); if(record.field_type==='multiline') assert.equal(await input.inputValue(),'第一行\n第二行'); else if(record.field_type==='multi-select') assert.equal(await input.locator('..').locator('.compact-dropdown__selected-tag').count(),2); else assert.equal(await input.nth(1).isChecked(),true); }
    assert.equal(await selectedTrigger.locator('.compact-dropdown__trigger-label').evaluate(node=>getComputedStyle(node).backgroundColor),'rgb(77, 131, 212)');
    assert.deepEqual(errors,[]);console.log(`PASS ${target}: eight types without checkbox, shared option rows/colors/reordering, new type values, detail/menu backgrounds and reload`);
    await page.close();
  }} finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});
