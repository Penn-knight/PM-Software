import test from 'node:test';
import assert from 'node:assert/strict';
import { computeRangeSelection } from '../work-item-bulk.js';

test('computeRangeSelection selects and deselects inclusive ranges cleanly', () => {
  const order = [10, 20, 30, 40, 50];
  const r1 = computeRangeSelection(order, 20, 40, true, new Set([20]));
  assert.deepEqual([...r1].sort((a, b) => a - b), [20, 30, 40]);

  const r2 = computeRangeSelection(order, 40, 10, true, new Set([40]));
  assert.deepEqual([...r2].sort((a, b) => a - b), [10, 20, 30, 40]);

  const r3 = computeRangeSelection(order, 20, 30, false, new Set([10, 20, 30, 40]));
  assert.deepEqual([...r3].sort((a, b) => a - b), [10, 40]);
});
