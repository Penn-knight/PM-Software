const assert = require('node:assert/strict');
const {chromium} = require('playwright');
const {withIsolatedApp} = require('./isolated-app.cjs');

async function verify(origin) {
  const browser = await chromium.launch({channel:'chrome', headless:true});
  try {
    const context = await browser.newContext({colorScheme:'light', reducedMotion:'reduce'});
    const page = await context.newPage();
    const errors = [];
    context.on('weberror', error => errors.push(error.error().message));
    const toggle = page.getByRole('button', {name:'暗色模式'});
    const mode = async (tab, value) => {
      await tab.waitForFunction(value => document.documentElement.dataset.appearance === value &&
        document.body?.dataset.appearance === value && getComputedStyle(document.documentElement).colorScheme === value, value);
    };
    async function checkToggleShape() {
      const shape = await toggle.evaluate(button => {
        const {width, height} = button.getBoundingClientRect();
        return {width, height, radius:getComputedStyle(button).borderRadius};
      });
      assert.deepEqual(shape, {width:34, height:34, radius:'50%'});
    }
    async function checkWorkspaceColors(surface, canvas, accentText) {
      await page.locator('#dashboardView .dashboard-widget-tab-active .dashboard-widget').waitFor();
      const actual = await page.evaluate(() =>
        Object.fromEntries(['.rail', '.topbar', '.side-panel', '#dashboardView', '#dashboardView .dashboard-widget-tab-active .dashboard-widget', '#appearanceToggle'].map(selector =>
          [selector, getComputedStyle(document.querySelector(selector)).backgroundColor])));
      assert.deepEqual(actual, {'.rail':surface, '.topbar':surface, '.side-panel':canvas, '#dashboardView':canvas,
        '#dashboardView .dashboard-widget-tab-active .dashboard-widget':canvas, '#appearanceToggle':surface});
      const activeIcons = await page.evaluate(() => ({
        rail:getComputedStyle(document.querySelector('.rail-item.active .nav-icon rect')).stroke,
        railDetail:getComputedStyle(document.querySelector('.rail-item.active .nav-icon-accent')).stroke,
        tree:getComputedStyle(document.querySelector('[data-dashboard-widget-tab].active .menu-icon')).backgroundColor,
      }));
      assert.deepEqual(activeIcons, {rail:accentText, railDetail:accentText, tree:accentText});
    }
    async function choose(value) {
      await page.locator('#userAvatarButton').click();
      await page.locator('[data-user-action="theme"]').click();
      const dialog = page.getByRole('dialog', {name:'外观'});
      await dialog.getByRole('button', {name:value, exact:true}).click();
      await dialog.waitFor({state:'hidden'});
    }
    async function login(username) {
      await page.locator('#halo-username').fill(username);
      await page.locator('#halo-password').fill(username + '123');
      await page.locator('#halo-submit').click();
      await toggle.waitFor();
    }
    async function logout() {
      await page.locator('#userAvatarButton').click();
      await page.locator('#logoutButton').click();
      await page.locator('#halo-username').waitFor();
    }

    await page.goto(origin);
    await mode(page, 'light');
    await login('alice');
    await checkToggleShape();
    await checkWorkspaceColors('rgb(255, 255, 255)', 'rgb(248, 249, 252)', 'rgb(29, 78, 216)');
    await toggle.focus();
    await page.keyboard.press('Space');
    await mode(page, 'dark');
    assert.equal(await toggle.getAttribute('aria-pressed'), 'true');
    await checkToggleShape();
    assert.equal(await toggle.evaluate(button => button.matches(':focus-visible') && getComputedStyle(button).outlineStyle === 'solid'), true);
    await checkWorkspaceColors('rgb(17, 21, 31)', 'rgb(9, 11, 16)', 'rgb(123, 165, 250)');
    assert.equal(await page.evaluate(() => document.documentElement.classList.contains('appearance-changing')), false);

    const second = await context.newPage();
    // The preference must be effective even before the deferred application can restore this account.
    await second.route('**/app.js?*', route => route.abort());
    await second.goto(origin);
    await mode(second, 'dark');

    await toggle.click();
    await mode(page, 'light');
    await mode(second, 'light');
    await second.close();
    await choose('跟随系统');
    await page.emulateMedia({colorScheme:'dark'});
    await mode(page, 'dark');
    await choose('亮色');
    await mode(page, 'light');
    await logout();
    await mode(page, 'dark');
    await login('bob');
    await mode(page, 'dark');
    await logout();
    await login('alice');
    await mode(page, 'light');
    await page.reload();
    await toggle.waitFor();
    await mode(page, 'light');
    await page.setViewportSize({width:390, height:844});
    await checkToggleShape();
    const [switchBox, avatarBox] = await Promise.all([toggle.boundingBox(), page.locator('#userAvatarButton').boundingBox()]);
    assert.ok(switchBox.x >= 0 && switchBox.x + switchBox.width <= avatarBox.x && avatarBox.x + avatarBox.width <= 390);
    await toggle.click();
    await mode(page, 'dark');

    assert.deepEqual(errors, []);
    console.log('PASS appearance toggle, keyboard, system changes, reduced motion, account isolation, shared tabs and pre-module startup');
  } finally {
    await browser.close();
  }
}

withIsolatedApp(verify).catch(error => { console.error(error); process.exitCode = 1; });
