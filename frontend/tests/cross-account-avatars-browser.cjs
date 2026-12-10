const assert = require('node:assert/strict');
const path = require('node:path');
const {chromium} = require('playwright');

(async () => {
  const browser = await chromium.launch({channel:'msedge', headless:true});
  try {
    const author = {id:1, username:'alice', display_name:'陈晓', company_role:'member', status:'active'};
    const blank = {id:2, username:'lin', display_name:'林青', company_role:'member', status:'active', avatar_url:''};
    const tasks = [author, blank].map((person, index) => ({
      id:101 + index, project_id:1, title:'头像任务' + person.display_name, status:'new', priority:'P2',
      assignee_id:person.id, created_by:person.id,
    }));
    const actors = [author, blank].map(({id, display_name}) => ({id, display_name}));
    const history = tasks.map((task, index) => ({
      id:201 + index, project_id:1, target_type:'task', target_id:task.id, target_title:task.title, task,
      actor:actors[index], actor_id:actors[index].id, action:'created', created_at:'2026-11-25T03:00:00Z',
    }));
    const bugs = tasks.map(task => ({...task, id:task.id + 100, title:task.title.replace('任务','缺陷'), severity:'major'}));
    const bugHistory = history.map(({task,...log}, index) => ({
      ...log, id:log.id + 200, target_type:'bug', target_id:bugs[index].id, target_title:bugs[index].title, bug:bugs[index],
    }));
    let uploaded = 0;
    async function session(viewer, source, membersPending) {
      const page = await browser.newPage({viewport:{width:1440,height:900}});
      page.setDefaultTimeout(6000);
      await page.addInitScript(user => {
        if (localStorage.getItem('token')) return;
        Object.assign(localStorage, {token:'fixture', user:JSON.stringify(user), activeProjectId:'1', activeView:'dashboard'});
      }, viewer);
      await page.route('**/*', async route => {
        const url = new URL(route.request().url());
        if (url.origin !== 'http://avatars.test') return route.abort();
        const pathname = url.pathname;
        if (!pathname.startsWith('/api/')) return route.fulfill({path:path.join(__dirname, '..', pathname === '/' ? 'index.html' : pathname)});
        const people = [...new Map([author, blank, viewer].map(person => [person.id,person])).values()];
        const members = people.map(person => ({project_id:1,user_id:person.id,role:'member'}));
        if (pathname === '/api/v1/users') return viewer.company_role === 'admin'
          ? route.fulfill({json:{users:people}})
          : route.fulfill({status:403,json:{error:'admin role required'}});
        if (pathname === '/api/v1/projects/1/members') {
          await membersPending;
          if (source === 'summary') return route.fulfill({json:{members}});
          const users = source === 'directory' ? people.map(({avatar_url,...person}) => person) : people;
          return route.fulfill({json:{members,users}});
        }
        if (pathname === '/api/v1/auth/me/avatar') {
          assert.equal(viewer.id, author.id);
          assert.equal(route.request().method(), 'PATCH');
          author.avatar_url = route.request().postDataJSON().avatar_url;
          uploaded++;
          return route.fulfill({json:{user:author}});
        }
        const summary = people.map(person => ({user_id:person.id, display_name:person.display_name,
          ...(source === 'summary' && {avatar_url:person.avatar_url})}));
        const activity = pathname.endsWith('/dashboard/activity') || pathname.endsWith('/task-activity-logs');
        const notifications = actors.map((actor, index) => ({
          id:301 + index, project_id:1, receiver_id:viewer.id, actor, actor_id:actor.id, target_type:'task', target_id:tasks[index].id,
          target_title:tasks[index].title, title:'评论提到了你', comment_content:'请查看', created_at:'2026-11-25T03:00:00Z',
        }));
        return route.fulfill({json:{user:viewer,token:'fixture',projects:[{id:1,name:'头像测试',owner_id:1,members:summary}],
          tasks,bugs,members,task_lists:[],modules:[],versions:[],test_cases:[],permissions:[],field_configurations:[],
          notifications:pathname.endsWith('/notifications') ? notifications : [],
          activity_logs:activity ? history : pathname.endsWith('/bug-activity-logs') ? bugHistory : []}});
      });
      await page.goto('http://avatars.test/');
      if (!membersPending) await page.waitForLoadState('networkidle');
      return page;
    }
    async function photograph(image, color) {
      await image.waitFor();
      const pixel = await image.evaluate(async img => {
        await img.decode();
        const ctx = document.createElement('canvas').getContext('2d');
        ctx.drawImage(img,0,0);
        return [...ctx.getImageData(0,0,1,1).data];
      });
      assert.deepEqual(pixel, color);
    }
    async function timeline(page, selector, color) {
      const row = name => page.locator(selector + ' .task-activity-item').filter({hasText:name}).first();
      await photograph(row(author.display_name).locator('img.task-activity-avatar'), color);
      assert.equal(await row(blank.display_name).locator('.task-activity-avatar-fallback').innerText(), '林');
    }
    async function checkVisiblePeople(page, color) {
      await page.locator('.rail-item[data-view="tasks"]').click();
      await page.locator('[data-task-center-filter="all"]').click();
      const person = id => page.locator('#taskRows tr[data-task-id="' + id + '"] [data-task-field-key="assignee"]');
      await photograph(person(101).locator('.task-table-member-avatar img'), color);
      assert.equal(await person(102).locator('.task-table-member-initial').innerText(), '林');
      await page.locator('[data-task-center-filter="activity"]').click();
      await timeline(page, '#taskActivityTimeline', color);
      await page.locator('.rail-item[data-view="bugs"]').click();
      await page.locator('[data-bug-center-filter="activity"]').click();
      await timeline(page, '#bugActivityTimeline', color);
      await page.locator('.rail-item[data-view="dashboard"]').click();
      await page.locator('[data-dashboard-widget-tab="notifications"]').click();
      const tabs = page.locator('[gs-id="notifications"] .message-tabs');
      await tabs.getByRole('button',{name:'全部通知', exact:true}).click();
      await timeline(page, '#instrumentActivity', color);
      await tabs.getByRole('button',{name:'@我的', exact:true}).click();
      await timeline(page, '#dashboardNotificationList', color);
    }
    const authorPage = await session(author, 'members');
    const images = await authorPage.evaluate(() => ['#19a34b','#9145c2'].map(color => {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 96;
      const ctx = canvas.getContext('2d');
      const image = ctx.createImageData(canvas.width, canvas.height);
      crypto.getRandomValues(image.data);
      ctx.putImageData(image,0,0);
      ctx.fillStyle = color;
      ctx.fillRect(0,0,4,4);
      return canvas.toDataURL('image/png');
    }));
    assert.ok(images.every(url => url.length > 16384), 'photos exercise the compact startup cache and blob-backed image renderer');
    async function upload(url) {
      const response = authorPage.waitForResponse(res => res.url().endsWith('/api/v1/auth/me/avatar') && res.ok());
      await authorPage.locator('#avatarUploadInput').setInputFiles({name:'avatar.png',mimeType:'image/png',buffer:Buffer.from(url.split(',')[1], 'base64')});
      await response;
    }
    await upload(images[0]);
    const viewer = {id:3,username:'viewer',display_name:'查看者',status:'active'};
    let showMembers;
    const membersPending = new Promise(resolve => { showMembers = resolve; });
    const memberPage = await session({...viewer,company_role:'member'}, 'members', membersPending);
    try {
      await memberPage.locator('[data-dashboard-widget-tab="notifications"]').click();
      await memberPage.locator('#instrumentActivity .task-activity-item').filter({hasText:author.display_name}).waitFor();
    } finally {
      showMembers();
    }
    await timeline(memberPage, '#instrumentActivity', [25,163,75,255]);
    await checkVisiblePeople(memberPage, [25,163,75,255]);
    await upload(images[1]);
    await memberPage.reload({waitUntil:'networkidle'});
    await checkVisiblePeople(memberPage, [145,69,194,255]);
    for (const [company_role, source] of [['guest','summary'], ['admin','directory']]) {
      const page = await session({...viewer,company_role},source);
      await checkVisiblePeople(page, [145,69,194,255]);
      await page.close();
    }
    assert.equal(uploaded, 2);
    console.log('PASS uploaded and replaced photos across members, guests and admins, task list, activities, mentions and initials.');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
