import assert from "node:assert/strict";
import test from "node:test";

import {
  buildBugStructuredDescriptionHTML,
  formatBugStructuredSectionLines,
  insertNewlinesBeforeNumberedItems,
} from "../bug-structured-description.js";

test("insertNewlinesBeforeNumberedItems splits 1、 and 1. markers without breaking version numbers", () => {
  assert.equal(
    insertNewlinesBeforeNumberedItems("1、123131313，2、12313131，3、311313131。"),
    "1、123131313，\n2、12313131，\n3、311313131。",
  );
  assert.equal(
    insertNewlinesBeforeNumberedItems("1.打开1.8.0.0版本 2.点击跳过 3.异常崩溃"),
    "1.打开1.8.0.0版本 \n2.点击跳过 \n3.异常崩溃",
  );
});

test("formatBugStructuredSectionLines formats flush-left numbered lines and defaults empty sections to 1、", () => {
  assert.deepEqual(formatBugStructuredSectionLines(""), ["1、"]);
  assert.deepEqual(formatBugStructuredSectionLines("系统按预期展示或处理"), ["1、"]);
  assert.deepEqual(
    formatBugStructuredSectionLines("1、123131313，2、12313131，3、311313131。"),
    [
      "1、123131313，",
      "2、12313131，",
      "3、311313131。",
    ],
  );
  assert.deepEqual(
    formatBugStructuredSectionLines("1.打开游戏 2.点击跳过"),
    ["1.打开游戏", "2.点击跳过"],
  );
  assert.deepEqual(
    formatBugStructuredSectionLines("单行无编号说明"),
    ["1、单行无编号说明"],
  );
});

test("buildBugStructuredDescriptionHTML renders all 3 flush-left sections with blank spacers", () => {
  const html = buildBugStructuredDescriptionHTML({
    reproduce_steps: "1、123131313，2、12313131，3、311313131。",
    expected_result: "",
    actual_result: "",
  });
  assert.equal(
    html,
    `<div data-pm-rich-text="1">`
      + `<p>复现步骤:</p>`
      + `<p>1、123131313，</p>`
      + `<p>2、12313131，</p>`
      + `<p>3、311313131。</p>`
      + `<p><br></p>`
      + `<p>预期结果:</p>`
      + `<p>1、</p>`
      + `<p><br></p>`
      + `<p>实际结果:</p>`
      + `<p>1、</p>`
      + `</div>`,
  );
  assert.equal(
    buildBugStructuredDescriptionHTML({}),
    `<div data-pm-rich-text="1">`
      + `<p>复现步骤:</p>`
      + `<p>1、</p>`
      + `<p><br></p>`
      + `<p>预期结果:</p>`
      + `<p>1、</p>`
      + `<p><br></p>`
      + `<p>实际结果:</p>`
      + `<p>1、</p>`
      + `</div>`,
  );
});
