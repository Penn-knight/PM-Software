const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {chromium}=require('playwright');
(async()=>{
 const browser=await chromium.launch({channel:'msedge',headless:true});
 try {
  for(const owner of [true,false]) {
   const page=await browser.newPage({viewport:{width:1800,height:1000}});page.setDefaultTimeout(10000);
   const user={id:owner?2:3,username:owner?'owner':'member',company_role:'member',status:'active'};
   const roles=['super_admin','admin','project_admin','member','guest'];
   const permissions=[['field:update','编辑字段','field'],['field:manage','管理字段','field'],['policy:deadline','修改日期','field'],['policy:bug-delete','删除缺陷','bug'],['policy:project-view','查看项目及报表','project']].map(([code,name,module])=>({code,name,module}));
   const rules=[{code:'policy:deadline',name:'修改日期',module:'field',description:'须符合记录归属条件'},{code:'policy:account-manage',name:'管理企业账号',module:'admin',description:'企业权限'}];
   const matrix={version:1,grants:Object.fromEntries(roles.map(role=>[role,Object.fromEntries(permissions.map(p=>[p.code,role!=='guest']))]))};
   const writes=[],errors=[];page.on('pageerror',e=>errors.push(e.message));
   await page.addInitScript(user=>{localStorage.setItem('token','fixture');localStorage.setItem('user',JSON.stringify(user));localStorage.setItem('activeProjectId','1');localStorage.setItem('activeView','settings');},user);
   await page.route('https://**',r=>r.abort());
   await page.route('http://owner-permissions.test/**',async route=>{
    const req=route.request(),p=new URL(req.url()).pathname;
    if(p.endsWith('/permissions')) {
     if(req.method()==='PATCH') {
      assert.equal(owner,true);const body=req.postDataJSON();writes.push(body);
      assert.deepEqual(Object.keys(body.changes).sort(),['guest','member','project_admin']);
      assert.equal(body.expected_version,matrix.version);
      for(const [role,grants] of Object.entries(body.changes))Object.assign(matrix.grants[role],grants);
      matrix.version++;
     }
     return route.fulfill({json:{permissions,rules,matrix,editable_roles:owner?['project_admin','member','guest']:[],effective_permissions:matrix.grants[owner?'admin':'member']}});
    }
    if(p.startsWith('/api/'))return route.fulfill({json:{user,projects:[{id:1,name:'权限验证项目',owner_id:2,permission_actor_id:user.id,effective_permissions:matrix.grants[owner?'admin':'member']}],users:[user],members:[{user_id:user.id,role:owner?'owner':'developer'}],tasks:[],bugs:[],modules:[],versions:[],test_cases:[],activity_logs:[]}});
    const file=path.join(process.cwd(),'frontend',p==='/'?'index.html':p);
    return route.fulfill({path:file});
   });
   await page.goto('http://owner-permissions.test/');await page.locator('[data-tab="permission-manage"].settings-structure-item').click();
   const toggle=page.locator('[data-permission-code="field:update"][data-permission-role="member"]');await toggle.waitFor();
   assert.equal(await page.locator('#permissionRows input[data-permission-role]').count(),permissions.length*5);
   assert.equal(await page.locator('[data-permission-policy="policy:deadline"]').count(),0);
   assert.equal(await page.locator('[data-permission-policy="policy:account-manage"] input:disabled').count(),5);
   for(const role of roles) {
    assert.equal(await page.locator(`[data-permission-role="${role}"]:enabled`).count(),owner&&['project_admin','member','guest'].includes(role)?permissions.length:0);
   }
   if(owner) {
    await toggle.uncheck();
    await page.locator('[data-permission-code="policy:deadline"][data-permission-role="member"]').uncheck();
    await page.locator('[data-permission-code="field:manage"][data-permission-role="guest"]').check();
    await page.screenshot({path:'.cache/project-owner-permissions.png'});
    await page.locator('[data-permission-save]').click();await page.waitForFunction(()=>!document.querySelector('#permissionRows').inert);
    assert.equal(writes.length,1);assert.equal(matrix.grants.member['field:update'],false);assert.equal(matrix.grants.guest['field:manage'],true);
    await page.reload();await page.locator('[data-tab="permission-manage"].settings-structure-item').click();await toggle.waitFor();
    assert.equal(await toggle.isChecked(),false);
   } else {assert.equal(await page.locator('#permissionActions').isVisible(),false);assert.equal(writes.length,0);}
   assert.deepEqual(errors,[]);await page.close();
  }
  console.log('PASS: project owner edits only lower roles, saved settings persist, members are read-only');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1);});
