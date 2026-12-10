const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const {chromium} = require('playwright');

(async () => {
  const browser = await chromium.launch({channel: 'msedge', headless: true});
  try {
    const page = await browser.newPage({viewport: {width: 1500, height: 900}});
    const user = {id: 1, username: 'owner', company_role: 'super_admin', status: 'active'};
    const data = {
      user, token: 'fixture', projects: [{id: 1, name: '测试项目', owner_id: 1}],
      users: [user], members: [user], permissions: [], tasks: [], bugs: [], task_lists: [],
      modules: [], versions: [], test_cases: [], test_runs: [], notifications: [], activity_logs: [], field_configurations: [],
    };
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.addInitScript(user => Object.assign(localStorage, {
      token: 'fixture', user: JSON.stringify(user), activeProjectId: '1', activeView: 'dashboard',
    }), user);
    await page.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.origin !== 'http://controls.test') return route.abort();
      if (url.pathname.startsWith('/api/')) return route.fulfill({json: data});
      const file = path.join(__dirname, '..', url.pathname === '/' ? 'index.html' : url.pathname);
      const contentType = {'.js': 'application/javascript', '.mjs': 'application/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml'}[path.extname(file)];
      return route.fulfill({body: await fs.readFile(file), contentType});
    });
    await page.goto('http://controls.test/');
    const rail = page.locator('.rail-item:visible');
    assert.equal(await rail.count(), 9);
    const unnamed = [];
    async function checkNames(location) {
      const buttons = page.getByRole('button', {name: '', exact: true}).filter({visible: true});
      for (const button of await buttons.all()) unnamed.push([location, await button.evaluate(el => el.outerHTML.slice(0, 180))]);
    }
    let subpages = 0;
    for (const link of await rail.all()) {
      const title = await link.getAttribute('title');
      await link.click();
      await page.locator('.view.active:visible').waitFor();
      await checkNames(title);
      for (const tab of await page.locator('.side-panel .menu-item:visible:not(:disabled)').all()) {
        const label = await tab.innerText();
        await tab.click();
        await checkNames(title + '/' + label);
        subpages++;
      }
    }
    assert.deepEqual(unnamed, [], 'visible buttons need accessible names');
    for (const [title, initial] of [['修改资料','#profileName'], ['修改密码','#oldPassword']]) {
      await page.locator('#userAvatarButton').click();
      await page.getByRole('menuitem', {name: title}).click();
      const modal = page.getByRole('dialog', {name: title});
      assert.equal(await modal.evaluate(() => document.activeElement.id), initial.slice(1), title);
      const close = modal.locator('.modal-close');
      await close.focus();
      await page.keyboard.press('Shift+Tab');
      assert(await modal.locator('button[type=submit]').evaluate(el => el === document.activeElement));
      await page.keyboard.press('Tab');
      assert(await close.evaluate(el => el === document.activeElement));
      await page.keyboard.press('Escape');
      assert(await modal.count() === 0);
      assert(await page.locator('#userAvatarButton').evaluate(el => el === document.activeElement));
    }
    await page.locator('#userAvatarButton').click();
    await page.locator('[data-user-action=theme]').click();
    const theme = page.getByRole('dialog', {name:'外观'});
    await theme.getByRole('button', {name:'暗色', exact:true}).click();
    assert.equal(await page.locator('body').getAttribute('data-appearance'), 'dark');
    await page.getByRole('button', {name:'暗色模式', pressed:true}).click();
    assert.equal(await page.locator('body').getAttribute('data-appearance'), 'light');
    await page.locator('.rail-item[data-view=documents]').click();
    await page.locator('.document-folder-nav-row:has([data-document-folder-add=project])').hover();
    await page.locator('[data-document-folder-add=project]').click();
    const folder = page.getByRole('dialog', {name:'新建文件夹'});
    const create = folder.getByRole('button', {name:'创建', exact:true});
    assert(await create.isDisabled());
    await folder.getByLabel('名称', {exact:true}).fill('示例');
    assert(await create.isEnabled());
    await page.setViewportSize({width: 420, height: 700});
    const bounds = await folder.boundingBox();
    assert(bounds.x >= 0 && bounds.x + bounds.width <= 420);
    await folder.getByLabel('名称', {exact:true}).focus();
    await page.keyboard.press('Tab');
    const description = folder.getByLabel('描述', {exact:true});
    assert(await description.evaluate(el => el === document.activeElement));
    const textFocus = async el => {
      await Promise.all(el.getAnimations().map(animation => animation.finished));
      const style = getComputedStyle(el);
      return [style.outlineStyle, style.boxShadow];
    };
    assert.deepEqual(await description.evaluate(textFocus), ['none', 'none']);
    await create.focus();
    assert.equal(await create.evaluate(el => getComputedStyle(el).outlineStyle), 'solid');
    await page.keyboard.press('Escape');
    assert.equal(await folder.count(), 0);
    await page.goto('http://controls.test/join-enterprise.html');
    for (const field of await page.locator('#joinEnterpriseForm input').all()) {
      await field.focus();
      assert.deepEqual(await field.evaluate(textFocus), ['none', 'none']);
    }
    assert.deepEqual(errors, []);
    console.log(`PASS 9 navigation entries, ${subpages} secondary entries, accessible button names, account keyboard navigation and theme dialog.`);
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
