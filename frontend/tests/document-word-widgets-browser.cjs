const assert = require('node:assert/strict');
const path = require('node:path');
const http = require('node:http');
const fs = require('node:fs/promises');
const {chromium} = require('playwright');

(async function () {
  const browser = await chromium.launch({channel: process.env.BROWSER_CHANNEL || 'chrome'});
  const server = http.createServer(async (request, response) => {
    const pathname = new URL(request.url, 'http://localhost').pathname;
    if (pathname === '/') {
      response.setHeader('Content-Type','text/html; charset=utf-8');
      response.end('<link rel="stylesheet" href="/document-office.css"><link rel="stylesheet" href="/document-word-widgets.css"><style>body{margin:0}main{height:100vh}</style><main></main>');
      return;
    }
    if (!/^\/(?:[\w-]+\.(?:js|css)|vendor\/[\w.-]+\.js)$/.test(pathname)) { response.writeHead(404).end(); return; }
    try {
      response.setHeader('Content-Type', pathname.endsWith('.css') ? 'text/css' : 'text/javascript');
      response.end(await fs.readFile(path.join(__dirname, '..', pathname)));
    } catch { response.writeHead(404).end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const tab = await browser.newPage();
    tab.on('pageerror', error => console.error(error.message));
    await tab.goto('http://127.0.0.1:' + server.address().port);
    await tab.evaluate(async () => {
      const {createWordEditor} = await import('/document-word.js');
      window.mount = async readOnly => {
        const content = window.editor?.getContent() || {html: '<h2>编辑指南</h2><p><br></p>'};
        window.editor?.destroy();
        window.editor = await createWordEditor({root: document.querySelector('main'), content, author: '测试', readOnly, onChange() {}});
      };
      await window.mount(false);
    });
    const insert = async name => {
      await tab.locator('[data-word-editor] > p').last().hover();
      await tab.getByRole('button', {name: '插入内容块', exact:true}).click();
      await tab.getByRole('menuitem', {name, exact: true}).click();
    };
    await insert('目录导航');
    await tab.getByRole('navigation', {name:'目录导航'}).getByRole('button', {name: '编辑指南'}).waitFor();
    await insert('倒计时');
    assert.deepEqual(await tab.locator('.word-widget-count small').allTextContents(), ['天','时','分','秒']);
    await tab.getByRole('button', {name:'编辑倒计时'}).click();
    await tab.getByLabel('目标时间').fill('2030-12-31T23:59');
    await tab.getByRole('button', {name:'确定',exact:true}).click();
    await tab.locator('.word-widget-count + time').filter({hasText:'2030'}).waitFor();
    await insert('HTML 块');
    const html = tab.getByRole('region', {name:'HTML 块'});
    const preview = tab.frameLocator('iframe[title="HTML 块"]');
    await html.getByRole('heading', {name:'欢迎使用 HTML 块'}).waitFor();
    assert.equal(await tab.getByRole('dialog').count(), 0);
    const geometry = await html.evaluate(panel => {
      panel.style.inlineSize = '818px';
      const bounds = panel.getBoundingClientRect();
      const relative = selector => {
        const box = panel.querySelector(selector).getBoundingClientRect();
        return [box.x-bounds.x, box.y-bounds.y, box.width, box.height].map(Math.round);
      };
      const result = {height:bounds.height, heading:relative('.word-html-heading'), description:relative('p'), upload:relative('.word-html-upload')};
      panel.style.removeProperty('inline-size');
      return result;
    });
    assert.deepEqual(geometry,{height:368,heading:[25,25,572,27],description:[25,66,768,24],upload:[25,106,768,237]});
    await html.getByRole('button', {name:'进入全屏'}).click();
    await html.getByRole('button', {name:'退出全屏'}).click();
    const selected = tab.waitForEvent('filechooser');
    await html.getByRole('button', {name:'拖拽 HTML 文件到这里，或点击上传'}).click();
    await (await selected).setFiles({name:'计划.html', mimeType:'text/html',
      buffer:Buffer.from('<!doctype html><style>h2{color:rgb(20,80,155)}</style><article><h2>计划</h2><p>九月上线</p></article>')});
    await preview.getByRole('heading', {name:'计划'}).waitFor();
    assert.equal(await preview.locator('h2').evaluate(el => getComputedStyle(el).color),'rgb(20, 80, 155)');
    const drop = async (name, value) => html.evaluate((el, [filename, source]) => {
      const transfer = new DataTransfer();
      transfer.items.add(new File([source],filename));
      el.dispatchEvent(new DragEvent('drop', {dataTransfer:transfer,bubbles:true,cancelable:true}));
    }, [name,value]);
    await drop('错误.txt', '无效');
    await html.getByRole('status').getByText('请选择 HTML 文件（.html 或 .htm）').waitFor();
    await preview.getByRole('heading', {name:'计划'}).waitFor();
    await drop('新版.htm', '<article><h2>新计划</h2><p>九月上线</p></article><script type="application/json">{}</script><!--' + 'a'.repeat(110000) + '-->');
    await preview.getByRole('heading', {name:'新计划'}).waitFor();
    assert.equal(await preview.locator('script').count(),0);
    await tab.evaluate(() => window.mount(false));
    await preview.getByText('九月上线').waitFor();
    await html.getByRole('button',{name:'编辑HTML 块'}).click();
    await tab.getByLabel('HTML 代码').fill('<h2>九月计划</h2>');
    await tab.getByRole('button', {name:'确定',exact:true}).click();
    await preview.getByRole('heading', {name:'九月计划'}).waitFor();
    await insert('文本绘图');
    await tab.getByLabel('Mermaid 代码').fill('flowchart LR\nA[计划] --> B[上线]');
    await tab.frameLocator('iframe[title="文本绘图"]').locator('svg').waitFor();
    const panel = tab.getByRole('menu', {name: '插入选项'});
    await insert('Jira');
    await panel.getByRole('menuitem', {name:'Jira 问题'}).click();
    await tab.getByText('当前项目尚未连接 Jira，无法读取工作项。').waitFor();
    await tab.getByRole('button', {name: '关闭', exact: true}).click();
    await insert('内嵌网页');
    await panel.getByRole('menuitem', {name:'CodePen'}).click();
    await tab.getByRole('dialog', {name:'内嵌网页'}).getByRole('textbox', {name:'链接'}).fill('https://codepen.io/sample/pen/abc');
    await tab.getByRole('button', {name:'确定',exact:true}).click();
    await tab.getByRole('button', {name:'加载网页'}).waitFor();
    await tab.evaluate(() => window.mount(false));
    assert.equal(await tab.getByRole('link', {name:'CodePen'}).getAttribute('href'),'https://codepen.io/sample/pen/abc');
    await insert('网页卡片');
    const card = tab.getByRole('dialog', {name:'网页卡片'});
    await card.getByPlaceholder('https://...').fill('https://example.org/plan');
    await card.getByRole('button', {name: '确认'}).click();
    await tab.getByRole('link', {name:'example.org'}).waitFor();
    await insert('订阅号文章');
    await tab.getByRole('searchbox', {name:'搜索文章'}).fill('公告');
    await tab.getByText('暂无内容', {exact:true}).waitFor();
    assert.equal(await tab.getByRole('button', {name:'插入',exact:true}).isEnabled(),false);
    await tab.getByRole('dialog').getByRole('button', {name:'关闭'}).click();
    await tab.evaluate(() => window.mount(true));
    await tab.getByRole('button', {name: '编辑HTML 块'}).waitFor({state: 'detached'});
    assert.equal(await tab.locator('iframe[title="HTML 块"]').getAttribute('sandbox'), '');
    assert.equal(await html.getByRole('button',{name:'更换 HTML 文件'}).count(),0);
    await drop('只读.htm', '<h2>错误</h2>');
    await preview.getByRole('heading',{name:'九月计划'}).waitFor();
    await html.getByRole('button', {name:'进入全屏'}).click();
    await html.getByRole('button', {name:'退出全屏'}).click();
    await tab.evaluate(() => window.mount(false));
    await insert('HTML 块');
    await tab.evaluate(() => window.mount(true));
    await tab.getByRole('heading',{name:'欢迎使用 HTML 块'}).waitFor();
    assert.equal(await tab.getByRole('button',{name:'拖拽 HTML 文件到这里，或点击上传'}).count(),0);
    console.log('PASS document widget insertion, live navigation, HTML preview, persistence and reading mode.');
  } finally { server.close(); await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
