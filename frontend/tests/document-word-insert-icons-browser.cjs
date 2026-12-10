const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const root = path.join(__dirname, '..');
const common = ['任务', '图片', '视频或文件', '表格', '分栏', '高亮块', '同步块', '公式', '模板'];
const drawing = ['画板', '思维导图', '流程图', 'UML 图'];

// A blank icon still has the correct dimensions. Check the painted pixels in its slot.
async function checkIcon(page, icon, label) {
  const screenshot = await icon.screenshot({ timeout: 5000 });
  const ink = await page.evaluate(async base64 => {
    const img = new Image();
    img.src = 'data:image/png;base64,' + base64;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = img.width;
    canvas.height = img.height;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0);
    const { data } = ctx.getImageData(0, 0, img.width, img.height);
    let count = 0;
    for (let i = 0; i < data.length; i += 4) {
      const contrast = Math.max(...[0, 1, 2].map(c => Math.abs(data[i + c] - data[c])));
      if (contrast > 35) count++;
    }
    return count;
  }, screenshot.toString('base64'));
  assert.ok(ink >= 8, label + ' icon is blank (' + ink + ' contrasting pixels)');
}

(async () => {
  const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'chrome', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1450, height: 900 } });
    const styles = fs.readFileSync(path.join(root, 'index.html'), 'utf8')
      .match(/<link\b[^>]*rel="stylesheet"[^>]*>/g).join('\n');
    await page.route('https://insert.test/**', route => {
      const { pathname } = new URL(route.request().url());
      if (pathname === '/') {
        return route.fulfill({
          contentType: 'text/html; charset=utf-8',
          body: '<!doctype html><meta charset="utf-8">' + styles +
            '<body class="ui-a-theme" data-account-theme="apple"><main></main></body>'
        });
      }
      if (pathname === '/document-insert-icons.png') return route.abort();
      return route.fulfill({ path: path.join(root, pathname) });
    });
    await page.goto('https://insert.test/');
    await page.evaluate(async () => {
      const { createWordEditor } = await import('/document-word.js');
      await createWordEditor({
        root: document.querySelector('main'), content: { html: '<p><br></p>' }, readOnly: false,
        onChange() {}, uploadDocumentFile: async () => 'https://insert.test/attachment'
      });
    });
    const body = page.getByRole('textbox', { name: '文档正文' });
    await body.locator('p').first().hover();
    const trigger = page.getByRole('button', { name: '插入内容块' });
    await trigger.click();
    const menu = page.getByRole('menu', { name: '插入内容', exact: true });
    await menu.waitFor();
    const menuOutline = node => getComputedStyle(node).outlineStyle;
    assert.equal(await menu.evaluate(menuOutline), 'none');
    await page.keyboard.press('Escape');
    await trigger.press('Enter');
    assert.ok(await menu.evaluate(node => document.activeElement === node));
    assert.equal(await menu.evaluate(menuOutline), 'none');
    await page.keyboard.press('ArrowDown');
    assert.ok(await menu.evaluate(node => node.contains(document.activeElement) && document.activeElement.matches('button:focus-visible')));
    const basic = ['标题 1', '标题 2', '标题 3', '有序列表', '无序列表', '任务', '代码块',
      '引用', '高亮块', '同步块', '分割线', '链接'];
    for (const name of basic) {
      const item = menu.locator('.word-basic-grid').getByRole('menuitem', { name, exact: true });
      await checkIcon(page, item.locator('.word-insert-icon'), '加号 基础 / ' + name);
    }
    for (const [group, labels] of [['常用', [...common, '按钮']], ['数据', ['电子表格']], ['绘图', drawing]]) {
      for (const name of labels) {
        const item = menu.locator('button[data-group="' + group + '"][aria-label="' + name + '"]');
        await checkIcon(page, item.locator('.word-insert-icon'), '加号 ' + group + ' / ' + name);
      }
    }
    await menu.getByRole('menuitem', { name: '电子表格', exact: true }).click();
    await page.getByRole('menu', { name: '插入选项' })
      .getByRole('menuitem', { name: '2 行 × 3 列', exact: true }).click();
    const sheet = body.locator('table[data-word-sheet]');
    await sheet.waitFor();
    assert.equal(await sheet.locator('td').count(), 6);

    await body.locator('p').last().click();
    await page.keyboard.type('/');
    const slash = page.getByRole('dialog', { name: '快速插入' });
    await slash.waitFor();
    assert.ok(await body.evaluate(node => node === document.activeElement));
    assert.equal(await slash.evaluate(menuOutline), 'none');
    const headings = ['文本', '一级标题', '二级标题', '三级标题', '有序列表', '无序列表', '代码块', '引用', '分隔线', '链接'];
    for (const [group, labels] of [
      ['基础', headings], ['常用', common], ['按钮', ['打开超链接', '创建副本', '关注文档更新']],
      ['数据', ['电子表格']], ['绘图', drawing]
    ]) {
      for (const name of labels) {
        const item = slash.getByRole('region', { name: group, exact: true })
          .getByRole('button', { name, exact: true });
        await checkIcon(page, item.locator('.word-slash-icon'), '斜杠 ' + group + ' / ' + name);
      }
    }
    await slash.getByRole('button', { name: '一级标题', exact: true }).click();
    await body.locator('h1').waitFor({ state: 'attached' });
    console.log('PASS visible insertion icons and commands in both the plus and slash menus with application styles.');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
