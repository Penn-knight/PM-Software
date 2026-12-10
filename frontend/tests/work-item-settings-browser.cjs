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
        let data={user,token:'fixture',projects:[{id:1,name:'测试项目',owner_id:1,permission_actor_id:1,effective_permissions:grants}],users:[user],members:[user],permissions:[],matrix:{version:1,grants:{}},effective_permissions:grants,tasks:Array.from({length:175},(_,i)=>({...item,id:101+i,title:'任务 '+(i+1)})),bugs:Array.from({length:175},(_,i)=>({...item,id:101+i,title:'缺陷 '+(i+1)})),task_lists:[],task_groups:[],task_custom_fields:fields,field_configurations:[],versions:[],modules:[],notifications:[],activity_logs:[],test_cases:[],test_runs:[]};
        if (p.endsWith('/task-lists') || p.endsWith('/bug-lists')) {
          data={[`${target}_lists`]:[
            {id:40,project_id:1,parent_id:0,name:'测试目录'},
            {id:41,project_id:1,parent_id:40,name:'测试清单'}
          ]};
        }
        if(p.endsWith('/task-custom-fields')&&r.request().method()==='POST'){creates++;const f=r.request().postDataJSON();fields.push(f);data={task_custom_field:f};}
        if(p===`/api/v1/${target==='task'?'tasks':'bugs'}/101`||p===`/api/v1/${target==='task'?'tasks':'bugs'}/101/fields`){if(r.request().method()==='PATCH'){writes++;Object.assign(item,r.request().postDataJSON());}data={[target]:item,comments:[],attachments:[],subtasks:[]};}
        return r.fulfill({json:data});
      }
      const file=path.join(process.cwd(),'frontend',p==='/'?'index.html':p);
      return r.fulfill({body:fs.readFileSync(file),contentType:({'.html':'text/html','.js':'application/javascript','.mjs':'application/javascript','.css':'text/css','.svg':'image/svg+xml'})[path.extname(file)]||'text/plain'});
    });
    await page.goto('http://layout.test/',{waitUntil:'domcontentloaded'});
    const table=page.locator(`#${target}Table`);
    const rows=table.locator(`tbody > tr[data-${target}-id]`);
    await page.waitForFunction(target=>document.querySelectorAll(`#${target}Table tbody > tr[data-${target}-id]`).length===50,target);
    const toolbar=page.locator(target==='task'?'#taskFieldConfigButton':'#bugColumnMenuButton');
    const menu=page.locator(target==='task'?'#taskFieldConfigMenu':'#bugColumnMenu');
    assert.equal((await toolbar.innerText()).trim(),'设置');
    await toolbar.click();
    assert.equal(await menu.locator('button:visible').count(),5);
    assert.equal(await menu.locator('[data-work-item-page-size][aria-pressed=true]').innerText(),'50');
    assert.equal(await menu.getByText('设置列表字段',{exact:true}).count(),1);
    await page.screenshot({path:`.cache/${target}-settings-menu.png`});
    for(const size of [30,50,100,150]) {
      if(!(await menu.isVisible())) await toolbar.click();
      await menu.locator(`[data-work-item-page-size="${size}"]`).click();
      assert.equal(await rows.count(),size);
    }
    await page.locator('header').first().click();
    assert.equal(await menu.isVisible(),false);
    await page.locator(`#${target}ListPagination`).getByRole('button',{name:'下一页'}).click();
    assert.equal(await rows.count(),25);
    await page.reload({waitUntil:'domcontentloaded'});
    await page.waitForFunction(target=>document.querySelectorAll(`#${target}Table tbody > tr[data-${target}-id]`).length===150,target);
    await toolbar.click();
    assert.equal(await menu.locator('[data-work-item-page-size][aria-pressed=true]').innerText(),'150');
    await menu.getByRole('button',{name:'设置列表字段'}).click();
    await page.locator('#fieldLayoutPicker').waitFor({state:'visible'});
    assert.equal(await page.locator('#fieldLayoutTitle').innerText(),'设置列表字段');
    await page.keyboard.press('Escape');
    const footer=page.locator(`#${target}ListPagination`);
    const picker=footer.getByRole('combobox',{name:'每页显示数量'});
    const entry=name=>page.locator(`[data-${target}-center-filter="${name}"]`);
    for (const name of ['responsible','created','following','completed']) {
      await entry(name).click();
      await picker.waitFor();
      assert.equal(await picker.inputValue(),'50',name);
      await picker.selectOption('30');
      assert.equal(await picker.inputValue(),'30');
      const bounds=await footer.boundingBox();
      assert(Math.abs(bounds.y+bounds.height-950)<30,`${target} ${name}: footer at ${bounds.y+bounds.height}`);
      if (name==='responsible' || name==='created') {
        assert.equal(await rows.count(),30);
        await footer.getByRole('button',{name:'下一页'}).click();
        assert.match(await footer.innerText(),/2 \/ 6/);
      } else {
        assert.equal(await footer.getByRole('button',{name:'下一页'}).isDisabled(),true);
      }
    }
    await entry('activity').click();
    assert.equal(await footer.isVisible(),false);
    await entry('all').click();
    assert.equal(await picker.inputValue(),'150');
    await entry('responsible').click();
    await toolbar.click();
    assert.equal(await menu.locator('[aria-pressed=true][data-work-item-page-size]').innerText(),'30');
    await toolbar.click();
    const list=page.locator(`button.menu-item[data-${target}-list-id="41"]`);
    if (!(await list.isVisible())) await page.locator(`button.menu-item[data-${target}-list-id="40"]`).click();
    await list.click();
    await toolbar.click();
    await page.locator('#fieldLayoutPicker').waitFor({state:'visible'});
    assert.equal(await page.locator('#fieldLayoutTitle').innerText(),'设置列表字段');
    assert.equal(await menu.isVisible(),false);
    await page.keyboard.press('Escape');
    await entry('all').click();
    await toolbar.click();
    assert.equal(await menu.locator('[aria-pressed=true][data-work-item-page-size]').innerText(),'150');
    assert.deepEqual(errors,[]);
    console.log(`PASS ${target}: settings-only menu, four real page sizes, next page, persistence, field selector`);
    await page.close();
  }} finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});

