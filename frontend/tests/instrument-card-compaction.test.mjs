import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeInstrumentCards, DEFAULT_INSTRUMENT_CARDS, desiredDetailsRows, gridMarkup} from '../instrument-card-layout.js';

test('first paint preserves saved gaps and the original card order', () => {
  const shifted = ['bug-trend', 'case-summary', 'risk-table'];
  const saved = DEFAULT_INSTRUMENT_CARDS.map(card => Object.freeze(
    shifted.includes(card.id) ? {...card, y:card.y + 2} : {...card}
  )).reverse();
  assert.strictEqual(normalizeInstrumentCards(saved), saved);
  const html = gridMarkup(saved, () => '');
  assert.match(html, /gs-id="bug-trend" gs-x="6" gs-y="6"/);
  assert.match(html, /gs-id="case-summary" gs-x="6" gs-y="11"/);
  assert.match(html, /gs-id="risk-table" gs-x="0" gs-y="17"/);
});

test('removal, moving to a free area and shrinking each leave other cards at their saved positions', () => {
  const blocker = {id:'a', x:0, y:0, w:3, h:6};
  const beside = {id:'b', x:3, y:0, w:3, h:3};
  const chart = {id:'c', x:0, y:6, w:6, h:4};
  const table = {id:'d', x:0, y:10, w:12, h:2};
  for (const first of [[], [{...blocker, x:6}], [{...blocker, h:2}]]) {
    const layout = [...first, beside, chart, table];
    assert.strictEqual(normalizeInstrumentCards(layout), layout);
  }
});

test('legacy one-row metrics get room for two rows and preserve the gap before the chart', () => {
  const saved = [
    {id:'a', type:'risk', x:0, y:0, w:3, h:1},
    {id:'b', type:'open-tasks', x:0, y:1, w:3, h:1},
    {id:'c', type:'task-progress', x:0, y:7, w:6, h:5},
  ];
  const normalized = normalizeInstrumentCards(saved);
  assert.deepEqual(normalized.map(({y,h}) => [y,h]), [[0,2],[2,2],[7,5]]);
  assert.match(gridMarkup(saved, () => ''), /gs-id="c" gs-x="0" gs-y="7"/);
});

test('a legacy card at the canvas limit renders in its original position', () => {
  const saved = [{id:'a', type:'risk', x:0, y:1023, w:3, h:1}];
  assert.strictEqual(normalizeInstrumentCards(saved), saved);
  assert.match(gridMarkup(saved, () => ''), /gs-y="1023" gs-w="3" gs-h="1" gs-min-h="1"/);
});

test('details card keeps compact height for 0-1 rows and expands up to 10 visible rows before scrolling', () => {
  assert.equal(DEFAULT_INSTRUMENT_CARDS.find(card => card.type === 'risk-table').h, 3);
  assert.equal(desiredDetailsRows(3, 0), 3);
  assert.equal(desiredDetailsRows(3, 1), 3);
  assert.equal(desiredDetailsRows(3, 2), 4);
  assert.equal(desiredDetailsRows(3, 7), 8);
  assert.equal(desiredDetailsRows(3, 10), 11);
  assert.equal(desiredDetailsRows(3, 11), 11);
  assert.equal(desiredDetailsRows(3, 30), 11);
  assert.equal(desiredDetailsRows(6, 1), 6);
});

test('default row-2 KPI order places critical-bugs under risk before bug-close-rate', () => {
  const byType = new Map(DEFAULT_INSTRUMENT_CARDS.map(card => [card.type, card]));
  const risk = byType.get('risk');
  const critical = byType.get('critical-bugs');
  const closeRate = byType.get('bug-close-rate');
  const taskRate = byType.get('task-completion');
  const caseRate = byType.get('case-pass-rate');
  assert.deepEqual([risk.x, risk.y], [0, 0]);
  assert.deepEqual([critical.x, critical.y], [0, 2]);
  assert.deepEqual([closeRate.x, closeRate.y], [3, 2]);
  assert.deepEqual([taskRate.x, taskRate.y], [6, 2]);
  assert.deepEqual([caseRate.x, caseRate.y], [9, 2]);
});
