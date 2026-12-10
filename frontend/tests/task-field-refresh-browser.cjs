const fs=require('fs'),path=require('path'),assert=require('node:assert/strict');
const {chromium}=require('playwright');
(async()=>{
 const browser=await chromium.launch({channel:'msedge',headless:true});
 try{
  const page=await browser.newPage({viewport:{width:1700,height:1000}});
  const user={id:7,username:'test',display_name:'测试用户',company_role:'admin',status:'active'};
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  let holdRefresh=false;
  let releaseRefresh;
  await page.addInitScript(user=>{if(!localStorage.getItem('token')){localStorage.setItem('token','fixture');localStorage.setItem('user',JSON.stringify(user));localStorage.setItem('activeProjectId','1');localStorage.setItem('activeView','tasks');}},user);
  await page.route('https://**',route=>route.abort());
  await page.route('http://fields.test/**',async route=>{
   const name=new URL(route.request().url()).pathname;
   if(name.startsWith('/api/')){
    if(name==='/api/v1/auth/refresh' && holdRefresh) await new Promise(resolve=>{releaseRefresh=resolve;});
    const data={user,token:'fixture',projects:[{id:1,name:'测试项目',owner_id:7}],users:[user],members:[{user_id:7}],tasks:[{id:1,title:'字段保存验证',project_id:1,status:'new',priority:'P2',created_by:7,assignee_id:7}],bugs:[],task_lists:[],permissions:[],field_configurations:[],task_custom_fields:[],modules:[],versions:[],test_cases:[],test_runs:[],activity_logs:[],notifications:[]};
    return route.fulfill({contentType:'application/json',body:JSON.stringify(data)});
   }
   const file=path.join(process.cwd(),'frontend',name==='/'?'index.html':name);
   return route.fulfill({contentType:({'.html':'text/html','.js':'application/javascript','.css':'text/css','.svg':'image/svg+xml'})[path.extname(file)]||'text/plain',body:fs.readFileSync(file)});
  });
  await page.goto('http://fields.test/');
  await page.locator('#taskRows tr').first().waitFor();
  await page.waitForTimeout(300);
  await page.click('#taskFieldConfigButton');
  await page.click('[data-task-field-key="creator"] [data-task-field-visibility]');
  await page.click('[data-task-field-key="updated-at"] [data-task-field-visibility]');
  await page.evaluate(()=>{
    const source=document.querySelector('#taskFieldConfigMenu [data-task-field-key="due-at"]');
    const target=document.querySelector('#taskFieldConfigMenu [data-task-field-key="status"]');
    source.querySelector('.task-field-config-drag').dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}));
    const dataTransfer=new DataTransfer();
    source.dispatchEvent(new DragEvent('dragstart',{bubbles:true,dataTransfer}));
    target.dispatchEvent(new DragEvent('drop',{bubbles:true,dataTransfer}));
    source.dispatchEvent(new DragEvent('dragend',{bubbles:true,dataTransfer}));
  });
  const snapshot=()=>page.evaluate(()=>({saved:JSON.parse(localStorage.getItem('task-center-field-configuration:7')),headers:[...document.querySelectorAll('#taskTable th[data-task-field-key]')].filter(x=>!x.hidden).map(x=>x.dataset.taskFieldKey)}));
  const before=await snapshot();
  console.log('before',JSON.stringify(before));
  assert(before.saved && !before.saved.visibleKeys.includes('creator'));
  assert(before.saved.visibleKeys.includes('updated-at'));
  assert(before.saved.order.indexOf('due-at')<before.saved.order.indexOf('status'));
  await page.reload();await page.locator('#taskRows tr').first().waitFor();await page.waitForTimeout(400);
  const after=await snapshot();console.log('after',JSON.stringify(after));
  assert.deepEqual(after,before,'refresh must restore the saved layout');
  // Field preferences must restore without a row snapshot or a completed API request.
  await page.evaluate(()=>{
    Object.keys(localStorage).filter(key=>/^(workspace-bootstrap|task-center-bootstrap):/.test(key)).forEach(key=>localStorage.removeItem(key));
  });
  holdRefresh=true;
  await page.reload({waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>document.body.dataset.activeView==='tasks');
  assert.deepEqual(await snapshot(),before,'saved columns must be rendered before authentication/data requests finish, even without cached rows');
  await page.click('#taskFieldConfigButton');
  await page.click('[data-task-field-key="priority"] [data-task-field-visibility]');
  const latest=await snapshot();
  assert(!latest.saved.visibleKeys.includes('priority'));
  releaseRefresh();holdRefresh=false;
  await page.locator('#taskRows tr[data-task-id]').first().waitFor();
  await page.waitForTimeout(400);
  assert.deepEqual(await snapshot(),latest,'background loading must preserve changes made while authentication is pending');
  await page.reload();
  await page.locator('#taskRows tr[data-task-id]').first().waitFor();
  await page.waitForTimeout(400);
  assert.deepEqual(await snapshot(),latest,'the latest configuration must survive another refresh');
  assert.deepEqual(errors,[]);
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
