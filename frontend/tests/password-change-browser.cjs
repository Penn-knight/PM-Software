const assert = require('node:assert/strict');
const path = require('node:path');
const {chromium} = require('playwright');

(async () => {
  const browser = await chromium.launch({channel:'msedge', headless:true});
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(5000);
    const user = {id:1, username:'fixture', company_role:'member', status:'active'};
    const apiData = {
      token:'fixture', user, users:[user], projects:[], members:[], tasks:[], bugs:[],
      permissions:[], versions:[], modules:[], test_cases:[], test_runs:[], notifications:[], activity_logs:[],
    };
    const passwordPath = '/api/v1/auth/me/password';
    const current = 'Fixture-Current7', replacement = 'Fixture-NewPass9';
    const writes = [];
    let reply;
    let finishSave;
    const saving = new Promise(resolve => { finishSave = resolve; });
    await page.addInitScript(user => Object.assign(localStorage, {token:'fixture', user:JSON.stringify(user)}), user);
    await page.route('**/*', async route => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin !== 'http://password.test') return route.abort();
      if (url.pathname === passwordPath) {
        const body = request.postDataJSON();
        writes.push({method:request.method(), body});
        if (reply === 'network') return route.abort('connectionfailed');
        if (reply) return route.fulfill(reply);
        await saving;
        return route.fulfill({json:{updated:true}});
      }
      if (url.pathname.startsWith('/api/')) return route.fulfill({json:apiData});
      return route.fulfill({path:path.join(__dirname, '..', url.pathname === '/' ? 'index.html' : url.pathname)});
    });
    const modal = page.getByRole('dialog', {name:'修改密码'});
    const old = modal.locator('#oldPassword');
    const next = modal.locator('#newPassword');
    const confirm = modal.locator('#confirmPassword');
    const submit = modal.getByRole('button', {name:'提交修改'});
    const alert = modal.getByRole('alert');
    async function openModal() {
      await page.locator('#userAvatarButton').click();
      await page.getByRole('menuitem', {name:'修改密码'}).click();
      await old.waitFor();
      assert.deepEqual(await modal.locator('input').evaluateAll(inputs => inputs.map(input => input.value)), ['', '', '']);
      assert.equal(await modal.locator('[aria-invalid="true"]').count(), 0);
    }
    async function rgb(locator, property) {
      return locator.evaluate(async (el, property) => {
        await Promise.all(el.getAnimations().map(animation => animation.finished));
        const ctx = document.createElement('canvas').getContext('2d');
        ctx.fillStyle = getComputedStyle(el)[property];
        ctx.fillRect(0, 0, 1, 1);
        return Array.from(ctx.getImageData(0, 0, 1, 1).data);
      }, property);
    }
    async function expectFieldError(input, message) {
      const error = modal.getByText(message, {exact:true});
      await error.waitFor();
      assert.equal(await input.getAttribute('aria-invalid'), 'true');
      for (const [element, prop] of [[input, 'borderTopColor'], [input, 'color'], [error, 'color']]) {
        const [r,g,b,a] = await rgb(element, prop);
        assert.ok(a > 0 && r > g + 30 && r > b + 30, message + ' should use a visible red ' + prop);
      }
    }
    async function expectCorrection(input, message, normalBorder) {
      await modal.getByText(message, {exact:true}).waitFor({state:'hidden'});
      assert.notEqual(await input.getAttribute('aria-invalid'), 'true');
      assert.deepEqual(await rgb(input, 'borderTopColor'), normalBorder);
    }
    await page.goto('http://password.test/');
    await openModal();
    const normalOldColor = await rgb(old, 'color');
    await next.focus();
    const normalOldBorder = await rgb(old, 'borderTopColor');
    const normalNext = await rgb(next, 'borderTopColor');
    await confirm.focus();
    const normalConfirm = await rgb(confirm, 'borderTopColor');
    await old.fill(current);
    await next.fill(current);
    await confirm.fill(current);
    await confirm.press('Enter');
    await expectFieldError(next, '新密码不能与旧密码一样');
    assert.equal(writes.length, 0);

    await next.fill(replacement);
    await expectCorrection(next, '新密码不能与旧密码一样', normalNext);
    await confirm.fill('StillDifferent9');
    await expectFieldError(confirm, '两次密码不一致');
    await confirm.press('Enter');
    assert.equal(writes.length, 0);
    await modal.getByRole('button', {name:'取消'}).click();
    await openModal();
    assert.equal(await modal.getByText('两次密码不一致', {exact:true}).isVisible(), false);
    await old.fill('Wrong-Current7');
    await next.fill(replacement);
    await confirm.fill('StillDifferent9');
    await expectFieldError(confirm, '两次密码不一致');
    await confirm.fill(replacement);
    await expectCorrection(confirm, '两次密码不一致', normalConfirm);

    const failures = [
      {reply:{status:400, json:{code:'incorrect_old_password', error:'旧密码不正确'}}, oldInvalid:true},
      {reply:{status:400, json:{code:'incorrect_old_password', error:'Incorrect old password'}}, oldInvalid:true},
      {reply:{status:400, json:{error:'旧密码不正确'}}, oldInvalid:true},
      {reply:{status:400, contentType:'text/plain', body:'旧密码不正确'}, oldInvalid:true},
      {reply:{status:404, contentType:'text/plain', body:'404 page not found'}, message:'改密服务暂不可用，请稍后再试'},
      {reply:{status:503, json:{error:'Service Unavailable'}}},
      {reply:'network'},
      {reply:{status:200, contentType:'text/html', body:'<html>Sign in</html>'}},
      {reply:{status:200, contentType:'application/json', body:'{bad json'}},
      {reply:{status:200, json:{}}},
      {reply:{status:200, json:{updated:false}}},
      {reply:{status:200, json:{updated:'true'}}},
    ];
    for (const [index, failure] of failures.entries()) {
      reply = failure.reply;
      const entered = 'Fixture-Attempt-' + index;
      await old.fill(entered);
      await alert.waitFor({state:'hidden'});
      await submit.click();
      if (failure.oldInvalid) {
        await alert.waitFor();
        assert.equal(await alert.innerText(), '旧密码不正确', JSON.stringify(failure.reply));
        await expectFieldError(old, '旧密码不正确');
        assert.equal(await modal.locator('[aria-invalid="true"]').count(), 1);
      } else {
        await alert.waitFor();
        const message = await alert.innerText();
        if (failure.message) assert.equal(message, failure.message);
        assert.match(message, /[\u4e00-\u9fff]/);
        assert.doesNotMatch(message, /[a-z]|修改成功/i);
        assert.equal(await modal.locator('[aria-invalid="true"]').count(), 0, message);
        assert.deepEqual(await rgb(old, 'borderTopColor'), normalOldBorder);
        assert.deepEqual(await rgb(old, 'color'), normalOldColor);
      }
      assert.equal(await page.getByText('密码修改成功，下次请使用新密码登录', {exact:true}).isVisible(), false);
      assert.equal(await old.inputValue(), entered);
      assert.equal(await next.inputValue(), replacement);
      assert.equal(await confirm.inputValue(), replacement);
      assert.equal(await submit.isEnabled(), true);
      assert.equal(writes.length, index + 1);
      assert.deepEqual(writes[index], {method:'PATCH', body:{old_password:entered, new_password:replacement}});
    }
    reply = null;
    await old.fill(current);
    const requestStarted = page.waitForRequest(request => new URL(request.url()).pathname === passwordPath);
    await submit.click();
    await requestStarted;
    await page.keyboard.press('Enter');
    finishSave();
    await modal.waitFor({state:'hidden'});
    assert.equal(writes.length, failures.length + 1);
    assert.deepEqual(writes.at(-1), {method:'PATCH', body:{old_password:current, new_password:replacement}});
    await openModal();
    console.log('PASS password change validation, error colors, correction, request payloads and clean reopening.');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
