const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const {chromium} = require('playwright');

(async () => {
  const browser = await chromium.launch({channel:'chrome', headless:true});
  let release;
  const gate = new Promise(resolve => {release = resolve;});
  try {
    const page = await browser.newPage({viewport:{width:1600, height:1000}}), reads = [], errors = [];
    const user = {id:1, username:'admin', display_name:'操作成员', company_role:'admin', status:'active'};
    let holdFirst = false;
    const logs = project => Array.from({length:125}, (_, i) => ({
      id:i + 1, project_id:project, target_type:'bug', target_id:1, action:'updated', actor:user,
      created_at:new Date(Date.UTC(2026, 9, 29, 10) - i * 60000).toISOString(),
      bug:{id:1, title:`项目${project}-缺陷记录${i}`, project_name:`项目${project}`},
    })).concat(['task','task_list','task_group','task_field','task_view'].map(target_type => ({
      id:1000, project_id:project, target_type, target_id:1, action:'created', actor:user,
      created_at:'2026-10-29T11:00:00Z', task:{id:1, title:`项目${project}-任务记录`},
      bug:{id:1, title:'不应混入的任务记录'}, target_title:`项目${project}-任务记录`,
    })));
    await page.addInitScript(user => {
      localStorage.setItem('token','fixture'); localStorage.setItem('user',JSON.stringify(user));
      if (!localStorage.getItem('activeProjectId')) localStorage.setItem('activeProjectId','1');
      localStorage.setItem('activeView','bugs');
    }, user);
    await page.route('http://bug-history.test/**', async route => {
      const url = new URL(route.request().url()), pathname = url.pathname;
      if (pathname.startsWith('/api/')) {
        const project = Number(pathname.match(/\/projects\/(\d+)/)?.[1] || url.searchParams.get('project_id') || 1);
        if (/\/(task|bug)-activity-logs$/.test(pathname)) {
          const kind = pathname.endsWith('/bug-activity-logs') ? 'bug' : 'task';
          reads.push({project, kind});
          if (kind === 'bug' && project === 1 && holdFirst) await gate;
          // Intentionally mix projects and modules to exercise rendering/cache boundaries too.
          return route.fulfill({contentType:'application/json', body:JSON.stringify({activity_logs:[...logs(1), ...logs(2)]})});
        }
        return route.fulfill({contentType:'application/json', body:JSON.stringify({
          user, token:'fixture', users:[user], projects:[{id:1,name:'项目一',owner_id:1},{id:2,name:'项目二',owner_id:1}],
          members:[{user_id:1}], permissions:[], task_lists:[], task_groups:[],
          tasks:[{id:1,project_id:project,title:'示例任务',status:'new',priority:'P2',created_by:1,assignee_id:1}],
          bugs:[{id:1,project_id:project,title:'示例缺陷',status:'new',priority:'P2',severity:'major',created_by:1,assignee_id:1}],
          versions:[], modules:[], notifications:[], activity_logs:[], comments:[], attachments:[], test_cases:[],
        })});
      }
      const file = path.join(process.cwd(),'frontend',pathname === '/' ? 'index.html' : pathname);
      return route.fulfill({body:fs.readFileSync(file), contentType:({'.html':'text/html','.js':'application/javascript','.mjs':'application/javascript','.css':'text/css','.svg':'image/svg+xml'})[path.extname(file)] || 'application/octet-stream'});
    });
    await page.route(/^https:\/\//, route => route.abort());
    page.on('pageerror', error => errors.push(error.message));
    await page.goto('http://bug-history.test/');
    await page.locator('.rail-item[data-view="bugs"]').click();
    await page.locator('#bugRows tr[data-bug-id="1"]').waitFor();
    await page.locator('[data-bug-center-filter="activity"]').click();
    const timeline = page.locator('#bugActivityTimeline');
    await timeline.getByText('项目1-缺陷记录0',{exact:true}).waitFor();
    assert.equal(await timeline.locator('.task-activity-item').count(),100);
    assert(!/项目2-|任务记录/.test(await timeline.innerText()));
    assert(reads.every(read => read.project === 1), 'only the selected project may be requested');
    await timeline.locator('[data-activity-more]').click();
    assert.equal(await timeline.locator('.task-activity-item').count(),125);
    assert(!/项目2-|任务记录/.test(await timeline.innerText()), 'pagination must preserve isolation');
    await page.locator('[data-bug-center-filter="responsible"]').click();
    holdFirst = true;
    const heldRequest = page.waitForRequest(request => request.url().endsWith('/projects/1/bug-activity-logs'));
    await page.locator('[data-bug-center-filter="activity"]').click();
    await heldRequest;
    await page.locator('[aria-controls="globalProjectMenu"]').click();
    await page.locator('[data-switch-project="2"]').click();
    await page.locator('[data-bug-center-filter="activity"]').click();
    await timeline.getByText('项目2-缺陷记录0',{exact:true}).waitFor();
    release();
    await page.waitForTimeout(200);
    assert(!/项目1-|任务记录/.test(await timeline.innerText()), 'late old-project responses must be ignored');
    await page.reload();
    await page.locator('[data-bug-center-filter="activity"]').click();
    await timeline.getByText('项目2-缺陷记录0',{exact:true}).waitFor();
    assert.equal(await timeline.locator('.task-activity-item').count(),100);
    assert(!/项目1-|任务记录/.test(await timeline.innerText()), 'startup snapshots must stay isolated');
    await page.locator('.rail-item[data-view="tasks"]').click();
    await page.locator('[data-task-center-filter="activity"]').click();
    const tasks = page.locator('#taskActivityTimeline');
    await tasks.getByText('项目2-任务记录',{exact:true}).first().waitFor();
    assert.equal(await tasks.locator('.task-activity-item').count(),5);
    assert(!/项目1-|缺陷记录/.test(await tasks.innerText()), 'task center must remain separate');
    assert.deepEqual(errors,[]);
    console.log(JSON.stringify({projectIsolation:true,moduleIsolation:true,pagination:true,lateResponseIgnored:true,reload:true,reads}));
  } finally {release(); await browser.close();}
})().catch(error => {console.error(error); process.exitCode = 1;});
