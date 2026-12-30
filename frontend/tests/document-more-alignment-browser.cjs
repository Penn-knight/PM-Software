const assert = require('node:assert/strict');
const {chromium} = require('playwright');
const {withIsolatedApp} = require('./isolated-app.cjs');

async function checkMenu(page, kind) {
  await page.locator('#documentCreateButton').click();
  await page.locator('[data-document-create-kind="' + kind + '"]').click();
  const dialog = page.getByRole('dialog', {name: kind === 'document' ? '新建文档' : '新建电子表格'});
  await dialog.getByRole('textbox').fill('菜单对齐测试');
  await dialog.getByRole('button', {name: '创建', exact: true}).click();
  await page.locator('[data-office-more]').click();
  const menu = page.locator('.office-more-picker .office-sheet-more');
  await menu.waitFor();
  const rows = await menu.locator('button:visible').evaluateAll(buttons => buttons.map(button => {
    const box = button.getBoundingClientRect();
    const icon = button.querySelector('svg').getBoundingClientRect();
    const text = button.querySelector('span').getBoundingClientRect();
    const control = button.querySelector('[role=switch], .word-more-options');
    const css = getComputedStyle(button);
    const arrow = getComputedStyle(button, '::after');
    return {
      command: button.dataset.command,
      iconLeft: icon.left - box.left,
      labelLeft: text.left - box.left,
      padding: parseFloat(css.paddingLeft),
      rightGap: control ? box.right - control.getBoundingClientRect().right : null,
      arrowMargin: button.hasAttribute('aria-haspopup') && !control ? arrow.marginInlineStart : null
    };
  }));
  assert.ok(rows.some(row => row.command === 'follow' && row.rightGap !== null));
  assert.ok(rows.some(row => row.command === 'download' && row.arrowMargin !== null));
  assert.ok(rows.some(row => row.command === 'history'));
  for (const row of rows) {
    const message = kind + ' ' + JSON.stringify(row);
    assert.equal(row.iconLeft, row.padding, message);
    assert.equal(row.labelLeft, rows[0].labelLeft, message);
    if (row.rightGap !== null) assert.equal(row.rightGap, row.padding, message);
    if (row.arrowMargin !== null) assert.ok(row.arrowMargin === 'auto' || parseFloat(row.arrowMargin) > 0, message);
  }
  const download = menu.locator('[data-command=download]');
  await download.focus();
  await download.press('ArrowRight');
  const submenu = page.locator('.office-more-picker .office-sheet-submenu');
  await submenu.waitFor();
  const labels = await submenu.locator('button:visible > span:first-child').evaluateAll(items =>
    items.map(item => item.getBoundingClientRect().left - item.parentElement.getBoundingClientRect().left));
  assert.ok(labels.length > 1 && labels.every(left => left === rows[0].padding), JSON.stringify(labels));
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.locator('[data-office-back]').click();
  console.log('PASS', kind, rows.length, 'rows, icon and text offsets', rows[0].iconLeft, rows[0].labelLeft);
}

withIsolatedApp(async origin => {
  const browser = await chromium.launch({channel: process.env.BROWSER_CHANNEL || 'msedge', headless: true});
  try {
    const page = await browser.newPage();
    const login = await page.request.post(origin + '/api/v1/auth/login', {data: {username: 'alice', password: 'alice123'}});
    assert.ok(login.ok());
    await page.addInitScript(({token, user}) => {
      localStorage.setItem('token', token);
      localStorage.setItem('user', JSON.stringify(user));
    }, await login.json());
    await page.goto(origin);
    await page.locator('.rail-item[data-view="documents"]').click();
    await checkMenu(page, 'document');
    await checkMenu(page, 'spreadsheet');
  } finally {
    await browser.close();
  }
}).catch(error => { console.error(error); process.exitCode = 1; });
