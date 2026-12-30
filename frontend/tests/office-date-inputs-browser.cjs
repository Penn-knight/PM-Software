const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');

(async () => {
  const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || 'chrome', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, timezoneId: 'Asia/Shanghai' });
    page.setDefaultTimeout(4500);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', route => {
      const { origin, pathname } = new URL(route.request().url());
      if (origin !== 'http://office-dates.test') return route.abort();
      const file = path.join(__dirname, '..', pathname);
      const contentType = { '.css': 'text/css', '.js': 'text/javascript', '.html': 'text/html' }[path.extname(file)];
      if (!contentType || !fs.existsSync(file)) return route.abort();
      return route.fulfill({ body: fs.readFileSync(file), contentType });
    });
    await page.goto('http://office-dates.test/shared-office.html');
    await page.clock.setFixedTime(new Date('2026-10-10T10:00:00+08:00'));
    await page.evaluate(async () => {
      const { openCellReminderDialog } = await import('/document-sheet-extras.js');
      window.sheet = { cells: {} };
      openCellReminderDialog({ editor: document.body, sheet, key: 'A1', change: apply => apply() });
    });
    const panel = page.locator('.global-date-panel');
    const day = date => panel.locator('[data-date="' + date + '"]');
    const outside = () => page.mouse.click(8, 8);
    const field = page.locator('input[name=date]');
    const bounds = await field.boundingBox();
    await field.click({ position: { x: bounds.width - 12, y: 12 } });
    await day('2026-10-13').click();
    await day('2026-10-14').click();
    assert.equal(await field.inputValue(), '2026-10-10');
    await outside();
    await panel.waitFor({ state: 'detached' });
    assert.equal(await field.inputValue(), '2026-10-14');
    assert.deepEqual(await page.evaluate(() => sheet.cells), {});
    await field.press('Enter');
    await day('2026-10-18').click();
    await page.keyboard.press('Escape');
    assert.equal(await panel.count(), 0);
    assert.equal(await field.inputValue(), '2026-10-14');
    await page.getByRole('button', { name: '保存' }).click();
    assert.equal(await page.evaluate(() => sheet.cells.A1.reminder.date), '2026-10-14');

    await page.evaluate(async () => {
      const { createTeamBlock } = await import('/document-word-team.js');
      void createTeamBlock('日程', {});
    });
    await page.getByRole('button', { name: '＋ 新建日程' }).click();
    const start = page.getByLabel('开始时间', { exact: true });
    const end = page.getByLabel('结束时间', { exact: true });
    await start.click();
    await day('2026-10-22').click();
    await panel.locator('input[type=time]').fill('13:45');
    assert.equal(await start.inputValue(), '2026-10-10T11:00');
    assert.equal(await end.inputValue(), '2026-10-10T12:00');
    await outside();
    await panel.waitFor({ state: 'detached' });
    assert.equal(await start.inputValue(), '2026-10-22T13:45');
    assert.equal(await end.inputValue(), '2026-10-22T13:45');
    await end.click();
    await day('2026-10-21').click();
    await outside();
    assert.ok(await panel.getByRole('alert').innerText());
    assert.equal(await end.inputValue(), '2026-10-22T13:45');
    await day('2026-10-24').click();
    await panel.locator('input[type=time]').fill('15:30');
    await outside();
    await panel.waitFor({ state: 'detached' });
    assert.equal(await end.inputValue(), '2026-10-24T15:30');
    await page.getByRole('button', { name: '取消' }).click();

    await page.evaluate(async () => {
      const { openMacPrompt } = await import('/mac-dialog.js');
      window.insertDate = openMacPrompt({ title: '选择日期', inputType: 'date', defaultValue: '2026-10-01' });
    });
    const prompt = page.locator('.mac-sheet-input');
    await prompt.click();
    await day('2026-10-15').click();
    await outside();
    await panel.waitFor({ state: 'detached' });
    assert.equal(await prompt.inputValue(), '2026-10-15');
    await page.locator('.mac-sheet-confirm').click();
    assert.equal(await page.evaluate(() => window.insertDate), '2026-10-15');
    assert.deepEqual(errors, []);
    console.log('Office date drafts passed (sheet reminder, Word schedule, insert date)');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
