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
    const fields=[{field_id:'release',title:'发布批次',field_type:'single-select',options:['第一批','第二批']}];
    let creates=0,writes=0, systemWrites=0, rejectEdit=false;
    const configuration={project_id:1,target,field_key:'priority',field_type:'single-select',version:1,options:[{id:'P2',label:'中',color:'blue',position:0,active:true}]};
    await page.addInitScript(({target,user})=>{localStorage.setItem('token','fixture');localStorage.setItem('user',JSON.stringify(user));localStorage.setItem('activeProjectId','1');localStorage.setItem('activeView',target==='task'?'tasks':'bugs');},{target,user});
    await page.route('https://**',r=>r.abort());
    await page.route('http://layout.test/**',async r=>{
      const u=new URL(r.request().url()), p=u.pathname;
      if(p.startsWith('/api/')) {
        let data={user,token:'fixture',projects:[{id:1,name:'测试项目',owner_id:1,permission_actor_id:1,effective_permissions:grants}],users:[user],members:[user],permissions:[],matrix:{version:1,grants:{}},effective_permissions:grants,tasks:[item],bugs:[item],task_lists:[],task_groups:[],task_custom_fields:fields,field_configurations:[configuration],versions:[],modules:[],notifications:[],activity_logs:[],test_cases:[],test_runs:[]};
        if(p.endsWith('/field-configurations/'+target+'/priority') && r.request().method()==='PATCH') { const body=r.request().postDataJSON(); assert.equal(body.expected_version,configuration.version); systemWrites++; Object.assign(configuration,{version:configuration.version+1,options:body.options}); return r.fulfill({json:{field_configuration:configuration}}); }
        if(/task-custom-fields\/[^/]+$/.test(p)) {
          const id=decodeURIComponent(p.split('/').pop()),field=fields.find(f=>f.field_id===id);
          if(r.request().method()==='PATCH') {if(rejectEdit){rejectEdit=false;return r.fulfill({status:500,json:{error:{message:'模拟保存失败'}}});} Object.assign(field,r.request().postDataJSON());return r.fulfill({json:{task_custom_field:field}});}
          if(r.request().method()==='DELETE') {fields.splice(fields.indexOf(field),1);return r.fulfill({json:{}});}
        }
        if(p.endsWith('/task-custom-fields')&&r.request().method()==='POST'){creates++;const f=r.request().postDataJSON();fields.push(f);data={task_custom_field:f};}
        if(p===`/api/v1/${target==='task'?'tasks':'bugs'}/101`||p===`/api/v1/${target==='task'?'tasks':'bugs'}/101/fields`){if(r.request().method()==='PATCH'){writes++;Object.assign(item,r.request().postDataJSON());}data={[target]:item,comments:[],attachments:[],subtasks:[]};}
        return r.fulfill({json:data});
      }
      const file=path.join(process.cwd(),'frontend',p==='/'?'index.html':p);
      return r.fulfill({body:fs.readFileSync(file),contentType:({'.html':'text/html','.js':'application/javascript','.mjs':'application/javascript','.css':'text/css','.svg':'image/svg+xml'})[path.extname(file)]||'text/plain'});
    });
    await page.goto('http://layout.test/',{waitUntil:'domcontentloaded'});
    const toolbar=page.locator(target==='task'?'#taskFieldConfigButton':'#bugColumnMenuButton');
    await toolbar.click();await page.locator(`#${target}FieldConfigAddButton`).click();
    const picker=page.locator('#fieldLayoutPicker');
    await picker.locator('[data-manage]').click();
    assert.equal(await picker.locator('#fieldLayoutTitle').innerText(),'字段设置');
    const typography = cell => {
      const style = getComputedStyle(cell);
      return [style.fontSize, style.fontWeight];
    };
    const listHeading = await page.locator('#'+target+'Table thead th:visible').first().evaluate(typography);
    for (const heading of await picker.getByRole('columnheader').all()) {
      assert.deepEqual(await heading.evaluate(typography), listHeading);
    }
    if (target === 'bug') {
      const editVersion = picker.locator('tr[data-field-key="version"] [data-field-action=edit]');
      const versionEditor = page.getByRole('dialog', {name:'编辑字段'});
      await editVersion.click();
      for (const [index, name, color] of [[0,'1.7.0.0','蓝色'], [1,'1.7.0.1','绿色']]) {
        await versionEditor.locator('[data-add-option]').click();
        await versionEditor.locator(`[data-task-custom-field-option-input="${index}"]`).fill(name);
        await versionEditor.locator(`[data-task-custom-field-option-color="${index}"]`).click();
        await page.getByRole('menuitemradio', {name:color, exact:true}).click();
      }
      await versionEditor.getByRole('button', {name:'保存字段'}).click();
      await versionEditor.waitFor({state:'detached'});
      for (const reload of [false, true]) {
        if (reload) {
          await page.reload();
          await toolbar.click();
          await page.locator('#bugFieldConfigAddButton').click();
          await picker.locator('[data-manage]').click();
        }
        await editVersion.click();
        await versionEditor.waitFor();
        const colors = await versionEditor.locator('[data-task-custom-field-option-color]').evaluateAll(
          dots => dots.map(dot => getComputedStyle(dot).backgroundColor)
        );
        assert.deepEqual(colors, ['rgb(77, 131, 212)', 'rgb(40, 155, 112)']);
        await versionEditor.getByRole('button', {name:'取消'}).click();
      }
    }
    assert.deepEqual((await picker.locator('th').allTextContents()).slice(1),['字段类型','系统字段','操作']);
    const custom=picker.locator('tr[data-field-key="custom:release"]');
    assert.equal(await custom.locator('td').nth(2).innerText(),'否');
    assert.equal(await picker.locator('[data-field-action=apply]').count(),0);
    await custom.locator('[data-field-action=edit]').click();
    const editor=page.locator('.field-create-popover.is-editing');
    await editor.waitFor();
    assert.equal(await picker.isVisible(),true);
    assert.equal(await page.locator('#taskCustomFieldModal').count(),0);
    assert.equal(await page.locator('.task-field-edit-layer').count(),0);
    assert.deepEqual(await editor.locator('footer button').allTextContents(),['取消','保存字段']);
    assert.equal(await editor.locator('[name=title]').inputValue(),'发布批次');
    assert.equal(await editor.locator('[data-task-custom-field-option-input="0"]').inputValue(),'第一批');
    await page.screenshot({path:`.cache/${target}-direct-field-edit.png`});
    await editor.locator('[name=title]').fill('取消不保存');
    await editor.locator('[data-cancel]').click(); await editor.waitFor({state:'detached'});
    assert.equal(fields[0].title,'发布批次');
    await custom.locator('[data-field-action=edit]').click();
    await editor.locator('[name=title]').fill('发布批次调整');
    await editor.locator('[data-task-custom-field-option-input="1"]').fill('第二批调整');
    rejectEdit=true;
    await editor.locator('[data-create-only]').click();
    await editor.locator('[role=status]:not([hidden])').waitFor();
    assert.equal(await editor.locator('[name=title]').inputValue(),'发布批次调整');
    assert.equal(fields[0].title,'发布批次');
    await editor.locator('[data-create-only]').click(); await editor.waitFor({state:'detached'});
    assert.deepEqual(fields[0].options,['第一批','第二批调整']);
    await picker.waitFor({state:'visible'});
    assert.equal(await custom.locator('td').first().innerText(),'发布批次调整');
    assert.equal(await picker.locator('[data-field-action=copy]').count(),0);
    assert.equal(await picker.locator('[data-manage]').isVisible(),false);
    await picker.locator('[data-create]').click();
    await page.locator('.field-create-popover [name=title]').fill('删除验证字段');
    await page.locator('.field-create-popover [data-create-only]').click();
    await page.locator('.field-create-popover').waitFor({state:'detached'});
    await picker.waitFor({state:'visible'});
    assert.equal(creates,1);
    const copy=picker.locator('tr').filter({hasText:'删除验证字段'});
    assert.equal(await copy.count(),1);
    await copy.locator('[data-field-action=delete]').click();
    await page.getByRole('dialog',{name:'删除自定义字段'}).getByRole('button',{name:'删除字段'}).click();
    await copy.waitFor({state:'detached'});
    await picker.locator('tr[data-field-key=priority] [data-field-action=edit]').click();
    await editor.waitFor();
    assert.equal(await page.locator('#taskCustomFieldModal').count(),0);
    assert.equal(await editor.locator('[data-type-toggle]').isDisabled(),true);
    await editor.locator('[data-task-custom-field-option-input="0"]').fill('普通');
    await editor.locator('[data-create-only]').click(); await editor.waitFor({state:'detached'});
    assert.equal(systemWrites,1); assert.equal(configuration.options[0].id,'P2'); assert.equal(configuration.options[0].label,'普通');
    await picker.waitFor({state:'visible'});
    await page.screenshot({path:`.cache/${target}-field-manager.png`});
    await picker.locator('[data-save]').click();
    await picker.locator('input[data-key="custom:release"]').check();
    await picker.locator('[data-save]').click();
    await page.locator(`#${target}Table thead`).getByText('发布批次调整',{exact:true}).waitFor();
    await page.locator(`[data-${target}-detail-trigger]`).first().press('Enter');
    await page.locator(`#${target}DetailDrawer .bug-detail-side`).hover();
    await page.locator(`[data-detail-field-config="${target}"]`).click();
    await picker.locator('[data-manage]').click();
    assert.equal(await picker.locator('[data-field-action=apply]').count(),0);
    await picker.locator('[data-save]').click();
    await picker.locator('input[data-key="custom:release"]').check();
    await picker.locator('[data-save]').click();
    await page.locator(`#${target}DetailDrawer [data-detail-custom-input=release]`).waitFor();
    assert.deepEqual(errors,[]);console.log(`PASS ${target}: direct custom/system editor, cancel, retry, options, create/delete and list/detail selection`);
    await page.close();
  }} finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});
