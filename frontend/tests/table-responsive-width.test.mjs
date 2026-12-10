import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
const source = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const css = readFileSync(new URL('../styles-ui-system.css', import.meta.url), 'utf8');
const start = source.indexOf('function refitGlobalColumnResizers()');
const body = source.slice(start, source.indexOf('\non(window, "resize"', start));

test('window resize preserves column preferences and scrolls overflow for every registered table', () => {
  const widths = new Map([['name', 320], ['platforms', 180], ['priority', 100]]);
  const headers = [...widths].map(([key, width]) => ({ hidden: false, key, style: {}, getBoundingClientRect: () => ({ width }) }));
  let available = 380;
  let renderedWidth = 0;
  const table = { dataset: { globalColumnResizeTable: 'bugs' }, getBoundingClientRect: () => ({ width: 600 }), closest: () => ({ clientWidth: available }) };
  const ctx = vm.createContext({ activeGlobalColumnResize: null, $: () => ({}), $$: selector => selector.startsWith('table') ? [table] : headers, globalColumnWidthsForTable: () => widths, globalColumnResizeMinWidth: 40, globalColumnKeyForHeader: h => h.key, synchronizeGlobalColumnResizeTableWidth: () => { renderedWidth = [...widths.values()].reduce((a,b) => a+b,0); } });
  vm.runInContext(body, ctx);
  for (const size of [380, 1200, 500]) {
    available = size;
    ctx.refitGlobalColumnResizers();
    assert.deepEqual([...widths.values()], [320,180,100], 'resize must not rewrite saved/manual widths');
    assert.equal(renderedWidth, 600);
  }
});

test('defect table starts with readable widths even when first opened in a narrow window', () => {
  assert.match(css, /#bugTable\s+th\s*\{[^}]*width:\s*120px/);
  assert.match(css, /#bugTable\s+th\[data-bug-column-key="name"\]\s*\{[^}]*width:\s*300px/);
  assert.match(css, /#bugTable\s+th\[data-bug-column-key="platforms"\]\s*\{[^}]*width:\s*180px/);
});
