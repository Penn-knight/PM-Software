// Run with NODE_PATH pointing at the installed Playwright runtime. All requests
// are fulfilled locally; this test never opens a server or listening port.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

(async () => {
  const browser = await chromium.launch({channel: 'chrome', headless: true});
  try {
    const page = await browser.newPage();
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin !== 'http://project-image-cache.test') return route.abort();
      if (url.pathname === '/project-image-cache.js') {
        return route.fulfill({contentType: 'text/javascript', body: fs.readFileSync(path.join(__dirname, '../project-image-cache.js'), 'utf8')});
      }
      return route.fulfill({contentType: 'text/html', body: '<!doctype html><title>Project image cache</title>'});
    });
    await page.goto('http://project-image-cache.test');
    const result = await page.evaluate(async () => {
      const {cacheProjectImages, projectImageSource} = await import('/project-image-cache.js');
      const photo = color => {
        const canvas = document.createElement('canvas');
        canvas.width = 256; canvas.height = 128;
        const context = canvas.getContext('2d'); context.fillStyle = color; context.fillRect(0, 0, 256, 128);
        return canvas.toDataURL();
      };
      const red = photo('#ff0000'), blue = photo('#0000ff');
      const decode = HTMLImageElement.prototype.decode;
      const setItem = Storage.prototype.setItem;
      let decodes = 0, writes = 0, release;
      const gate = new Promise(resolve => { release = resolve; });
      HTMLImageElement.prototype.decode = async function () {
        decodes++;
        if (this.src === red) await gate;
        return decode.call(this);
      };
      Storage.prototype.setItem = function (...args) { writes++; return setItem.apply(this, args); };
      const projects = [{id: 1, image_data: red}, {id: 2, image_data: blue}];
      const broad = cacheProjectImages(projects, 10);
      await new Promise(resolve => setTimeout(resolve, 0));
      const narrow = cacheProjectImages([projects[0]], 10);
      release();
      const changes = await Promise.all([broad, narrow]);
      const initialDecodes = decodes;
      const initialWrites = writes;
      const unchanged = await cacheProjectImages(projects, 10);
      const repeated = {decodes, writes};
      const previews = await Promise.all(projects.map(async project => {
        const image = new Image(); image.src = projectImageSource(project, 10); await decode.call(image);
        return {width: image.naturalWidth, height: image.naturalHeight, source: image.src};
      }));
      await cacheProjectImages([{id: 1, image_data: blue}], 20);
      const account10 = projectImageSource({id: 1}, 10), account20 = projectImageSource({id: 1}, 20);
      await cacheProjectImages([{id: 1, image_data: ''}], 10);
      return {changes, initialDecodes, initialWrites, unchanged, repeated, previews,
        accountsDiffer: account10 !== account20,
        removed: projectImageSource({id: 1}, 10), retained: projectImageSource({id: 1}, 20) === account20};
    });
    assert.deepEqual(result.changes, [true, true]);
    assert.equal(result.initialDecodes, 2);
    assert.equal(result.unchanged, false);
    assert.deepEqual(result.repeated, {decodes: 2, writes: result.initialWrites});
    assert(result.previews.every(preview => preview.width === 64 && preview.height === 32 && preview.source.startsWith('data:image/webp;')));
    assert.equal(result.accountsDiffer, true);
    assert.equal(result.removed, '');
    assert.equal(result.retained, true);
    console.log(JSON.stringify({passed: true, imageDecodes: result.initialDecodes, repeatDecodes: 0, repeatStorageWrites: 0, previewDimensions: '64x32', accountIsolation: true}));
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
