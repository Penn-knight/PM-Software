const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const frontend = path.resolve(__dirname, '..');
const origin = 'http://dialogs.test';
const inviteUrl = origin + '/join-enterprise.html#fixture';
const desktop = { width: 1440, height: 900 };
const narrow = { width: 375, height: 667 };

async function assertTopCentered(dialog, viewport) {
  const box = await dialog.boundingBox();
  assert.ok(box && box.width > 0 && box.height > 0, 'Dialog must be visible');
  const right = viewport.width - box.x - box.width;
  const bottom = viewport.height - box.y - box.height;
  assert.ok(Math.min(box.x, box.y, right, bottom) > 0, 'Dialog must fit inside the viewport');
  assert.ok(Math.abs(box.x - right) <= 1, `Horizontal margins differ: ${box.x} / ${right}`);
  const expectedTop = Math.min(48, Math.max(16, viewport.height * 0.04));
  assert.ok(Math.abs(box.y - expectedTop) <= 1, `Expected a top margin of ${expectedTop}px, got ${box.y}px`);
}

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  try {
    const page = await browser.newPage({ viewport: desktop });
    // Preserve the production order of all stylesheets without booting a session.
    const entry = fs.readFileSync(path.join(frontend, 'index.html'), 'utf8');
    const head = entry.slice(0, entry.indexOf('</head>') + '</head>'.length);
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (url.pathname === '/') {
        return route.fulfill({
          contentType: 'text/html; charset=utf-8',
          body: head + '<body class="ui-a-theme"><button id="opener">打开弹窗</button></body></html>',
        });
      }
      return route.fulfill({ path: path.join(frontend, url.pathname) });
    });
    await page.goto(origin);
    const cases = [
      { method: 'openMacCopyLink', options: { title: '企业邀请链接', message: '此链接可用于加入企业。', url: inviteUrl } },
      { method: 'openMacConfirm', options: { title: '确认修改', message: '是否保存修改？' } },
      { method: 'openMacPrompt', options: { title: '重命名', label: '名称', defaultValue: '原名称' } },
    ];
    for (const { method, options } of cases) {
      for (const initial of [desktop, narrow]) {
        const resized = initial === desktop ? narrow : desktop;
        await page.setViewportSize(initial);
        await page.locator('#opener').focus();
        await page.evaluate(async ({ method, options }) => {
          const dialogs = await import('/mac-dialog.js');
          window.dialogResult = dialogs[method](options);
        }, { method, options });
        const dialog = page.getByRole('dialog', { name: options.title });
        await dialog.waitFor();
        await assertTopCentered(dialog, initial);
        if (method === 'openMacCopyLink' && initial === desktop) {
          for (const size of [{ width: 667, height: 375 }, { width: 1440, height: 1350 }]) {
            await page.setViewportSize(size);
            await assertTopCentered(dialog, size);
          }
        }
        await page.setViewportSize(resized);
        await assertTopCentered(dialog, resized);

        let expected;
        if (method === 'openMacCopyLink') {
          assert.equal(await dialog.getByRole('textbox').inputValue(), inviteUrl);
          if (initial === desktop) await page.keyboard.press('Escape');
          else await dialog.getByRole('button', { name: '关闭', exact: true }).first().click();
          expected = false;
        } else if (method === 'openMacPrompt') {
          await dialog.getByRole('textbox').fill('新名称');
          await page.keyboard.press('Enter');
          expected = '新名称';
        } else {
          await page.keyboard.press('Enter');
          expected = true;
        }
        await dialog.waitFor({ state: 'detached' });
        assert.equal(await page.evaluate(() => window.dialogResult), expected);
        assert.equal(await page.evaluate(() => document.activeElement.id), 'opener');
      }
    }
    console.log('PASS copy-link, confirmation and prompt dialogs stay horizontally centered near the top at open and resize, with keyboard and focus restoration.');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
