import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeSlidingPillGeometry,
  resolveSegmentedControlKey,
  resolveSegmentedButtonKey,
} from '../nav-sliding-pill.js';

test('computeSlidingPillGeometry accounts for container offset, border, and scroll', () => {
  const container = {
    clientLeft: 1,
    clientTop: 2,
    scrollLeft: 0,
    scrollTop: 40,
    getBoundingClientRect: () => ({ left: 10, top: 100, width: 200, height: 500 }),
  };
  const item = {
    getBoundingClientRect: () => ({ left: 19, top: 222, width: 184, height: 38 }),
  };
  assert.deepEqual(computeSlidingPillGeometry(container, item), {
    x: 8,
    y: 160,
    width: 184,
    height: 38,
  });
});

test('computeSlidingPillGeometry returns null for hidden or zero-sized elements', () => {
  const visible = { getBoundingClientRect: () => ({ left: 0, top: 0, width: 180, height: 40 }) };
  const hidden = { getBoundingClientRect: () => ({ left: 0, top: 0, width: 0, height: 0 }) };
  assert.equal(computeSlidingPillGeometry(hidden, visible), null);
  assert.equal(computeSlidingPillGeometry(visible, hidden), null);
  assert.equal(computeSlidingPillGeometry(visible, null), null);
});

test('resolveSegmentedControlKey and resolveSegmentedButtonKey return stable FLIP identifiers', () => {
  assert.equal(
    resolveSegmentedControlKey({ dataset: { workDisplaySwitch: 'task' }, getAttribute: () => '任务视图切换' }),
    'work-display:task',
  );
  assert.equal(
    resolveSegmentedControlKey({ dataset: {}, getAttribute: (name) => (name === 'aria-label' ? '缺陷分布维度' : null) }),
    'label:缺陷分布维度',
  );
  assert.equal(
    resolveSegmentedButtonKey({ dataset: { distributionMode: 'severity' }, textContent: '严重程度' }),
    'severity',
  );
  assert.equal(
    resolveSegmentedButtonKey({ dataset: { range: '30' }, textContent: '近30天' }),
    '30',
  );
  assert.equal(
    resolveSegmentedButtonKey({ dataset: { displayMode: 'board' }, textContent: '看板' }),
    'board',
  );
});
