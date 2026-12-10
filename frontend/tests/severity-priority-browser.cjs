const assert = require('node:assert/strict');
const path = require('node:path');
const {chromium} = require('playwright');

const levels = ['blocker', 'critical', 'major', 'minor', 'suggestion'];
const user = {id:1, username:'tester', company_role:'admin', status:'active'};
const grants = {'field:update':true, 'bug:update':true, 'bug:view':true};
const bugs = levels.map((severity, i) => ({
  id:101 + i, project_id:1, title:'缺陷 ' + i, severity, priority:'P' + i,
  status:'new', created_by:1, assignee_id:1,
}));
const configurations = ['severity', 'priority'].map(field => ({
  project_id:1, target:'bug', field_key:field, field_type:'single-select', version:1,
  options:bugs.map((bug, i) => ({
    id:bug[field], label:bug[field], color:'purple', active:true, position:i,
  })),
}));

function colors(locator) {
  return locator.evaluateAll(nodes => nodes.map(node => {
    const {backgroundColor, color} = getComputedStyle(node);
    return [backgroundColor, color];
  }));
}

async function verify(browser, fieldConfigurations) {
  const page = await browser.newPage({viewport:{width:1700, height:900}});
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', event => { if (event.type() === 'error') errors.push(event.text()); });
  page.setDefaultTimeout(6000);
  try {
    await page.addInitScript(user => {
      localStorage.setItem('token','fixture');
      localStorage.setItem('user', JSON.stringify(user));
      localStorage.setItem('activeView','bugs');
      localStorage.setItem('activeProjectId','1');
    }, user);
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin !== 'http://badges.test') return route.abort();
      if (url.pathname.startsWith('/api/')) {
        const bug = bugs.find(row => url.pathname === '/api/v1/bugs/' + row.id);
        return route.fulfill({json:bug ? {bug, comments:[], attachments:[]} : {
          user, token:'fixture', projects:[{id:1,name:'项目',owner_id:1,permission_actor_id:1,effective_permissions:grants}],
          effective_permissions:grants, permissions:[], matrix:{version:1,grants:{}}, users:[user], members:[{user_id:1}], bugs,
          field_configurations:fieldConfigurations, tasks:[], task_lists:[], task_groups:[], bug_groups:[],
          versions:[], modules:[], notifications:[], activity_logs:[], test_cases:[], test_runs:[],
        }});
      }
      const file = path.join(__dirname, '..', url.pathname === '/' ? 'index.html' : url.pathname);
      return route.fulfill({path:file});
    });
    await page.goto('http://badges.test/', {waitUntil:'networkidle'});
    const table = page.locator('#bugRows');
    const severityBadges = table.locator('[data-bug-inline-field="severity"] .status-pill');
    await severityBadges.first().waitFor();
    const priorityBadges = table.locator('[data-bug-inline-field="priority"] .task-priority-badge');
    const rowColors = await colors(priorityBadges);
    assert.equal(new Set(rowColors.map(pair => pair.join('/'))).size, 5);
    assert.deepEqual(await colors(severityBadges), rowColors, 'table badges');

    const menus = {};
    for (const key of ['severity', 'priority']) {
      await table.locator('[data-bug-inline-field="' + key + '"][data-bug-id="101"]').click();
      const trigger = table.locator('.is-editing .compact-dropdown__trigger');
      const menu = page.locator('.compact-dropdown__menu:visible');
      await menu.waitFor();
      menus[key] = await colors(menu.locator('.compact-dropdown__option-label'));
      assert.equal(menus[key].length, 5);
      assert.deepEqual(await colors(trigger.locator('.compact-dropdown__trigger-label')), [menus[key][0]]);
      await page.keyboard.press('Escape');
    }
    assert.deepEqual(menus.severity, menus.priority, 'menu options');
    assert.deepEqual(new Set(menus.severity.map(pair => pair.join('/'))), new Set(rowColors.map(pair => pair.join('/'))));

    await table.locator('[data-bug-detail-trigger][data-bug-id="101"]').press('Enter');
    const drawer = page.locator('#bugDetailDrawer');
    const detailBadge = field => drawer.locator('[data-bug-detail-field="' + field + '"] .bug-detail-field-value > span').first();
    await detailBadge('severity').waitFor();
    assert.deepEqual(await colors(detailBadge('severity')), [menus.priority[0]], 'detail severity');
    assert.deepEqual(await colors(detailBadge('priority')), [menus.priority[0]], 'detail priority');
  } catch (error) {
    if (errors.length) console.error(errors);
    throw error;
  } finally {
    await page.close();
  }
}

(async () => {
  const browser = await chromium.launch({channel:'msedge', headless:true});
  try {
    await verify(browser, []);
    await verify(browser, configurations);
    console.log('Severity and priority colors match in the list, editor, menus and details.');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
