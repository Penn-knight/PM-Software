const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');

function memberNameContrast(foreground, background) {
  function luminance(color) {
    const rgb = /^rgb\((\d+), (\d+), (\d+)\)$/.exec(color);
    assert.ok(rgb, 'Expected opaque sRGB for member names and their badges: ' + color);
    const [r, g, b] = rgb.slice(1).map(channel => {
      const value = Number(channel) / 255;
      return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }
  const a = luminance(foreground), b = luminance(background);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

(async () => {
  const root = path.resolve(__dirname, '..');
  let browser;
  try {
    browser = await chromium.launch({ channel: 'msedge', headless: true });
    const page = await browser.newPage({ viewport: { width: 1257, height: 900 }, colorScheme: 'light', reducedMotion: 'reduce' });
    await page.route('http://scroll.test/**', async route => {
      const pathname = new URL(route.request().url()).pathname;
      const file = path.join(root, pathname === '/' ? 'index.html' : pathname);
      const types = {'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.svg':'image/svg+xml'};
      try { await route.fulfill({contentType:types[path.extname(file)] || 'application/octet-stream',body:fs.readFileSync(file)}); }
      catch { await route.fulfill({status:404,body:''}); }
    });
    const user = { id: 1, username: 'alice', display_name: '测试用户', company_role: 'admin', status:'active' };
    const tasks = [
      { id: 101, title: '父任务', parent_task_id: 0, project_id: 1, status: 'new', priority: 'P2', created_by: 1, assignee_id: 1, task_list_id: 7 },
      { id: 102, title: '上方子任务', parent_task_id: 101, project_id: 1, status: 'new', priority: 'P2', created_by: 1, assignee_id: 1, task_list_id: 7 },
      { id: 103, title: '下方子任务', parent_task_id: 101, project_id: 1, status: 'new', priority: 'P2', created_by: 1, assignee_id: 1, task_list_id: 0 },
      { id: 104, title: '已关闭任务', project_id: 1, status: 'closed', priority: 'P2', created_by: 1, assignee_id: 1 },
    ];
    const patches = [];
    let rejectAssignment = false;
    const colleague = { id: 2, username: "member", display_name: "项目成员", status:"active" };
    let collaborators = [user];
    const bugs = [{ id: 201, project_id: 1, title: '用于核对每列表头的缺陷', status: 'new', priority: 'P2', severity: 'major', type: 'bug', is_reproducible: true, platforms: ['PC'], assignee_id: 1, created_by: 1, start_date: '2026-10-13', due_date: '2026-10-20', attachments: [] }];
    await page.addInitScript(user => {
      localStorage.setItem('token', 'fixture'); localStorage.setItem('user', JSON.stringify(user));
      localStorage.setItem('activeProjectId', '1'); localStorage.setItem('activeView', 'tasks');
    }, user);
    await page.route('**/api/**', async route => {
      const pathname = new URL(route.request().url()).pathname;
      const grants = { 'task:assign': true, 'bug:assign': true, 'field:update': true };
      let data = { user, token: 'fixture', projects: [{ id: 1, name: '测试项目', owner_id: 1, permission_actor_id: user.id, effective_permissions: grants }], effective_permissions: grants, users: [user,colleague], members: [{user_id:1},{user_id:2}], tasks, bugs, task_lists: [{ id: 7, name: 'QA', project_id: 1 }], versions: [], modules: [], permissions: [], comments: [], attachments: [] };
      if (pathname.endsWith('/permissions')) data = { permissions: [], matrix: { version: 1, grants: {} }, effective_permissions: grants };
      if (pathname.endsWith('/task-lists/7/collaborators')) {
        if (route.request().method() === 'POST') {
          assert.deepEqual(route.request().postDataJSON(), { user_ids: [2] });
          collaborators = [user, colleague];
        }
        data = { candidates: [user, colleague], collaborators, can_edit: true };
      }
      const assignment = pathname.match(/\/(tasks|bugs)\/(\d+)\/assignee$/);
      if(assignment && rejectAssignment){await route.fulfill({status:403,contentType:'application/json',body:JSON.stringify({error:'project membership required'})});return;}
      if(assignment){const item=(assignment[1]==='tasks'?tasks:bugs).find(i=>i.id===Number(assignment[2]));Object.assign(item,route.request().postDataJSON());data=assignment[1]==='tasks'?{task:item}:{bug:item};patches.push({type:assignment[1],...route.request().postDataJSON()});}
      const match = pathname.match(/\/tasks\/(\d+)(\/fields)?$/);
      if (pathname === '/api/v1/bugs/201') data = { bug: bugs[0], comments: [], attachments: [] };
      if (match) {
        const task = tasks.find(task => task.id === Number(match[1]));
        if (match[2] && route.request().method() === 'PATCH') {
          patches.push({ id: task.id, ...route.request().postDataJSON() });
          Object.assign(task, route.request().postDataJSON());
        }
        data = { task, subtasks: tasks.filter(item => item.parent_task_id === task.id), comments: [], attachments: [] };
      }
      await route.fulfill({ contentType: 'application/json', body: JSON.stringify(data) });
    });
    await page.route(/^https:\/\//, route => route.abort());
    await page.goto('http://scroll.test/');
    await page.waitForTimeout(700);
    const memberContrast = {};
    for (const mode of ['light', 'dark', 'light']) {
      if (await page.locator('html').getAttribute('data-appearance') !== mode) {
        await page.locator('#appearanceToggle').click();
        await page.waitForFunction(mode => document.body.dataset.appearance === mode, mode);
      }
      for (const [view, state, row, columnKey] of [
        ['tasks', 'open', '#taskRows tr[data-task-id="101"]', 'data-task-field-key'],
        ['tasks', 'closed', '#taskRows tr.is-closed[data-task-id="104"]', 'data-task-field-key'],
        ['bugs', 'open', '#bugRows tr[data-bug-id="201"]', 'data-bug-column-key'],
      ]) {
        await page.locator(`.rail-item[data-view="${view}"]`).click();
        for (const field of ['assignee', 'creator']) {
          const name = page.locator(`${row} [${columnKey}="${field}"] .task-table-member-name`);
          await name.waitFor();
          assert.equal(await name.innerText(), user.display_name);
          const colors = await name.evaluate(label => [
            getComputedStyle(label).color, getComputedStyle(label.closest('.task-table-member-tag')).backgroundColor,
          ]);
          const contrast = memberNameContrast(...colors);
          assert.ok(contrast >= 4.5, `${view} ${mode} ${state} ${field} contrast ${contrast.toFixed(2)} (${colors.join(' on ')})`);
          const key = mode + '-' + state;
          memberContrast[key] = Math.min(memberContrast[key] ?? Infinity, contrast);
        }
      }
    }
    console.log('PASS task and bug member name contrast', memberContrast);



    for(const type of ['tasks','bugs']){
      await page.locator(`.rail-item[data-view="${type}"]`).click();
      await page.locator(`[data-${type==='tasks'?'task':'bug'}-center-filter="all"]`).click();
      const trigger=page.locator(`#${type}View [data-global-assignee-trigger]`).first();
      await trigger.click();
      const picker = page.locator('#globalAssigneePicker');
      assert.equal(await picker.getByText('任一负责人完成即可').count(), 0);
      const options = picker.getByRole('listbox');
      const popupBox = await picker.boundingBox(), listBox = await options.boundingBox();
      assert.ok(popupBox.y + popupBox.height - listBox.y - listBox.height <= 2, '负责人列表下方应直接是弹层边缘');
      await page.locator('#globalAssigneePicker [data-assignee-id="2"] .global-assignee-picker__name').click();
      await page.locator('#globalAssigneePicker').waitFor({state:'hidden'});
      console.log(type,patches);
      assert.equal(patches.at(-1)?.assignee_id,2);
      await trigger.click();
      await page.locator('#globalAssigneePicker [data-assignee-id="0"] .global-assignee-picker__name').click();
      await page.locator('#globalAssigneePicker').waitFor({state:'hidden'});assert.equal(patches.at(-1)?.assignee_id,0);
      await page.keyboard.press('Escape');
    }
    rejectAssignment = true;
    await page.locator('#bugsView [data-global-assignee-trigger]').first().click();
    await page.locator('#globalAssigneePicker [data-assignee-id="2"] .global-assignee-picker__name').click();
    await page.locator('.global-assignee-picker__error:not([hidden])').waitFor();
    assert.match(await page.locator('.global-assignee-picker__error').innerText(), /project membership required/);
    assert.equal(await page.locator('#globalAssigneePicker [aria-selected="true"]').getAttribute('data-assignee-id'),'0');
    rejectAssignment = false;
    await page.locator('#globalAssigneePicker [data-assignee-id="2"]').click();
    await page.locator('#globalAssigneePicker').waitFor({state:'hidden'});
    assert.equal(await page.locator('#globalAssigneePicker [aria-selected="true"]').getAttribute('data-assignee-id'),'2');
    assert.equal(await page.locator('.global-assignee-picker__error').isVisible(),false);
    console.log('PASS task/bug assignment and unassignment; failed save shows reason, keeps prior selection and supports retry');
  } finally {await browser?.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
