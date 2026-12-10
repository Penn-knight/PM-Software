const assert = require('node:assert/strict');

// Virtual rows and headings can be replaced on any animation frame. Resolve
// and measure within one browser-side call from the grid that stays mounted.
module.exports = async function gridBox(grid, selector, text) {
  const box = await grid.evaluate((node, {selector, text}) => {
    const target = text === undefined ? node.querySelector(selector)
      : [...node.querySelectorAll(selector)].find(el => el.textContent.trim() === text);
    return target?.getBoundingClientRect().toJSON();
  }, {selector, text});
  assert.ok(box?.width > 0 && box.height > 0, [selector, text].filter(Boolean).join(' ') + ' has visible geometry');
  return box;
};
