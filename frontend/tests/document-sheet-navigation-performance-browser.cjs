const assert = require('node:assert/strict');
const path = require('node:path');
const {chromium} = require('playwright');

(async () => {
  const browser = await chromium.launch({channel: 'msedge', headless: true});
  try {
    const page = await browser.newPage({viewport: {width: 1280, height: 800}});
    const origin = 'http://sheet-navigation.test';
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (url.pathname === '/') return route.fulfill({contentType: 'text/html', body: '<main style="height:650px"></main>'});
      return route.fulfill({path: path.join(__dirname, '..', url.pathname)});
    });
    await page.goto(origin);
    const result = await page.evaluate(async () => {
      const {createSpreadsheetEditor} = await import('/document-spreadsheet.js');
      const cells = {};
      for (let row = 1; row <= 2048; row++) {
        for (const col of 'ABCDEFGHIJKLMNOP') cells[col + row] = {t:'n', v:row};
      }
      cells.A1 = {t:'s', v:'navigation benchmark'};
      const sheet = {name:'数据', cells};
      const book = await createSpreadsheetEditor({root:document.querySelector('main'), content:{version:1, order:['s'], sheets:{s:sheet}}});
      const grid = document.querySelector('[role=grid]');
      const coordinate = document.querySelector('[data-sheet-address]');
      let scans = 0;
      const keys = Object.keys, entries = Object.entries;
      const count = fn => object => {
        if (object?.A1?.v === 'navigation benchmark') scans++;
        return fn(object);
      };
      Object.keys = count(keys);
      Object.entries = count(entries);
      try {
        const times = [], positions = [];
        for (let i=0; i<16; i++) {
          const start = performance.now();
          grid.dispatchEvent(new KeyboardEvent('keydown', {key:i%2?'ArrowLeft':'ArrowRight', bubbles:true, cancelable:true}));
          times.push(performance.now()-start);
          positions.push(coordinate.value);
        }
        const initialRows = grid.getAttribute('aria-rowcount');
        book.revealMatch({sheetId:'s', address:'AD3000'});
        const far = [grid.getAttribute('aria-rowcount'), grid.getAttribute('aria-colcount'), coordinate.value];
        book.revealMatch({sheetId:'s', address:'A1'});
        const returned = [grid.getAttribute('aria-rowcount'), grid.getAttribute('aria-colcount'), coordinate.value];
        return {scans, positions, initialRows, far, returned, medianKeyMs:times.sort((a,b)=>a-b)[8]};
      } finally {
        Object.keys = keys;
        Object.entries = entries;
        book.destroy();
      }
    });
    console.log(JSON.stringify(result));
    assert.deepEqual(result.positions, Array.from({length:16},(_,i)=>i%2?'A1':'B1'));
    assert.deepEqual(result.far, ['3015','35','AD3000']);
    assert.deepEqual(result.returned, [result.initialRows,'26','A1']);
    assert.equal(result.scans, 0, 'cursor navigation should reuse the measured worksheet');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
