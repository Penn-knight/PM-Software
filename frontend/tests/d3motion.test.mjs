import test from 'node:test';
import assert from 'node:assert/strict';
import {
  D3M_EASE_SETTLE,
  flashButtonConfirmation,
  inclusiveDaySpan,
  parseSvgPoints,
  resamplePolyline,
  rollElementText,
} from '../d3motion.js';
import {
  resolveSegmentedButtonKey,
  resolveSegmentedControlKey,
} from '../nav-sliding-pill.js';

test('D3M_EASE_SETTLE is bounded [0, 1] and monotonically increasing', () => {
  assert.equal(D3M_EASE_SETTLE(0), 0);
  assert.equal(D3M_EASE_SETTLE(1), 1);
  assert.equal(D3M_EASE_SETTLE(-0.5), 0);
  assert.equal(D3M_EASE_SETTLE(1.5), 1);
  let prev = 0;
  for (let i = 1; i <= 20; i++) {
    const v = D3M_EASE_SETTLE(i / 20);
    assert.ok(v >= prev, `expected ${v} >= ${prev}`);
    prev = v;
  }
});

test('parseSvgPoints and resamplePolyline morph cleanly between 7-day and 30-day curves', () => {
  const pts = parseSvgPoints('36,168 180,84 324,120');
  assert.deepEqual(pts, [[36, 168], [180, 84], [324, 120]]);

  const upsampled = resamplePolyline(pts, 5);
  assert.equal(upsampled.length, 5);
  assert.deepEqual(upsampled[0], [36, 168]);
  assert.deepEqual(upsampled[2], [180, 84]);
  assert.deepEqual(upsampled[4], [324, 120]);
  assert.deepEqual(upsampled[1], [108, 126]);

  const downsampled = resamplePolyline(upsampled, 3);
  assert.deepEqual(downsampled, [[36, 168], [180, 84], [324, 120]]);
});

test('inclusiveDaySpan calculates single-day, multi-day, and cross-year spans accurately', () => {
  assert.equal(inclusiveDaySpan('2026-12-28', '2026-12-28'), 1);
  assert.equal(inclusiveDaySpan('2026-12-28', '2026-12-31'), 4);
  assert.equal(inclusiveDaySpan('2026-12-28', '2027-01-02'), 6);
  assert.equal(inclusiveDaySpan('2026-12-31', '2026-12-28'), 1);
});

test('rollElementText falls back cleanly and preserves canonical target text across rapid calls', () => {
  const el = { textContent: '2', dataset: {}, ownerDocument: {} };
  rollElementText(el, '2', '3');
  assert.equal(el.textContent, '3');
  assert.equal(el.dataset.d3mTargetText, '3');
  rollElementText(el, el.dataset.d3mTargetText, '4');
  assert.equal(el.textContent, '4');
  assert.equal(el.dataset.d3mTargetText, '4');
});

test('flashButtonConfirmation degrades gracefully on minimal button stubs', () => {
  const btn = { textContent: '复制链接', dataset: {}, isConnected: true };
  flashButtonConfirmation(btn, { doneLabel: '已复制 ✓', defaultLabel: '复制链接', holdMs: 50 });
  assert.equal(btn.textContent, '已复制 ✓');
  assert.equal(btn.dataset.d3mConfirmed, 'true');
});

test('nav-sliding-pill resolves keys for detail activity tabs, calendar switchers, and topbar bell tabs', () => {
  const fakeDetailTabs = {
    classList: { contains: (c) => c === 'detail-activity-tabs' },
    closest: () => ({ id: 'bugDetailDrawer' }),
  };
  assert.equal(resolveSegmentedControlKey(fakeDetailTabs), 'detail-activity-tabs:bugDetailDrawer');

  const fakePcalSwitch = {
    classList: { contains: (c) => c === 'pcal-view-switch' },
  };
  assert.equal(resolveSegmentedControlKey(fakePcalSwitch), 'pcal-view-switch');

  const fakeBellTabs = {
    classList: { contains: (c) => c === 'topbar-bell-tabs' },
  };
  assert.equal(resolveSegmentedControlKey(fakeBellTabs), 'topbar-bell-tabs');

  assert.equal(resolveSegmentedButtonKey({ dataset: { bugDetailFeedTab: 'comments' } }), 'comments');
  assert.equal(resolveSegmentedButtonKey({ dataset: { taskDetailFeedTab: 'attachments' } }), 'attachments');
  assert.equal(resolveSegmentedButtonKey({ dataset: { pcalViewMode: 'month' } }), 'month');
  assert.equal(resolveSegmentedButtonKey({ dataset: { bellTab: 'mentions' } }), 'mentions');
});
