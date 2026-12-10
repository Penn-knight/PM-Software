const fs = require('node:fs');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');

// Browser requests are intercepted; no server or listening port is created.
(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', route => {
      const pathname = new URL(route.request().url()).pathname;
      if (pathname === '/attachment-thumbnail-cache.js') return route.fulfill({ contentType: 'application/javascript', body: fs.readFileSync('frontend/attachment-thumbnail-cache.js') });
      if (pathname === '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Thumbnail cache regression</title>' });
      return route.abort();
    });
    await page.goto('http://thumbnail-cache.test/');
    const generated = await page.evaluate(async () => {
      const { createAttachmentThumbnailCache } = await import('/attachment-thumbnail-cache.js');
      const cache = createAttachmentThumbnailCache();
      const original = document.createElement('canvas'); original.width = 800; original.height = 800;
      const ctx = original.getContext('2d'); ctx.fillStyle = '#27a'; ctx.fillRect(0, 0, 800, 800);
      const blob = await new Promise(resolve => original.toBlob(resolve, 'image/png'));
      const url = URL.createObjectURL(blob);
      const saved = await cache.rememberFromObjectURL(1, 2, 3, url, { isCurrent: () => true });
      const originalStillAvailable = (await fetch(url)).ok;
      const preview = new Image(); preview.src = cache.get(1, 2, 3); await preview.decode();
      URL.revokeObjectURL(url);
      const svgURL = URL.createObjectURL(new Blob(['<svg xmlns="http://www.w3.org/2000/svg" width="800" height="400"><rect width="800" height="400" fill="red"/></svg>'], { type: 'image/svg+xml' }));
      const svgSaved = await cache.rememberFromObjectURL(1, 2, 4, svgURL, { fingerprint: 'svg:1' });
      const raster = new Image(); raster.src = cache.get(1, 2, 4, { fingerprint: 'svg:1' }); await raster.decode();
      URL.revokeObjectURL(svgURL);
      const svgRasterized = svgSaved && /^data:image\/(webp|png|jpeg);base64,/.test(raster.src)
        && raster.naturalWidth === 160 && raster.naturalHeight === 80
        && !localStorage.getItem('attachment-thumbnail-cache:v1').includes('image/svg');
      return { saved, originalStillAvailable, width: preview.naturalWidth, height: preview.naturalHeight, raster: /^data:image\/(webp|png|jpeg);base64,/.test(preview.src), svgRasterized };
    });
    assert.deepEqual(generated, { saved: true, originalStillAvailable: true, width: 96, height: 96, raster: true, svgRasterized: true });
    await page.reload();
    const restored = await page.evaluate(async () => {
      const { createAttachmentThumbnailCache } = await import('/attachment-thumbnail-cache.js');
      const cache = createAttachmentThumbnailCache();
      const source = cache.get(1, 2, 3);
      const image = new Image(); image.src = source; await image.decode();
      const isolated = !cache.get(2, 2, 3) && !cache.get(1, 3, 3);
      const record = JSON.parse(localStorage.getItem('attachment-thumbnail-cache:v1'));
      cache.clearAccount(1);
      return { restored: source.startsWith('data:image/'), width: image.naturalWidth, height: image.naturalHeight,
        isolated, savedAt: Number.isFinite(record.entries[0].savedAt), cleared: !cache.get(1, 2, 3) };
    });
    assert.deepEqual(restored, { restored: true, width: 96, height: 96, isolated: true, savedAt: true, cleared: true });
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ generated, restored }));
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
