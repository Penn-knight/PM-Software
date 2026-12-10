const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');

const hour = 3600;
const day = 24 * hour;
const extension = 30 * 60;
const origin = 'http://session.test';
const user = { id: 1, username: 'member', status: 'active', company_role: 'member' };
const contentTypes = { '.html':'text/html', '.css':'text/css', '.js':'text/javascript', '.mjs':'text/javascript', '.svg':'image/svg+xml' };

function credential(expiry) {
  return Buffer.from(JSON.stringify({
    user_id: user.id, username: user.username, session_id: 'browser-session', expires_at: expiry,
  })).toString('base64url') + '.fixture';
}

async function withSession(browser, run) {
  const start = Math.floor(Date.now() / 1000);
  let now = start;
  const extensions = [];
  const context = await browser.newContext({viewport: {width: 1440, height: 900}});
  context.setDefaultTimeout(7000);
  try {
    await context.route(origin + '/**', async route => {
      const pathname = new URL(route.request().url()).pathname;
      if (pathname === '/api/v1/auth/login') return route.fulfill({json: {user, token: credential(now + day)}});
      if (pathname === '/api/v1/auth/refresh') {
        const headers = route.request().headers();
        const payload = headers.authorization.slice('Bearer '.length).split('.')[0];
        let {expires_at: expiry} = JSON.parse(Buffer.from(payload, 'base64url'));
        if (now >= expiry) return route.fulfill({status: 401, json: {error:'session expired'}});
        if (headers['x-session-activity'] === '1' && expiry - now <= extension) {
          expiry += extension;
          extensions.push(expiry);
        }
        return route.fulfill({json: {user, token: credential(expiry)}});
      }
      if (pathname.startsWith('/api/')) return route.fulfill({json: {user, projects: [], users: [], notifications: []}});
      const file = path.join(__dirname, '..', pathname === '/' ? 'index.html' : pathname);
      return route.fulfill({path: file, contentType: contentTypes[path.extname(file)] || 'application/octet-stream'});
    });

    const page = await context.newPage();
    await page.clock.install({time: start * 1000});
    await page.goto(origin);
    await page.locator('#halo-username').fill(user.username);
    await page.locator('#halo-password').fill('password');
    await page.locator('#halo-submit').click();
    await page.locator('body[data-active-view="dashboard"]').waitFor();
    const expectExpiry = async seconds => {
      await page.waitForFunction(expected => localStorage.getItem('token') === expected, credential(start + seconds));
    };
    await expectExpiry(day);
    async function advance(seconds) {
      now += seconds;
      await page.clock.fastForward(seconds * 1000);
    }
    await run({page, context, advance, expectExpiry, extensions, start});
  } finally {
    await context.close();
  }
}

async function expectNotice(page) {
  const notice = page.locator('#sessionExpiredNotice');
  await notice.waitFor();
  assert.match(await notice.innerText(), /重新登录/);
  assert.equal(await page.locator('body').getAttribute('data-active-view'), 'dashboard');
  const box = await notice.boundingBox();
  assert.ok(box.y >= 0 && box.y < 110, 'expiry message appears near the top');
  assert.ok(Math.abs(box.x + box.width / 2 - page.viewportSize().width / 2) < 4, 'expiry message is centered');
}

async function expectLogin(page) {
  await page.locator('body.is-login').waitFor();
  assert.equal(await page.evaluate(() => localStorage.getItem('token')), null);
}

(async () => {
  const browser = await chromium.launch({channel: process.env.BROWSER_CHANNEL || 'msedge', headless: true});
  try {
    await withSession(browser, async ({page, context, advance, expectExpiry, extensions, start}) => {
      const other = await context.newPage();
      await other.goto(origin);
      await other.locator('body[data-active-view="dashboard"]').waitFor();
      await advance(day - extension - 60);
      await page.keyboard.press('ArrowDown');
      await expectExpiry(day);
      await advance(extension);
      await expectExpiry(day);
      await page.keyboard.press('ArrowDown');
      await expectExpiry(day + extension);
      await page.keyboard.press('ArrowDown');
      await advance(120);
      assert.equal(await other.locator('#sessionExpiredNotice').isVisible(), false);
      await advance(extension - 120);
      await other.keyboard.press('ArrowDown');
      await expectExpiry(day + 2 * extension);
      assert.deepEqual(extensions, [start + day + extension, start + day + 2 * extension]);
      await advance(extension + 61);
      for (const tab of [page, other]) await expectNotice(tab);
      await other.keyboard.press('ArrowDown');
      await expectLogin(other);
    });

    for (const action of ['click', 'reload']) {
      await withSession(browser, async ({page, advance, extensions}) => {
        await advance(day - 60);
        assert.equal(await page.locator('#sessionExpiredNotice').isVisible(), false);
        await advance(61);
        await expectNotice(page);
        await advance(10);
        await expectNotice(page);
        if (action === 'reload') await page.reload();
        else await page.locator('.rail-item[data-view="projects"]').click();
        await expectLogin(page);
        assert.deepEqual(extensions, [], 'an idle page must never renew itself');
      });
    }
    console.log('PASS: 24-hour idle notice, successive 30-minute renewals across tabs, and login on expired click, keyboard or reload.');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
