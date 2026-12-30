import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  buildBugStructuredDescriptionHTML,
  formatBugStructuredSectionLines,
  insertNewlinesBeforeNumberedItems,
} from "../bug-structured-description.js";

const FRONTEND_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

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

test("buildBugStructuredDescriptionHTML places non-empty precondition section above reproduce_steps in matching format", () => {
  const html = buildBugStructuredDescriptionHTML({
    precondition: "角色等级低于配置解锁等级\n魔印功能开关开启",
    reproduce_steps: "1. 打开角色信息界面，查看魔器系统页签\n2. 点击锁定的魔器系统页签",
    expected_result: "1. 【UI】页签显示锁定态，不可进入；【逻辑】系统未解锁\n2. 【UI】弹出提示“XX级解锁”，XX为配置解锁等级；【逻辑】不跳转界面",
    actual_result: "",
  });
  assert.equal(
    html,
    `<div data-pm-rich-text="1">`
      + `<p>前置条件:</p>`
      + `<p>1、角色等级低于配置解锁等级</p>`
      + `<p>2、魔印功能开关开启</p>`
      + `<p><br></p>`
      + `<p>复现步骤:</p>`
      + `<p>1. 打开角色信息界面，查看魔器系统页签</p>`
      + `<p>2. 点击锁定的魔器系统页签</p>`
      + `<p><br></p>`
      + `<p>预期结果:</p>`
      + `<p>1. 【UI】页签显示锁定态，不可进入；【逻辑】系统未解锁</p>`
      + `<p>2. 【UI】弹出提示“XX级解锁”，XX为配置解锁等级；【逻辑】不跳转界面</p>`
      + `<p><br></p>`
      + `<p>实际结果:</p>`
      + `<p>1、</p>`
      + `</div>`,
  );

  const numberedPreconditionHTML = buildBugStructuredDescriptionHTML({
    precondition: "1. 测试服30级号\n2. 背包持有强化石×10",
    reproduce_steps: "1. 点击强化",
    expected_result: "1. 强化成功",
    actual_result: "",
  });
  assert.ok(
    numberedPreconditionHTML.startsWith(
      `<div data-pm-rich-text="1"><p>前置条件:</p><p>1. 测试服30级号</p><p>2. 背包持有强化石×10</p><p><br></p><p>复现步骤:</p>`,
    ),
  );

  // Blank or whitespace-only precondition must not render an empty 前置条件 section.
  assert.equal(
    buildBugStructuredDescriptionHTML({ precondition: "   \n  " }),
    buildBugStructuredDescriptionHTML({}),
  );
});

test("openBugFromFailedCase passes precondition separately to buildBugStructuredDescriptionHTML", () => {
  const appSource = fs.readFileSync(path.join(FRONTEND_DIR, "app.js"), "utf8");
  const start = appSource.indexOf("async function openBugFromFailedCase(");
  assert.notEqual(start, -1, "openBugFromFailedCase should exist in app.js");
  const snippet = appSource.slice(start, start + 1800);
  assert.doesNotMatch(snippet, /reproduceLines\.push\(`前置条件：/);
  assert.match(snippet, /buildBugStructuredDescriptionHTML\(\{\s*precondition,/);
});
