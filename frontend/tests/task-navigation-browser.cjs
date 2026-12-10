const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  try {
    for (const account of [1, 2]) {
      const page = await browser.newPage({ viewport: { width: 1800, height: 1000 } });
      const user = { id: account, username: `user${account}`, display_name: `账号${account}`, company_role: 'admin' };
      const projects = [1,2].map(id=>({id,name:`项目${id}`,owner_id:1,members:[{user_id:1},{user_id:2}]}));
      const make = (id, assignee_id, created_by, extra={}) => ({id,project_id:1,title:`任务${id}`,status:'new',priority:'P2',assignee_id,created_by,follower_ids:[],...extra});
      const tasks = [make(1,1,2,{follower_ids:[2]}),make(2,2,1,{follower_ids:[1]}),make(3,0,2),make(4,2,2,{follower_ids:[1]}),make(5,1,1,{status:'done'}),make(6,2,2),make(7,1,2,{parent_task_id:6}),make(8,1,2),make(9,2,2,{parent_task_id:8})];
      tasks.push(make(10,2,2,{parent_task_id:6,status:'closed'}));
      tasks.push(make(11,3,3),make(12,0,3));
      const logs = [
        {id:1,project_id:1,target_type:'task',target_id:2,action:'assignee_changed',actor_id:2,old_value:'0',new_value:'2'},
        {id:2,project_id:1,target_type:'task',target_id:4,action:'assignee_changed',actor_id:1,old_value:'0',new_value:'2'},
        {id:3,project_id:1,target_type:'task',target_id:11,action:'assignee_changed',actor_id:1,old_value:'1',new_value:'3'},
      ];
      const errors = [];
      page.on('pageerror',error=>errors.push(error.message));
      await page.addInitScript(user=>{
        localStorage.setItem('token','fixture');localStorage.setItem('user',JSON.stringify(user));
        localStorage.setItem('activeView','tasks');localStorage.setItem('activeProjectId','1');
      },user);
      await page.route('http://navigation.test/**',async route=>{
        const pathname=new URL(route.request().url()).pathname;
        if(pathname.startsWith('/api/')) {
          const projectID=Number(pathname.match(/\/projects\/(\d+)/)?.[1]||1);
          const projectTasks=projectID===1?tasks:[make(111,1,2,{project_id:2}),make(112,2,1,{project_id:2})];
          const visibleLists=projectID===1?[{id:70+account,project_id:1,created_by:account,name:`账号${account}的清单`},{id:80,project_id:1,created_by:3,name:'获邀协作清单'}]:[];
          return route.fulfill({json:{user,token:'fixture',projects,users:[user],members:[],tasks:projectTasks,bugs:[],task_lists:visibleLists,modules:[],versions:[],test_cases:[],test_runs:[],jobs:[],notifications:[],activity_logs:projectID===1?logs:[],field_configurations:[]}});
        }
        const file=path.join(process.cwd(),'frontend',pathname==='/'?'index.html':pathname);
        return route.fulfill({body:fs.readFileSync(file),contentType:({'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.svg':'image/svg+xml'})[path.extname(file)]||'text/plain'});
      });
      const rows=()=>page.locator('#taskRows tr.task-table-row').evaluateAll(rows=>rows.map(row=>Number(row.dataset.taskId)).sort((a,b)=>a-b));
      const choose=async(filter, expected)=>{
        await page.locator(`[data-task-center-filter="${filter}"]`).click();
        await page.waitForLoadState('networkidle');
        assert.deepEqual(await rows(),expected,`account ${account}: ${filter}`);
      };
      await page.goto('http://navigation.test/');await page.waitForLoadState('networkidle');
      assert.deepEqual(await page.locator('#taskListItems .menu-item[data-task-list-id]').allTextContents().then(items=>items.map(s=>s.trim())),[`账号${account}的清单`,'获邀协作清单']);
      assert.deepEqual(await rows(),account===1?[1,7,8]:[2,4,6,9], 'initial responsible excludes unrelated parents/children');
      await choose('following',account===1?[2,4]:[1]);
      await choose('created',account===1?[2]:[1,3,4,6,7,8,9]);
      await choose('assigned',account===1?[4,11]:[2]);
      await choose('completed',[5,10]);
      await choose('all',account===1?[1,2,4,5,7,8,11]:[1,2,3,4,6,7,8,9,10]);
      await choose('responsible',account===1?[1,7,8]:[2,4,6,9]);
      await page.reload();await page.waitForLoadState('networkidle');
      assert.deepEqual(await rows(),account===1?[1,7,8]:[2,4,6,9], 'reload snapshot applies relationship filter');
      await page.locator('#globalProjectSwitcher').click();await page.locator('[data-switch-project="2"]').click();
      await page.waitForLoadState('networkidle');
      assert.deepEqual(await rows(),account===1?[111]:[112], 'project switch keeps account filtering');
      await choose('all',[111,112]);
      assert.deepEqual(errors,[]);
      await page.close();
    }
    console.log('PASS: two accounts, all six task navigation scopes, strict parent/child filtering, reload and project switching.');
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
