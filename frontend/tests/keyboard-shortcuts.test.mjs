import test from 'node:test';
import assert from 'node:assert/strict';
import { mountKeyboardShortcuts } from '../keyboard-shortcuts.js';

test('list shortcuts keep local search and quick create and leave Ctrl/Cmd+K alone', () => {
  const doc = new EventTarget();
  const calls = [];
  doc.querySelector = selector => selector.includes('data-view-search-input') ?
    {focus:() => calls.push('focus'), select:() => calls.push('select')} : null;
  mountKeyboardShortcuts({doc, isAuthenticated:() => true, onQuickCreate:() => { calls.push('create'); return true; }});
  const press = (key, modifiers) => {
    const event = Object.assign(new Event('keydown', {cancelable:true}), {key}, modifiers);
    doc.dispatchEvent(event);
    return event.defaultPrevented;
  };
  assert.equal(press('k', {ctrlKey:true}), false);
  assert.equal(press('k', {metaKey:true}), false);
  assert.equal(press('/'), true);
  assert.equal(press('c'), true);
  assert.deepEqual(calls, ['focus', 'select', 'create']);
});
