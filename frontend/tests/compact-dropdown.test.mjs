import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  compactDropdownAccessibleName,
  compactDropdownOptions,
  computeCompactDropdownMenuWidth,
  shouldEnhanceCompactDropdown,
} from "../compact-dropdown.js";

const selectStub = ({
  hidden = false,
  ariaHidden = null,
  ignored = false,
  dateScope = false,
} = {}) => ({
  hidden,
  matches(selector) {
    if (selector === "select") return true;
    return ignored && selector === "[data-compact-dropdown-ignore]";
  },
  getAttribute(name) {
    return name === "aria-hidden" ? ariaHidden : null;
  },
  closest(selector) {
    return dateScope && selector.includes("data-global-date-panel") ? {} : null;
  },
});

test("ordinary selects are enhanced while hidden and date controls are excluded", () => {
  assert.equal(shouldEnhanceCompactDropdown(selectStub()), true);
  assert.equal(shouldEnhanceCompactDropdown(selectStub({ hidden: true })), false);
  assert.equal(shouldEnhanceCompactDropdown(selectStub({ ariaHidden: "true" })), false);
  assert.equal(shouldEnhanceCompactDropdown(selectStub({ ignored: true })), false);
  assert.equal(shouldEnhanceCompactDropdown(selectStub({ dateScope: true })), false);
});

test("option records preserve values, labels, disabled state, and selection", () => {
  const records = compactDropdownOptions({
    multiple: true,
    options: [
      { value: "a", textContent: " 待处理 ", selected: true, disabled: false },
      { value: "b", textContent: "关闭", selected: false, disabled: true },
    ],
  });

  assert.deepEqual(records, [
    { value: "a", label: "待处理", selected: true, disabled: false },
    { value: "b", label: "关闭", selected: false, disabled: true },
  ]);
});

test("enhanced trigger inherits the native select accessible name", () => {
  const attributes = new Map([["aria-label", "编辑缺陷状态"], ["aria-labelledby", "status-label"]]);
  const select = { getAttribute: name => attributes.get(name) || "" };
  assert.deepEqual(compactDropdownAccessibleName(select), {
    ariaLabel: "编辑缺陷状态",
    ariaLabelledby: "status-label",
  });
});

const moduleSource = readFileSync(new URL("../compact-dropdown.js", import.meta.url), "utf8");

test("mounted dropdowns synchronize native events and own their full lifecycle", () => {
  assert.match(moduleSource, /export function mountCompactDropdowns/);
  assert.match(moduleSource, /dispatchEvent\(new Event\("input", \{ bubbles: true \}\)\)/);
  assert.match(moduleSource, /dispatchEvent\(new Event\("change", \{ bubbles: true \}\)\)/);
  assert.match(moduleSource, /select\.multiple/);
  assert.match(moduleSource, /MutationObserver/);
  assert.match(moduleSource, /pointerdown/);
  assert.match(moduleSource, /Escape/);
  assert.match(moduleSource, /ArrowDown/);
  assert.match(moduleSource, /ArrowUp/);
  assert.match(moduleSource, /Home/);
  assert.match(moduleSource, /End/);
});

test("dynamic enhancement preserves moved selects and mirrors the selected semantic value", () => {
  assert.match(moduleSource, /!controller\.select\.isConnected/);
  assert.match(moduleSource, /trigger\.dataset\.value/);
});

test("dropdown menu width auto-fits longer custom option labels without clipping", () => {
  // Narrow trigger (88px) with longer severity labels like 【S级】致命 (measured 146px)
  assert.equal(
    computeCompactDropdownMenuWidth({ triggerWidth: 88, measuredContent: 146, viewportWidth: 1440 }),
    152,
  );
  // Adds scrollbar clearance when menu scrolls vertically
  assert.equal(
    computeCompactDropdownMenuWidth({ triggerWidth: 88, measuredContent: 146, hasVerticalScrollbar: true, viewportWidth: 1440 }),
    162,
  );
  // Caps at 420px on wide viewports and respects narrow viewports
  assert.equal(
    computeCompactDropdownMenuWidth({ triggerWidth: 100, measuredContent: 520, viewportWidth: 1440 }),
    420,
  );
  assert.equal(
    computeCompactDropdownMenuWidth({ triggerWidth: 100, measuredContent: 360, viewportWidth: 320 }),
    304,
  );
});
