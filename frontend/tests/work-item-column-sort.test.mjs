import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const app = fs.readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const css = fs.readFileSync(new URL('../styles-ui-system.css', import.meta.url), 'utf8');

test('task and bug headers no longer expose column sorting; toolbar sorting remains', () => {
  assert.doesNotMatch(app, /ColumnSort|sortWorkItemColumns|decorateWorkItemHeaders|data-column-sort-key/);
  assert.doesNotMatch(css, /work-item-column-sort/);
  for (const target of ['task', 'bug']) {
    assert.match(html, new RegExp(`id="${target}SortMenuButton"`));
    assert.match(app, new RegExp(`on\\(elements\\.${target}SortMenu,`));
  }
});
