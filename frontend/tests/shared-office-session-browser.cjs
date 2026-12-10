const assert = require('node:assert/strict');
const {chromium} = require('playwright');
const {withIsolatedApp} = require('./isolated-app.cjs');

async function run(origin) {
  const browser = await chromium.launch({channel:process.env.BROWSER_CHANNEL || 'chrome'});
  try {
    const page = await browser.newPage();
    const auth = await page.request.post(origin + '/api/v1/auth/login', {data:{username:'alice', password:'alice123'}});
    assert.ok(auth.ok());
    const {token, user} = await auth.json();
    const headers = {Authorization:'Bearer ' + token};
    const docs = origin + '/api/v1/projects/1/documents';
    const file = await page.request.post(docs + '/create', {headers, data:{kind:'document', name:'会话验证'}});
    assert.ok(file.ok());
    const {attachment} = await file.json();
    const link = await page.request.put(docs + '/' + attachment.id + '/share-link', {headers, data:{role:'editor'}});
    assert.ok(link.ok());
    const shared = origin + '/shared-office.html#' + (await link.json()).token;
    const editor = page.getByRole('textbox', {name:'文档正文'});
    const notice = page.locator('#sessionExpiredNotice');
    const expires = JSON.parse(Buffer.from(token.split('.')[0], 'base64url')).expires_at * 1000;
    await page.clock.install({time:expires - 60000});
    await page.goto(shared);
    await editor.waitFor();
    assert.equal(await editor.isEditable(), false);
    const signIn = () => page.evaluate(({token,user}) => {
      localStorage.setItem('token',token);
      localStorage.setItem('user',JSON.stringify(user));
    }, {token,user});
    await signIn();
    await page.reload();
    await editor.waitFor();
    assert.equal(await editor.isEditable(), true);
    const renewal = page.waitForResponse(res => res.url().endsWith('/auth/refresh') &&
      res.request().headers()['x-session-activity'] === '1');
    await editor.click();
    assert.ok((await renewal).ok());
    // Only the browser clock is advanced. The real server still sees a fresh login.
    await page.clock.fastForward(65000);
    await notice.waitFor();
    assert.equal(page.url(),shared);
    assert.equal(await notice.evaluate(node => node.matches(':popover-open')), true);
    await page.keyboard.press('A');
    await page.locator('#halo-submit').waitFor();
    assert.equal(await page.evaluate(()=>localStorage.getItem('token')),null);
    await page.goto(shared);
    await editor.waitFor();
    assert.equal(await editor.isEditable(), false);
    assert.equal(await notice.isVisible(), false);

    await page.clock.setSystemTime(expires - 60000);
    await signIn();
    await page.reload();
    await editor.waitFor();
    await editor.fill('会话到期时待保存的文字');
    const wouldBlockReload = () => page.evaluate(() =>
      !window.dispatchEvent(new Event('beforeunload', {cancelable:true})));
    assert.equal(await wouldBlockReload(), true);
    await page.clock.fastForward(65000);
    await notice.waitFor();
    assert.equal(await wouldBlockReload(), false);
    await page.reload();
    await page.locator('#halo-submit').waitFor();
    assert.equal(await page.evaluate(()=>localStorage.getItem('token')),null);
    console.log('PASS shared-office: activity renewal, idle notice above modal, login on input and dirty reload, anonymous access');
  } finally {
    await browser.close();
  }
}

withIsolatedApp(run).catch(error => { console.error(error); process.exitCode = 1; });
