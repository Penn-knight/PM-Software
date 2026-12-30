const assert = require('node:assert/strict');
const path = require('node:path');
const {chromium} = require('playwright');

const user = {id:1, username:'tester', company_role:'admin', status:'active'};
const fixture = {
  user, token:'fixture', projects:[{id:1, name:'间距测试', owner_id:1}], users:[user], members:[{user_id:1, role:'owner'}],
  tasks:[], bugs:[], versions:[], modules:[], jobs:[], notifications:[], activity_logs:[], test_runs:[],
  field_configurations:[], permissions:[], matrix:{grants:{}}, effective_permissions:{'field:update':true},
  test_cases:['in_library','pending_review','rejected'].flatMap((status,i) =>
    ['登录','注册'].map((name,j) => ({id:i*2+j+1, project_id:1, import_feature:name, title:name, created_by:1, status}))),
  folders:['project/甲','project/甲/乙','project/丙'].map((path,i) => ({id:i+1,path,access:{can_read:true}})),
  documents:['project/甲/乙','project/甲/乙','project/甲','project'].map((document_path,i) =>
    ({id:i+1,file_name:'文档'+i+'.docx',document_path,access:{can_read:true}})),
};
for (const kind of ['task','bug']) {
  fixture[kind+'_lists'] = [0,1,1].map((parent_id,i) => ({id:i+1, project_id:1, name:'清单'+i, parent_id}));
  fixture[kind+'_groups'] = [{id:1, project_id:1, [kind+'_list_id']:2, name:'待开始'}];
}

(async () => {
  const browser = await chromium.launch({channel:process.env.PLAYWRIGHT_CHANNEL || 'chrome',headless:true});
  try {
    const page = await browser.newPage({viewport:{width:1600,height:1000}, reducedMotion:'reduce'});
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.setDefaultTimeout(6000);
    await page.addInitScript(user => {
      localStorage.setItem('user', JSON.stringify(user));
      localStorage.setItem('token', 'fixture');
      localStorage.setItem('activeProjectId', '1');
      localStorage.setItem('activeView', 'dashboard');
    },user);
    await page.route('**/*', route => {
      const {origin,pathname} = new URL(route.request().url());
      if (origin !== 'http://sidebar.test') return route.abort();
      if (pathname.startsWith('/api/')) return route.fulfill({json:fixture});
      return route.fulfill({path:path.join(__dirname,'..',pathname==='/'?'index.html':pathname)});
    });
    await page.goto('http://sidebar.test/');
    await page.waitForLoadState('networkidle');
    const show = name => page.locator('.rail-item[data-view="'+name+'"]').click();
    const failures = [];
    async function check(label, selector, minimum=2) {
      const rows = page.locator(selector).filter({visible:true});
      await rows.nth(minimum-1).waitFor();
      const gaps = await rows.evaluateAll(items => {
        const rects = items.map(el => el.getBoundingClientRect());
        return rects.slice(1).map((rect,i) => rect.top-rects[i].bottom);
      });
      console.log(label, gaps.join(', '));
      if (gaps.some(gap => Math.abs(gap-2)>0.1)) failures.push(label);
    }
    await page.locator('[data-dashboard-widget-tab="work"]').click();
    await page.locator('[data-dashboard-widget-tab="instrument"]').hover();
    await check('dashboard','.dashboard-widget-tabs > .menu-item',4);
    await show('projects');
    await check('projects','.project-scope-section > .menu-item');
    for (const kind of ['task','bug']) {
      await show(kind+'s');
      await check(kind+' work','#'+kind+'StructureSection [data-'+kind+'-center-filter]',6);
      const toggle = page.locator('[data-'+kind+'-list-toggle="1"]');
      if (await toggle.getAttribute('aria-expanded')==='false') await toggle.click();
      await check(kind+' lists','#'+kind+'ListItems .task-list-item > .menu-item',3);
    }
    const reviewTab = page.locator('.rail-item[data-tab-shortcut="testcase-review"]');
    const rejectedHeading = page.locator('#testCaseShortcutHeading');
    await reviewTab.click();
    await check('review pending','#pendingReviewList .review-module-item');
    await check('review rejected','#rejectedReviewList .review-module-item');
    assert.ok(await rejectedHeading.isVisible(), 'Review must show the rejected group');
    await show('testcases');
    const cases = '#testCaseStructureSection :is([data-testcase-center-filter],.case-library-modules > button)';
    await check('case modules',cases,7);
    assert.ok(await rejectedHeading.isHidden(), 'The case library must hide the review-only rejected heading');
    await page.locator('[data-testcase-center-filter="all"]').click();
    await check('case collapsed',cases,5);
    await page.locator('[data-testcase-center-filter="responsible"]').click();
    await check('case empty branch',cases,5);
    await reviewTab.click();
    await check('review rejected after returning','#rejectedReviewList .review-module-item');
    assert.ok(await rejectedHeading.isVisible(), 'Returning to review must restore the rejected group');
    await show('documents');
    const docs = '.document-navigation :is(.document-folder-nav-row,.document-child-row,.document-tree-file-row)';
    for (const key of ['project','project/甲','project/甲/乙']) {
      const toggle = key==='project' ? page.locator('[data-folder-expand="project"]')
        : page.locator('[data-folder-select="'+key+'"]').locator('..').locator('[data-folder-expand]');
      if (await toggle.getAttribute('aria-expanded')==='false') await toggle.click();
    }
    await check('document tree',docs,9);
    await page.locator('#documentFolderSearch').fill('文档');
    await check('document search',docs,7);
    await page.locator('#documentFolderSearch').fill('文件夹');
    await check('document filtered branches',docs);
    await page.locator('#documentFolderSearch').fill('');
    await page.locator('[data-folder-expand="project"]').click();
    await check('document roots',docs);
    await show('settings');
    await check('settings','#settingsStructureSection .menu-item');
    await check('other settings','#notificationSettingsSection .menu-item');
    assert.deepEqual(failures,[],'Visible sibling and parent-child menu gaps should all be 2px');
    assert.deepEqual(errors,[]);
  } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
