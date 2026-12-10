const fs = require('fs');
const path = require('path');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const output = path.resolve('.cache/login-halo');
  fs.mkdirSync(output, { recursive: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors = [], external = [], logins = [];
    let acceptLogin = false, releaseLogin;
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.hostname !== 'login.test') { external.push(url.href); return route.abort(); }
      const name = url.pathname;
      if (name.startsWith('/api/')) {
        if (name === '/api/v1/auth/login') {
          logins.push(route.request().postDataJSON());
          await new Promise(resolve => { releaseLogin = resolve; });
          if (!acceptLogin) return route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ error: 'invalid username or password' }) });
        }
        const user = { id: 7, username: 'demo', display_name: '测试用户', company_role: 'admin' };
        const data = { token: 'test-session', user, projects: [], users: [user], members: [], tasks: [], bugs: [], notifications: [], task_lists: [], permissions: [], field_configurations: [], task_custom_fields: [], modules: [], versions: [], test_cases: [], test_runs: [], activity_logs: [] };
        return route.fulfill({ contentType: 'application/json', body: JSON.stringify(data) });
      }
      const file = path.join(process.cwd(), 'frontend', name === '/' ? 'index.html' : name);
      const types = { '.html': 'text/html', '.js': 'application/javascript', '.mjs': 'application/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp' };
      return route.fulfill({ contentType: types[path.extname(file)] || 'text/plain', body: fs.readFileSync(file) });
    });
    await page.goto('http://login.test/');
    await page.locator('#halo-screen canvas').waitFor();
    await page.locator('.halo-brand-image').evaluate(image => image.decode());
    for (const colorScheme of ['light', 'dark']) {
      await page.emulateMedia({colorScheme});
      await page.waitForFunction(scheme => document.documentElement.dataset.appearance === scheme, colorScheme);
      const palette = await page.locator('#loginView').evaluate(view => {
        const style = selector => getComputedStyle(view.querySelector(selector));
        return {
          scheme:getComputedStyle(view).colorScheme,
          canvas:style('.halo-screen').backgroundColor,
          artworkFilter:style('#halo-screen > div[aria-hidden="true"]').filter,
          card:style('.halo-card').backgroundColor,
          field:style('.halo-input-wrap').backgroundColor,
          button:style('.halo-submit').backgroundColor,
          heading:style('.halo-card h2').color,
        };
      });
      assert.deepEqual(palette, {
        scheme:'dark', canvas:'rgb(8, 7, 6)', artworkFilter:'none', card:'rgb(32, 31, 30)',
        field:'rgb(41, 40, 39)', button:'rgb(212, 181, 130)', heading:'rgb(242, 236, 224)',
      });
    }
    await page.screenshot({ path: path.join(output, 'desktop.png'), fullPage: true });
    assert.equal(await page.locator('[name=username]').first().inputValue(), '');
    assert.equal(await page.locator('#halo-password').inputValue(), '');
    assert.equal(await page.locator('.halo-brand-image').getAttribute('src'), './assets/qforge-project-management-logo-transparent.png');
    assert.equal(await page.locator('#halo-submit').evaluate(button => getComputedStyle(button).height), '48px');
    const loginField = page.locator('#halo-username');
    const frame = loginField.locator('..');
    const border = await frame.evaluate(el => getComputedStyle(el).borderColor);
    await loginField.focus();
    assert.equal(await loginField.evaluate(el => getComputedStyle(el).outlineStyle), 'none');
    assert.deepEqual(await frame.evaluate(el => [getComputedStyle(el).borderColor, getComputedStyle(el).boxShadow]), [border, 'none']);
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'halo-password');
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'halo-password-toggle');
    assert.equal(await page.locator('#halo-password-toggle').evaluate(button => getComputedStyle(button).outlineStyle), 'solid');
    const iconColors = await page.locator('#halo-submit').evaluate(button => ({ button: getComputedStyle(button).color, icon: getComputedStyle(button.querySelector('svg')).color }));
    assert.equal(iconColors.icon, iconColors.button, 'login icons must not inherit the workspace blue palette');
    await page.fill('#halo-username', 'demo');
    await page.fill('#halo-password', 'test-password');
    await page.click('#halo-password-toggle');
    assert.equal(await page.locator('#halo-password').getAttribute('type'), 'text');
    await page.click('#halo-password-toggle');
    assert.equal(await page.locator('#halo-password').getAttribute('type'), 'password');
    await page.click('#halo-forgot');
    assert.match(await page.locator('#halo-login-notice').textContent(), /联系企业管理员/);
    await page.check('#halo-remember');
    await page.click('#halo-submit');
    await page.waitForFunction(() => document.querySelector('#loginForm').getAttribute('aria-busy') === 'true');
    await page.evaluate(() => document.querySelector('#loginForm').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    assert.equal(logins.length, 1, 'pending login must not submit twice');
    assert.deepEqual(logins[0], { username: 'demo', password: 'test-password' });
    releaseLogin();
    await page.locator('#halo-login-notice[data-kind=error]').waitFor();
    assert.equal(await page.locator('#halo-login-notice').textContent(), '用户名或密码错误');
    assert.equal(await page.locator('#halo-submit').isDisabled(), false);
    assert.equal(await page.locator('#loginView').evaluate(view => view.classList.contains('active')), true);
    await page.screenshot({ path: path.join(output, 'error.png'), fullPage: true });
    // Viewports include narrow mobile and a short landscape window.
    for (const [width, height] of [[390,844],[320,740],[844,390],[1920,1080]]) {
      await page.setViewportSize({ width, height });
      await page.waitForTimeout(80);
      const geometry = await page.evaluate(() => ({ width: innerWidth, scroll: document.documentElement.scrollWidth, card: document.querySelector('.halo-card').getBoundingClientRect().toJSON() }));
      assert(geometry.scroll <= width + 1, `horizontal overflow at ${width}`);
      assert(geometry.card.x >= 0 && geometry.card.right <= width, `card must fit ${width}`);
      await page.locator('#halo-motion').scrollIntoViewIfNeeded();
      const footer = await page.locator('#halo-motion').boundingBox();
      assert(footer.y >= 0 && footer.y + footer.height <= height + 1, 'motion control must remain reachable on short screens');
      await page.evaluate(() => window.scrollTo(0, 0));
      if (width === 390) await page.screenshot({ path: path.join(output, 'mobile.png'), fullPage: true });
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.waitForFunction(() => document.querySelector('#halo-motion').getAttribute('aria-pressed') === 'false');
    const fallback = await page.locator('#halo-motion').isDisabled();
    if (!fallback) {
      await page.click('#halo-motion');
      assert.equal(await page.locator('#halo-motion').getAttribute('aria-pressed'), 'true');
      await page.click('#halo-motion');
      assert.equal(await page.locator('#halo-motion').getAttribute('aria-pressed'), 'false');
    }
    acceptLogin = true;
    await page.click('#halo-submit');
    await page.waitForFunction(() => document.querySelector('#loginForm').getAttribute('aria-busy') === 'true');
    releaseLogin();
    await page.waitForFunction(() => document.body.dataset.activeView === 'dashboard');
    assert.equal(await page.locator('#halo-screen canvas').count(), 0, 'background must release its canvas after login');
    assert.equal(await page.locator('#halo-password').inputValue(), '');
    assert.equal(await page.evaluate(() => localStorage.getItem('qforge-login-username')), 'demo');
    assert.equal(await page.evaluate(() => JSON.stringify(localStorage).includes('test-password')), false);
    await page.waitForFunction(() => document.querySelector('#loginForm').getAttribute('aria-busy') === 'false');
    // Logout restores the login background without leaving multiple renderers.
    await page.locator('#logoutButton').evaluate(button => button.click());
    await page.waitForFunction(() => document.body.dataset.activeView === 'login');
    assert.equal(await page.locator('#halo-screen canvas').count(), 1);
    assert.equal(await page.locator('#halo-password').inputValue(), '');
    await page.reload();
    await page.locator('#halo-screen canvas').waitFor();
    assert.equal(await page.locator('#halo-username').inputValue(), 'demo');
    assert.equal(await page.locator('#halo-password').inputValue(), '');
    // WebGL failure must retain a readable form and static supplied background.
    await page.addInitScript(() => {
      const original = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (kind, ...args) {
        return kind === 'webgl' ? null : original.call(this, kind, ...args);
      };
    });
    await page.reload();
    await page.locator('#halo-motion:disabled').waitFor();
    assert.equal(await page.locator('#halo-submit').isVisible(), true);
    await page.screenshot({ path: path.join(output, 'fallback.png'), fullPage: true });
    assert.deepEqual(errors, []);
    assert.deepEqual(external, []);
    console.log('PASS: login success/failure, duplicate submission, password toggle, username memory, logout, reduced motion, fallback, responsive viewports; screenshots:', output);
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
