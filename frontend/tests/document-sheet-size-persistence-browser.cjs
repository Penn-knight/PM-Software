const assert = require('node:assert/strict');
const path = require('node:path');
const {chromium} = require('playwright');
const JSZip = require('jszip');

(async () => {
  const browser = await chromium.launch({channel:'msedge',headless:true});
  try {
    const page = await browser.newPage();
    const origin = 'http://sizes.test';
    await page.route('**/*',route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (url.pathname === '/') return route.fulfill({contentType:'text/html',body:'<!doctype html><main></main>'});
      return route.fulfill({path:path.join(__dirname,'..',url.pathname)});
    });
    await page.goto(origin);
    const state = await page.evaluate(async () => {
      const {loadLibrary} = await import('/attachment-document-preview.js?v=20261125-native');
      const XLSX = await loadLibrary('XLSX','/vendor/xlsx.full.min.js');
      const {emptySpreadsheet,workbookFor,usedRange,shiftSheet,mergeSpreadsheetContent,rowLimit,columnLimit} =
        await import('/document-spreadsheet-model.js');
      const {styledWorkbookBytes} = await import('/document-spreadsheet-styles.js');
      const base = emptySpreadsheet(), sheet = base.sheets['sheet-1'];
      sheet.cells.A1 = {t:'s',v:'内容'};
      sheet.rows = []; sheet.columns = [];
      // Older models may hold both the original XLSX units and edited CSS pixels.
      sheet.rows[4] = {hpx:95,hpt:12};
      sheet.rows[8] = {hpx:27,hpt:20.25};
      sheet.rows[rowLimit-1] = {hpx:37};
      sheet.columns[4] = {wpx:175,wch:10,width:12};
      sheet.columns[8] = {wpx:101,width:14.48};
      sheet.columns[13] = {wch:18};
      sheet.columns[columnLimit-1] = {wpx:70};
      const extent = usedRange(sheet,true), cellExtent = usedRange(sheet);
      const output = workbookFor(base,XLSX,()=>{});
      const bytes = styledWorkbookBytes(base,output,XLSX);
      shiftSheet(base,'sheet-1','row',rowLimit-2,1);
      shiftSheet(base,'sheet-1','column',columnLimit-2,1);
      const clipped = [sheet.rows.length,sheet.columns.length,sheet.rows[rowLimit],sheet.columns[columnLimit]];
      const source = emptySpreadsheet(), local = structuredClone(source), remote = structuredClone(source);
      local.sheets['sheet-1'].rows = [];
      local.sheets['sheet-1'].rows[27] = {hpx:72};
      remote.sheets['sheet-1'].rows = Array(300).fill(null);
      remote.sheets['sheet-1'].rows[299] = {hpx:84};
      local.sheets['sheet-1'].columns = [{wpx:80}];
      remote.sheets['sheet-1'].columns = [null,{wpx:120}];
      const merged = mergeSpreadsheetContent(source,local,remote);
      const sizes = merged.content.sheets['sheet-1'];
      remote.sheets['sheet-1'].rows[27] = {hpx:48};
      const collision = mergeSpreadsheetContent(source,local,remote);
      return {bytes:Array.from(new Uint8Array(bytes)),extent,cellExtent,clipped,
        merged:[merged.conflict,sizes.rows[27],sizes.rows[299],...sizes.columns],collision:collision.conflict};
    });
    assert.deepEqual(state.extent,{lastRow:1048575,lastColumn:16383});
    assert.deepEqual(state.cellExtent,{lastRow:0,lastColumn:0});
    assert.deepEqual(state.clipped,[1048576,16384,undefined,undefined]);
    assert.deepEqual(state.merged,[false,{hpx:72},{hpx:84},{wpx:80},{wpx:120}]);
    assert.equal(state.collision,true);
    const zip = await JSZip.loadAsync(state.bytes);
    const xml = await zip.file('xl/worksheets/sheet1.xml').async('string');
    const actual = await page.evaluate(async ({xml,bytes}) => {
      const root = new DOMParser().parseFromString(xml,'application/xml');
      const attr = (selector,key) => Number(root.querySelector(selector)?.getAttribute(key));
      const {importSpreadsheet} = await import('/document-spreadsheet-model.js');
      const model = await importSpreadsheet(new Blob([new Uint8Array(bytes)]), window.XLSX);
      const sheet = model.sheets[model.order[0]];
      return {
        cellRange:root.querySelector('dimension').getAttribute('ref'),
        heights:[5,9,1048576].map(i=>attr('row[r="'+i+'"]','ht')),
        widths:[5,9,14,16384].map(i=>attr('col[min="'+i+'"]','width')),
        imported:[sheet.rows[4].hpx,sheet.rows[8].hpt,sheet.rows[1048575].hpx,
          sheet.columns[4].wpx,sheet.columns[8].width,sheet.columns[13].wpx,sheet.columns[16383].wpx]
      };
    },{xml,bytes:state.bytes});
    assert.match(actual.cellRange,/^A1(?::A1)?$/);
    assert.deepEqual(actual.heights,[71.25,20.25,27.75]);
    assert.deepEqual(actual.widths,[25,14.48,Math.round(131/7*256)/256,10]);
    assert.deepEqual(actual.imported,[95,20.25,37,175,14.48,131,70]);
    console.log('PASS independent sizes merge, sparse empty dimensions, XLSX last row and column, pixel/native units and reimport');
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
