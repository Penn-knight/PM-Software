const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {chromium}=require('playwright');
(async()=>{const browser=await chromium.launch({channel:'msedge',headless:true});try{
 for(const account of [1,2]){
  const page=await browser.newPage({viewport:{width:1800,height:1000}});
  const users=[1,2].map(id=>({id,username:`user${id}`,display_name:`账号${id}`,company_role:'admin',status:'active'}));
  const user=users[account-1],projects=[1,2].map(id=>({id,name:`项目${id}`,owner_id:1,members:users.map(u=>({user_id:u.id}))}));
  const make=(id,assignee_id,created_by,extra={})=>({id,project_id:1,title:`缺陷${id}`,status:'new',priority:'P2',severity:'major',assignee_id,created_by,follower_ids:[created_by],...extra});
  const bugs=[make(1,1,2),make(2,2,1),make(3,0,2),make(4,2,2,{follower_ids:[1,2],status:'fixed'}),
    make(5,1,1,{status:'verified'}),make(6,2,2,{status:'closed'}),make(7,2,2,{status:'reopened'})];
  const logs=[{id:1,project_id:1,target_type:'bug',target_id:4,action:'assignee_changed',actor_id:1,old_value:'0',new_value:'1'},
    {id:2,project_id:1,target_type:'bug',target_id:4,action:'assignee_changed',actor_id:2,old_value:'1',new_value:'2'},
    {id:3,project_id:1,target_type:'task',target_id:2,action:'assignee_changed',actor_id:1,old_value:'0',new_value:'2'}];
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(user=>{localStorage.setItem('token','fixture');localStorage.setItem('user',JSON.stringify(user));localStorage.setItem('activeView','bugs');localStorage.setItem('activeProjectId','1');},user);
  await page.route('http://bug-navigation.test/**',async route=>{
   const url=new URL(route.request().url()),pathname=url.pathname;
   if(pathname.startsWith('/api/')){
    const projectID=Number(pathname.match(/\/projects\/(\d+)/)?.[1]||1);
    const projectBugs=projectID===1?bugs:[make(111,1,2,{project_id:2}),make(112,2,1,{project_id:2})];
    const assignment=pathname.match(/\/bugs\/(\d+)\/assignee$/);
    if(assignment){const bug=bugs.find(b=>b.id===Number(assignment[1])),old=bug.assignee_id;Object.assign(bug,route.request().postDataJSON());logs.push({project_id:1,target_type:'bug',target_id:bug.id,action:'assignee_changed',actor_id:account,old_value:String(old),new_value:String(bug.assignee_id)});return route.fulfill({json:{bug}});}
    if(pathname==='/api/v1/work-item-followers'){
     const bug=bugs.find(b=>b.id===Number(url.searchParams.get('id')));
     if(route.request().method()==='PATCH')bug.follower_ids=[...new Set([bug.created_by,...route.request().postDataJSON().follower_ids])];
     return route.fulfill({json:{follower_ids:bug.follower_ids,automatic_ids:[bug.created_by],can_edit:true,candidate_ids:[1,2],users}});
    }
    const detail=pathname.match(/\/bugs\/(\d+)$/);
    if(detail)return route.fulfill({json:{bug:bugs.find(b=>b.id===Number(detail[1])),comments:[],attachments:[]}});
    return route.fulfill({json:{user,token:'fixture',projects,users,members:users.map(u=>({user_id:u.id})),tasks:[],bugs:projectBugs,task_lists:[],modules:[],versions:[],test_cases:[],test_runs:[],jobs:[],notifications:[],activity_logs:projectID===1?logs:[],field_configurations:[]}});
   }
   const file=path.join(process.cwd(),'frontend',pathname==='/'?'index.html':pathname);
   return route.fulfill({body:fs.readFileSync(file),contentType:({'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.svg':'image/svg+xml'})[path.extname(file)]||'text/plain'});
  });
  const rows=()=>page.locator('#bugRows tr[data-bug-id]').evaluateAll(rows=>rows.map(row=>Number(row.dataset.bugId)).sort((a,b)=>a-b));
  const choose=async(filter,expected)=>{await page.locator(`[data-bug-center-filter="${filter}"]`).click();await page.waitForLoadState('networkidle');assert.deepEqual(await rows(),expected,`account ${account}: ${filter}`);};
  await page.goto('http://bug-navigation.test/');await page.waitForLoadState('networkidle');
  await choose('responsible',account===1?[1]:[2,4,7]);
  await choose('following',account===1?[2,4]:[1,3,4,7]);
  await choose('created',account===1?[2]:[1,3,4,7]);
  await choose('assigned',[4]);
  await choose('completed',[5,6]);
  await choose('all',[1,2,3,4,5,6,7]);
  if(account===1){
   await choose('responsible',[1]);
   await page.locator('#bugRows tr[data-bug-id="1"] [data-global-assignee-trigger]').click();
   await page.locator('#globalAssigneePicker [data-assignee-id="2"]').click();
   await page.locator('#globalAssigneePicker').waitFor({state:'hidden'});
   assert.deepEqual(await rows(),[],'reassignment removes row immediately');
   await choose('assigned',[1,4]);
   await choose('following',[2,4]);
   await page.locator('#bugRows [data-bug-detail-trigger][data-bug-id="4"]').first().press('Enter');
   const followers=page.locator('#bugDetailDrawer [data-detail-followers]');
   await followers.getByRole('button',{name:'添加关注者',exact:true}).click();
   await followers.getByRole('option',{name:'账号1',exact:true}).click();
   await followers.locator('.detail-followers-heading').click();
   await page.waitForLoadState('networkidle');
   assert.deepEqual(await rows(),[2],'unfollow removes row without reloading');
   await page.locator('[data-bug-detail-close]').click();
  }
  await choose('responsible',account===1?[]:[2,4,7]);
  await page.reload();await page.waitForLoadState('networkidle');
  assert.deepEqual(await rows(),account===1?[]:[2,4,7],'reload');
  await page.locator('#globalProjectSwitcher').click();await page.locator('[data-switch-project="2"]').click();await page.waitForLoadState('networkidle');
  assert.deepEqual(await rows(),account===1?[111]:[112],'project switch');
  await choose('following',account===1?[112]:[111]);
  await choose('assigned',[]);
  assert.deepEqual(errors,[]);await page.close();
 }
 console.log('PASS: six bug filters, two users, actual/historical relations, status intersection, immediate assignment/follow updates, reload and project isolation');
}finally{await browser.close()}})().catch(error=>{console.error(error);process.exitCode=1;});
