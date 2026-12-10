# 缺陷新建纵向弹窗与富文本 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 将“+ 新建缺陷”改为完整的纵向字段弹窗，删除缺陷表格快捷新建，并让描述与复现步骤在新建和编辑时安全地保留富文本格式。

**Architecture:** 保留现有 `bugCreateModal`、缺陷 API、附件草稿和主体/附件分阶段提交状态机；新增一个无第三方依赖的 `bug-rich-text.js`，集中负责规范化、白名单清理、纯文本转换和编辑器控制。`app.js` 只负责弹窗生命周期、项目默认值、提交意图和富文本实例编排，HTML/CSS 负责固定头尾、逐行字段和响应式布局。

**Tech Stack:** 原生 HTML/CSS、浏览器 ES modules、原生 Selection/Range 与 `contenteditable`、Node.js `node:test`、Go 后端现有字符串字段。

---

## 执行安全约束

- 当前共享工作区在编写本计划时已有用户改动：`frontend/index.html`、`frontend/styles-ui-system.css`、`frontend/tests/ui-design-system.test.mjs` 已修改，`frontend/app.js` 未被 Git 跟踪。
- 实施前先运行 `git status --short` 并保存输出；不得 reset、checkout、clean 或覆盖这些既有内容。
- 本计划各任务以聚焦测试和 `git diff --check` 作为检查点。除非用户另行提供干净基线并明确授权，否则不得暂存或提交前端业务文件。
- 只允许删除缺陷快捷新建代码；任务中心的 `taskQuickCreate*` 状态、渲染器、回车和空白点击逻辑必须保持不变。
- 已确认设计规格：`docs/superpowers/specs/2026-08-18-bug-create-modal-vertical-rich-text-design.md`。

## 文件结构

- Create: `frontend/bug-rich-text.js` — 纯富文本格式合同、白名单清理、纯文本转换、命令分派和可复用编辑器实例。
- Create: `frontend/tests/bug-rich-text.test.mjs` — 直接执行富文本模块的安全、兼容、命令与实例行为测试。
- Modify: `frontend/index.html` — 删除缺陷快捷行，重排 15 个新建字段，为新建/编辑表单增加富文本宿主，提供双提交按钮。
- Modify: `frontend/styles-ui-system.css` — 新建弹窗固定头尾、逐行字段、胶囊选项、上传预览、富文本工具栏、全屏和窄屏布局。
- Modify: `frontend/app.js` — 导入富文本模块，删除缺陷快捷新建状态，增加弹窗生命周期、默认值、富文本同步和双提交意图。
- Modify: `frontend/tests/ui-design-system.test.mjs` — 更新旧快捷新建合同，增加真实函数执行的弹窗、项目切换、提交所有权和布局回归测试。

### Task 1: 建立安全的富文本值合同

**Files:**
- Create: `frontend/bug-rich-text.js`
- Create: `frontend/tests/bug-rich-text.test.mjs`

- [ ] **Step 1: 写入富文本规范化和纯文本转换的失败测试**

创建 `frontend/tests/bug-rich-text.test.mjs`，使用 data URL 直接导入浏览器模块，使测试真正执行导出函数：

```js
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const directory = path.dirname(fileURLToPath(import.meta.url));
const modulePath = path.resolve(directory, "../bug-rich-text.js");
const moduleSource = readFileSync(modulePath, "utf8");
const richText = await import(`data:text/javascript;charset=utf-8,${encodeURIComponent(moduleSource)}`);

test("bug rich text normalizes legacy plain text without executing markup", () => {
  assert.equal(
    richText.normalizeBugRichText('第一行\n<img src=x onerror="alert(1)">'),
    '<div data-pm-rich-text="1"><p>第一行</p><p>&lt;img src=x onerror=&quot;alert(1)&quot;&gt;</p></div>',
  );
});

test("bug rich text keeps only the approved tags styles and links", () => {
  const input = '<div data-pm-rich-text="1"><h2>标题</h2><span style="font-size:18px;color:#246bfd;background-color:#fff3bf;position:fixed" onclick="x()">正文</span><a href="https://example.com" onmouseover="x()">链接</a><a href="javascript:alert(1)">危险</a><script>alert(1)</script></div>';
  assert.equal(
    richText.normalizeBugRichText(input),
    '<div data-pm-rich-text="1"><h2>标题</h2><span style="font-size:18px;color:#246bfd;background-color:#fff3bf">正文</span><a href="https://example.com/" target="_blank" rel="noopener noreferrer">链接</a>危险</div>',
  );
});

test("bug rich text rejects encoded and non-http link schemes", () => {
  for (const href of ["java&#x73;cript:alert(1)", "data:text/html,x", "//example.com/path", "/relative"]){
    const output = richText.normalizeBugRichText(`<div data-pm-rich-text="1"><a href="${href}">链接</a></div>`);
    assert.equal(output, '<div data-pm-rich-text="1">链接</div>');
  }
});

test("bug rich text converts normalized and legacy values to readable plain text", () => {
  assert.equal(
    richText.bugRichTextToPlainText('<div data-pm-rich-text="1"><h2>标题</h2><p>第一行<br>第二行</p><ul><li>甲</li><li>乙</li></ul></div>'),
    "标题\n第一行\n第二行\n甲\n乙",
  );
  assert.equal(richText.bugRichTextToPlainText("旧值 <b>不是标签</b>"), "旧值 <b>不是标签</b>");
});
```

- [ ] **Step 2: 运行测试并确认缺少模块**

Run: `node --test frontend/tests/bug-rich-text.test.mjs`

Expected: FAIL，错误指出 `frontend/bug-rich-text.js` 不存在。

- [ ] **Step 3: 实现纯字符串白名单清理器**

在 `frontend/bug-rich-text.js` 中定义并导出稳定合同。解析器必须逐 token 处理标签，不允许把未经清理的字符串直接交给调用方的 `innerHTML`：

```js
export const BUG_RICH_TEXT_MARKER = 'data-pm-rich-text="1"';

const allowedTags = new Set(["p", "br", "h1", "h2", "h3", "strong", "em", "u", "s", "ol", "ul", "li", "blockquote", "a", "span"]);
const voidTags = new Set(["br"]);
const dangerousTags = new Set(["script", "style", "iframe", "object", "embed", "svg", "math", "template"]);
const fontSizes = new Set(["12px", "14px", "16px", "18px", "24px"]);
const textColors = new Set(["#1f2937", "#246bfd", "#16a34a", "#ea580c", "#dc2626", "#7c3aed"]);
const highlightColors = new Set(["#fff3bf", "#dbeafe", "#dcfce7", "#fee2e2", "#f3e8ff"]);

function escapeText(value) {
  return String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

function decodeAttribute(value) {
  return String(value ?? "")
    .replace(/&#(\d+);?/g, (_match, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);?/gi, (_match, code) => String.fromCodePoint(Number.parseInt(code, 16)))
    .replace(/&colon;/gi, ":").replace(/&tab;/gi, "\t").replace(/&newline;/gi, "\n")
    .replace(/&amp;/gi, "&").replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'");
}

function normalizedLink(rawValue) {
  const decoded = decodeAttribute(rawValue).trim();
  if (!/^https?:\/\//i.test(decoded)) return "";
  try {
    const url = new URL(decoded);
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : "";
  } catch {
    return "";
  }
}

function normalizedSpanStyle(rawValue) {
  const accepted = [];
  for (const declaration of decodeAttribute(rawValue).split(";")) {
    const separator = declaration.indexOf(":");
    if (separator < 0) continue;
    const name = declaration.slice(0, separator).trim().toLowerCase();
    const value = declaration.slice(separator + 1).trim().toLowerCase();
    if (name === "font-size" && fontSizes.has(value)) accepted.push(`${name}:${value}`);
    if (name === "color" && textColors.has(value)) accepted.push(`${name}:${value}`);
    if (name === "background-color" && highlightColors.has(value)) accepted.push(`${name}:${value}`);
  }
  return accepted.join(";");
}

export function normalizeBugRichText(value) {
  const source = String(value ?? "").trim();
  const isManaged = /^<div\s+data-pm-rich-text=(?:"1"|'1')\s*>[\s\S]*<\/div>$/i.test(source);
  if (!isManaged) {
    const paragraphs = String(value ?? "").split(/\r?\n/).map(line => `<p>${escapeText(line) || "<br>"}</p>`).join("");
    return `<div ${BUG_RICH_TEXT_MARKER}>${paragraphs}</div>`;
  }
  return sanitizeManagedBugRichText(source);
}

export function bugRichTextToPlainText(value) {
  const normalized = normalizeBugRichText(value)
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(?:p|h1|h2|h3|li|blockquote)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
  return normalized.replace(/\n{3,}/g, "\n\n").trim();
}
```

`sanitizeManagedBugRichText` 必须在同一文件内完成以下确定行为：剥离外层受控根；按标签 token 遍历；危险标签及内容整体跳过；未知普通标签只展开安全子文本；维护已打开白名单标签栈并自动闭合；`a` 只序列化 `normalizedLink` 返回的 URL；`span` 只序列化 `normalizedSpanStyle` 返回的声明；文本 token 保留合法实体但把裸 `<` 转义；最后重新包裹唯一的受控根。

- [ ] **Step 4: 运行安全合同测试**

Run: `node --test frontend/tests/bug-rich-text.test.mjs`

Expected: 4 tests PASS。

- [ ] **Step 5: 检查模块语法和差异**

Run: `node --check frontend/bug-rich-text.js`

Expected: exit 0。

Run: `git diff --no-index --check -- NUL frontend/bug-rich-text.js`

Expected: 除 Windows 换行提示外无错误。

### Task 2: 实现可复用所见即所得编辑器

**Files:**
- Modify: `frontend/bug-rich-text.js`
- Modify: `frontend/tests/bug-rich-text.test.mjs`

- [ ] **Step 1: 增加命令、同步、全屏和销毁的失败测试**

将以下测试追加到 `frontend/tests/bug-rich-text.test.mjs`：

```js
test("bug rich text command dispatcher covers every approved toolbar action", () => {
  const calls = [];
  const dependencies = {
    restoreSelection: () => calls.push(["restore"]),
    exec: (command, value = null) => calls.push(["exec", command, value]),
    applyStyle: (property, value) => calls.push(["style", property, value]),
    createLink: value => calls.push(["link", value]),
    clearFormat: () => calls.push(["clear"]),
    toggleFullscreen: () => calls.push(["fullscreen"]),
    sync: () => calls.push(["sync"]),
    focus: () => calls.push(["focus"]),
  };
  const cases = [
    ["paragraph", "h2", ["exec", "formatBlock", "h2"]],
    ["bold", "", ["exec", "bold", null]],
    ["italic", "", ["exec", "italic", null]],
    ["underline", "", ["exec", "underline", null]],
    ["strike", "", ["exec", "strikeThrough", null]],
    ["ordered-list", "", ["exec", "insertOrderedList", null]],
    ["unordered-list", "", ["exec", "insertUnorderedList", null]],
    ["quote", "", ["exec", "formatBlock", "blockquote"]],
    ["font-size", "18px", ["style", "font-size", "18px"]],
    ["text-color", "#246bfd", ["style", "color", "#246bfd"]],
    ["highlight", "#fff3bf", ["style", "background-color", "#fff3bf"]],
    ["link", "https://example.com", ["link", "https://example.com"]],
    ["clear", "", ["clear"]],
    ["fullscreen", "", ["fullscreen"]],
  ];
  for (const [action, value, expected] of cases) {
    calls.length = 0;
    assert.equal(richText.applyBugRichTextCommand(action, value, dependencies), true);
    assert.ok(calls.some(call => JSON.stringify(call) === JSON.stringify(expected)), `${action} must execute`);
    assert.deepEqual(calls.slice(-2), [["sync"], ["focus"]]);
  }
  assert.equal(richText.applyBugRichTextCommand("font-size", "72px", dependencies), false);
  assert.equal(richText.applyBugRichTextCommand("text-color", "expression(x)", dependencies), false);
});

test("bug rich text editor synchronizes, resets, disables and destroys owned listeners", () => {
  const harness = createEditorHarness();
  const editor = richText.createBugRichTextEditor(harness.options);
  editor.setValue("第一行");
  harness.editable.innerHTML = '<p><strong>更改</strong></p>';
  harness.emit(harness.editable, "input");
  assert.equal(harness.input.value, '<div data-pm-rich-text="1"><p><strong>更改</strong></p></div>');
  editor.setDisabled(true);
  assert.equal(harness.editable.getAttribute("contenteditable"), "false");
  assert.ok(harness.controls.every(control => control.disabled));
  editor.clear();
  assert.equal(editor.getValue(), '<div data-pm-rich-text="1"><p><br></p></div>');
  editor.destroy();
  assert.equal(harness.listenerCount(), 0);
});
```

测试文件内定义 `createEditorHarness` 轻量 fake DOM 构造器，返回带 `addEventListener`/`removeEventListener`、属性、`classList`、焦点计数和可触发监听器的对象。测试辅助代码不得进入生产模块。

- [ ] **Step 2: 运行测试并确认新导出尚不存在**

Run: `node --test frontend/tests/bug-rich-text.test.mjs`

Expected: FAIL，指出 `applyBugRichTextCommand` 或 `createBugRichTextEditor` 不存在。

- [ ] **Step 3: 实现命令分派和编辑器公开接口**

在 `frontend/bug-rich-text.js` 中增加：

```js
export function applyBugRichTextCommand(action, value, dependencies) {
  const simple = new Map([
    ["bold", ["bold", null]], ["italic", ["italic", null]],
    ["underline", ["underline", null]], ["strike", ["strikeThrough", null]],
    ["ordered-list", ["insertOrderedList", null]], ["unordered-list", ["insertUnorderedList", null]],
  ]);
  dependencies.restoreSelection();
  if (simple.has(action)) dependencies.exec(...simple.get(action));
  else if (action === "paragraph" && ["p", "h1", "h2", "h3"].includes(value)) dependencies.exec("formatBlock", value);
  else if (action === "quote") dependencies.exec("formatBlock", "blockquote");
  else if (action === "font-size" && fontSizes.has(value)) dependencies.applyStyle("font-size", value);
  else if (action === "text-color" && textColors.has(value)) dependencies.applyStyle("color", value);
  else if (action === "highlight" && (value === "" || highlightColors.has(value))) dependencies.applyStyle("background-color", value);
  else if (action === "link" && normalizedLink(value)) dependencies.createLink(normalizedLink(value));
  else if (action === "clear") dependencies.clearFormat();
  else if (action === "fullscreen") dependencies.toggleFullscreen();
  else return false;
  dependencies.sync();
  dependencies.focus();
  return true;
}

export function createBugRichTextEditor({ host, input, label, documentRef = document, promptForLink = window.prompt }) {
  if (!host || !input) throw new TypeError("富文本编辑器缺少宿主或表单字段");
  const editable = host.querySelector("[data-bug-rich-text-editable]");
  const toolbar = host.querySelector("[data-bug-rich-text-toolbar]");
  const listeners = [];
  let savedRange = null;
  let fullscreen = false;
  const listen = (target, type, handler) => {
    target.addEventListener(type, handler);
    listeners.push([target, type, handler]);
  };
  const sync = () => {
    input.value = normalizeBugRichText(`<div ${BUG_RICH_TEXT_MARKER}>${editable.innerHTML}</div>`);
    return input.value;
  };
  const api = {
    setValue(value) {
      const normalized = normalizeBugRichText(value);
      editable.innerHTML = normalized.replace(/^<div\s+data-pm-rich-text="1">|<\/div>$/g, "");
      input.value = normalized;
    },
    getValue: sync,
    clear() { api.setValue(""); },
    focus() { editable.focus(); },
    setDisabled(disabled) {
      editable.setAttribute("contenteditable", String(!disabled));
      toolbar.querySelectorAll("button, select").forEach(control => { control.disabled = Boolean(disabled); });
    },
    exitFullscreen() {
      fullscreen = false;
      host.classList.remove("is-fullscreen");
      editable.focus();
    },
    isFullscreen: () => fullscreen,
    destroy() { listeners.splice(0).forEach(([target, type, handler]) => target.removeEventListener(type, handler)); },
  };
  api.setValue(input.value);
  return api;
}
```

同一构造函数内必须完成：根据固定配置生成正文/标题、字号、行内格式、颜色、高亮、列表、引用、链接、清除和全屏控件；`selectionchange` 保存属于当前 editable 的 Range；工具栏 `mousedown` 阻止焦点抢占；命令后同步隐藏 textarea；全屏切换 `is-fullscreen`；按钮设置 `aria-label`、开关按钮设置 `aria-pressed`；`input`、`blur`、`paste`、工具栏 `change/click` 全部通过 `listeners` 管理并可销毁。粘贴时只插入纯文本或经过 `normalizeBugRichText` 清理的受控片段。

- [ ] **Step 4: 运行编辑器测试**

Run: `node --test frontend/tests/bug-rich-text.test.mjs`

Expected: 全部 PASS。

- [ ] **Step 5: 检查模块语法**

Run: `node --check frontend/bug-rich-text.js`

Expected: exit 0。

### Task 3: 将新建弹窗改为 15 行固定头尾布局

**Files:**
- Modify: `frontend/index.html:1332-1352`
- Modify: `frontend/index.html:1394-1503`
- Modify: `frontend/index.html:2468-2574`
- Modify: `frontend/styles-ui-system.css:7183-7357`
- Modify: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: 写入结构和样式失败测试**

在 `frontend/tests/ui-design-system.test.mjs` 追加：

```js
test("defect create modal exposes fifteen vertical fields and only two explicit submit actions", () => {
  const start = html.indexOf('id="bugCreateModal"');
  const end = html.indexOf('id="taskCreateModal"', start);
  const modal = html.slice(start, end);
  const fieldOrder = [...modal.matchAll(/data-bug-create-field="([^"]+)"/g)].map(match => match[1]);
  assert.deepEqual(fieldOrder, [
    "title", "project_id", "assignee_id", "type", "is_reproducible", "platforms",
    "description", "severity", "priority", "reproduce_steps", "found_version_id",
    "related_task_id", "related_test_case_id", "images", "attachments",
  ]);
  assert.equal((modal.match(/class="bug-create-field-row/g) || []).length, 15);
  assert.match(modal, /type="button"[^>]*data-bug-submit-intent="continue"[^>]*>创建并继续</);
  assert.match(modal, /type="button"[^>]*data-bug-submit-intent="close"[^>]*>创建缺陷</);
  assert.doesNotMatch(modal, />取消</);
  assert.match(modal, /name="description"[^>]*data-bug-rich-text-input/);
  assert.match(modal, /name="reproduce_steps"[^>]*data-bug-rich-text-input/);
  assert.doesNotMatch(html, /id="bugQuickCreateRows"/);
});

test("defect create modal keeps header and footer visible around one scroll body", () => {
  assert.match(systemCss, /\.defect-create-modal-box\s*\{[^}]*display:\s*grid[^}]*grid-template-rows:\s*auto\s+minmax\(0,\s*1fr\)\s+auto[^}]*max-height:\s*90(?:d?vh|%)/);
  assert.match(systemCss, /\.defect-create-modal-body\s*\{[^}]*overflow-y:\s*auto/);
  assert.match(systemCss, /\.bug-create-field-row\s*\{[^}]*grid-template-columns:\s*24px\s+112px\s+minmax\(0,\s*1fr\)/);
  assert.match(systemCss, /@media\s*\(max-width:\s*760px\)[\s\S]*?\.bug-create-field-row\s*\{[^}]*grid-template-columns:\s*24px\s+minmax\(0,\s*1fr\)/);
});
```

- [ ] **Step 2: 运行聚焦测试并确认旧横向表单失败**

Run: `node --test --test-name-pattern="defect create modal exposes fifteen|defect create modal keeps header" frontend/tests/ui-design-system.test.mjs`

Expected: 2 tests FAIL；旧表单缺少逐行标记、双按钮，并仍有 `bugQuickCreateRows`。

- [ ] **Step 3: 重写新建表单并为编辑表单加入富文本宿主**

删除 `bugQuickCreateRows` 的 `<tbody>`。将 `bugCreateModal` 改为三段结构：

```html
<div id="bugCreateModal" class="modal-overlay defect-create-modal" hidden>
  <div class="modal-box defect-create-modal-box" role="dialog" aria-modal="true" aria-labelledby="bugCreateModalTitle" aria-describedby="bugCreateModalHint" tabindex="-1">
    <div class="modal-head defect-create-modal-head">
      <div><h3 id="bugCreateModalTitle">新建缺陷</h3><p id="bugCreateModalHint">填写缺陷信息后使用底部按钮创建</p></div>
      <button type="button" class="modal-close" data-modal-close="bugCreateModal" aria-label="关闭新建缺陷弹窗">×</button>
    </div>
    <form id="bugForm" class="modal-body defect-create-modal-body" aria-busy="false">
      <div class="bug-create-field-row bug-create-title-row" data-bug-create-field="title">
        <span class="bug-create-field-icon" aria-hidden="true">◇</span><label for="bugCreateTitle">标题</label>
        <input id="bugCreateTitle" name="title" maxlength="255" autocomplete="off" placeholder="输入缺陷标题" required />
      </div>
      <div class="bug-create-field-row" data-bug-create-field="project_id"><span class="bug-create-field-icon" aria-hidden="true">◇</span><label for="bugCreateProject">项目</label><select id="bugCreateProject" name="project_id" data-project-picker></select></div>
      <div class="bug-create-field-row" data-bug-create-field="assignee_id"><span class="bug-create-field-icon" aria-hidden="true">◇</span><label for="bugCreateAssignee">指派给</label><select id="bugCreateAssignee" name="assignee_id" data-bug-assignee-picker></select></div>
      <div class="bug-create-field-row" data-bug-create-field="type"><span class="bug-create-field-icon" aria-hidden="true">◇</span><label for="bugCreateType">类型</label><select id="bugCreateType" name="type" required><option value="功能">功能</option><option value="界面">界面</option><option value="性能">性能</option><option value="安全">安全</option><option value="兼容">兼容</option><option value="协议">协议</option><option value="弱网">弱网</option><option value="接口">接口</option><option value="SDK">SDK</option></select></div>
      <fieldset class="bug-create-field-row" data-bug-create-field="is_reproducible"><span class="bug-create-field-icon" aria-hidden="true">◇</span><legend>是否必现</legend><span class="bug-create-choice-list"><label><input type="radio" name="is_reproducible" value="true">是</label><label><input type="radio" name="is_reproducible" value="false" checked>否</label></span></fieldset>
      <fieldset class="bug-create-field-row" data-bug-create-field="platforms"><span class="bug-create-field-icon" aria-hidden="true">◇</span><legend>平台</legend><span class="bug-create-choice-list"><label><input type="checkbox" name="platforms" value="iOS">iOS</label><label><input type="checkbox" name="platforms" value="Android">Android</label><label><input type="checkbox" name="platforms" value="PC">PC</label></span></fieldset>
      <div class="bug-create-field-row bug-create-rich-row" data-bug-create-field="description"><span class="bug-create-field-icon" aria-hidden="true">◇</span><label id="bugCreateDescriptionLabel">描述</label><div class="bug-rich-text" data-bug-rich-text-editor data-bug-rich-text-label="描述"><div class="bug-rich-text-toolbar" data-bug-rich-text-toolbar role="toolbar" aria-labelledby="bugCreateDescriptionLabel"></div><div class="bug-rich-text-editable" data-bug-rich-text-editable contenteditable="true" role="textbox" aria-multiline="true" aria-labelledby="bugCreateDescriptionLabel"></div><textarea name="description" data-bug-rich-text-input hidden></textarea></div></div>
      <div class="bug-create-field-row" data-bug-create-field="severity"><span class="bug-create-field-icon" aria-hidden="true">◇</span><label for="bugCreateSeverity">严重级别</label><select id="bugCreateSeverity" name="severity"><option value="blocker">阻塞</option><option value="critical">严重</option><option value="major" selected>一般</option><option value="minor">轻微</option><option value="suggestion">建议</option></select></div>
      <div class="bug-create-field-row" data-bug-create-field="priority"><span class="bug-create-field-icon" aria-hidden="true">◇</span><label for="bugCreatePriority">优先级</label><select id="bugCreatePriority" name="priority"><option value="P0">P0</option><option value="P1">P1</option><option value="P2" selected>P2</option><option value="P3">P3</option></select></div>
      <div class="bug-create-field-row bug-create-rich-row" data-bug-create-field="reproduce_steps"><span class="bug-create-field-icon" aria-hidden="true">◇</span><label id="bugCreateStepsLabel">复现步骤</label><div class="bug-rich-text" data-bug-rich-text-editor data-bug-rich-text-label="复现步骤"><div class="bug-rich-text-toolbar" data-bug-rich-text-toolbar role="toolbar" aria-labelledby="bugCreateStepsLabel"></div><div class="bug-rich-text-editable" data-bug-rich-text-editable contenteditable="true" role="textbox" aria-multiline="true" aria-labelledby="bugCreateStepsLabel"></div><textarea name="reproduce_steps" data-bug-rich-text-input hidden></textarea></div></div>
      <div class="bug-create-field-row" data-bug-create-field="found_version_id"><span class="bug-create-field-icon" aria-hidden="true">◇</span><label for="bugCreateVersion">发现版本</label><select id="bugCreateVersion" name="found_version_id" data-bug-version-picker><option value="0">未指定</option></select></div>
      <div class="bug-create-field-row" data-bug-create-field="related_task_id"><span class="bug-create-field-icon" aria-hidden="true">◇</span><label for="bugCreateTask">关联任务</label><input id="bugCreateTask" name="related_task_id" inputmode="numeric" placeholder="可选"></div>
      <div class="bug-create-field-row" data-bug-create-field="related_test_case_id"><span class="bug-create-field-icon" aria-hidden="true">◇</span><label for="bugCreateCase">关联用例</label><input id="bugCreateCase" name="related_test_case_id" inputmode="numeric" placeholder="可选"></div>
      <div class="bug-create-field-row" data-bug-create-field="images"><span class="bug-create-field-icon" aria-hidden="true">◇</span><label for="bugCreateImages">图片</label><input id="bugCreateImages" type="file" name="images" multiple accept="image/*"></div>
      <div class="bug-create-field-row" data-bug-create-field="attachments"><span class="bug-create-field-icon" aria-hidden="true">◇</span><label for="bugCreateAttachments">附件</label><input id="bugCreateAttachments" type="file" name="attachments" multiple></div>
      <div class="defect-attachment-draft" data-bug-attachment-draft="create" aria-live="polite" hidden></div>
    </form>
    <div class="modal-foot defect-create-modal-foot"><p class="defect-form-error" data-bug-form-error="create" aria-live="polite" hidden></p><div class="defect-create-submit-actions"><button type="button" form="bugForm" class="modal-btn-cancel" data-bug-submit-intent="continue">创建并继续</button><button type="button" form="bugForm" class="modal-btn-save" data-bug-submit-intent="close">创建缺陷</button></div></div>
  </div>
</div>
```

用与新建表单相同的 `data-bug-rich-text-editor` 结构替换 `bugEditForm` 中的描述和复现步骤 textarea，但保持它们的 `name`、编辑页其余字段和“AI 补全复现步骤”入口不变。

- [ ] **Step 4: 写入纵向弹窗、富文本和响应式样式**

在 `frontend/styles-ui-system.css` 中用弹窗专用选择器替换旧的两列布局：

```css
body.ui-a-theme .defect-create-modal-box {
  display: grid;
  grid-template-rows: auto minmax(0, 1fr) auto;
  width: min(760px, calc(100vw - 32px));
  max-width: 760px;
  max-height: 90dvh;
  overflow: hidden;
  border-radius: 20px;
}
body.ui-a-theme .defect-create-modal-head { align-items: flex-start; background: #fff; }
body.ui-a-theme .defect-create-modal-head p { margin: 4px 0 0; color: var(--ui-text-muted); font-size: 12px; }
body.ui-a-theme .defect-create-modal-body { display: grid; gap: 0; overflow-y: auto; padding: 8px 26px 24px; }
body.ui-a-theme .bug-create-field-row { display: grid; grid-template-columns: 24px 112px minmax(0, 1fr); align-items: center; gap: 12px; min-width: 0; padding: 14px 0; border-bottom: 1px solid #edf1f6; }
body.ui-a-theme .bug-create-field-row > label,
body.ui-a-theme .bug-create-field-row > legend { margin: 0; padding: 0; color: #5f6f83; font-size: 14px; }
body.ui-a-theme .bug-create-field-icon { color: #7d8ca0; text-align: center; }
body.ui-a-theme .bug-create-title-row input { min-height: 46px; border: 0; font-size: 24px; }
body.ui-a-theme .bug-create-choice-list { display: flex; flex-wrap: wrap; gap: 8px; }
body.ui-a-theme .bug-create-choice-list label { display: inline-flex; align-items: center; gap: 6px; padding: 6px 10px; border: 1px solid var(--ui-border); border-radius: 999px; }
body.ui-a-theme .bug-create-rich-row { align-items: start; }
body.ui-a-theme .bug-rich-text { min-width: 0; border: 1px solid var(--ui-border); border-radius: 8px; background: #fff; }
body.ui-a-theme .bug-rich-text-toolbar { display: flex; flex-wrap: wrap; gap: 4px; min-height: 38px; padding: 5px 7px; border-bottom: 1px solid var(--ui-border); }
body.ui-a-theme .bug-rich-text-editable { min-height: 150px; padding: 12px; overflow-wrap: anywhere; outline: 0; }
body.ui-a-theme .bug-rich-text.is-fullscreen { position: fixed; z-index: 3000; inset: 16px; display: grid; grid-template-rows: auto minmax(0, 1fr); }
body.ui-a-theme .bug-rich-text.is-fullscreen .bug-rich-text-editable { overflow-y: auto; }
body.ui-a-theme .defect-create-modal-foot { display: flex; align-items: center; justify-content: space-between; gap: 16px; background: #fff; }
body.ui-a-theme .defect-create-submit-actions { display: flex; gap: 10px; margin-left: auto; }
@media (max-width: 760px) {
  body.ui-a-theme .defect-create-modal-box { width: calc(100vw - 16px); max-height: calc(100dvh - 16px); }
  body.ui-a-theme .bug-create-field-row { grid-template-columns: 24px minmax(0, 1fr); gap: 8px; }
  body.ui-a-theme .bug-create-field-row > label,
  body.ui-a-theme .bug-create-field-row > legend { grid-column: 2; }
  body.ui-a-theme .bug-create-field-row > :last-child { grid-column: 2; }
}
```

- [ ] **Step 5: 运行布局合同测试**

Run: `node --test --test-name-pattern="defect create modal exposes fifteen|defect create modal keeps header|defect fixed fields" frontend/tests/ui-design-system.test.mjs`

Expected: 3 tests PASS。

### Task 4: 删除缺陷快捷新建并接通弹窗生命周期

**Files:**
- Modify: `frontend/app.js:1-2, 476-505, 1131-1278, 3030-3170, 3315-3366, 3459-3461, 5702-5708, 6267-6269, 10783-10822`
- Modify: `frontend/tests/ui-design-system.test.mjs:6587-7030, 21594-22252`

- [ ] **Step 1: 用弹窗生命周期行为测试替换旧快捷新建测试**

删除只服务于 `bugQuickCreate*` 的测试，增加可执行 helper 测试：

```js
test("new-defect action opens and dismisses the owned full modal", () => {
  const body = extractFunctionBody(appJs, /function\s+setBugCreateModalOpen\s*\(\s*open\s*,\s*dependencies\s*\)\s*\{/);
  assert.notEqual(body, "");
  const setOpen = new Function(`return function setBugCreateModalOpen(open, dependencies) {${body}}`)();
  const calls = [];
  const dependencies = {
    validProjectID: () => 7,
    closeMenus: () => calls.push("menus"),
    reset: projectID => calls.push(["reset", projectID]),
    show: value => calls.push(["show", value]),
    focusTitle: () => calls.push("focus-title"),
    restoreTrigger: () => calls.push("restore-trigger"),
    isBusy: () => false,
  };
  assert.equal(setOpen(true, dependencies), true);
  assert.deepEqual(calls, ["menus", ["reset", 7], ["show", true], "focus-title"]);
  calls.length = 0;
  assert.equal(setOpen(false, dependencies), true);
  assert.deepEqual(calls, [["reset", 7], ["show", false], "restore-trigger"]);
  dependencies.isBusy = () => true;
  assert.equal(setOpen(false, dependencies), false);
});

test("defect modal keyboard behavior never submits on Enter and traps Tab", () => {
  const body = extractFunctionBody(appJs, /function\s+handleBugCreateModalKeydown\s*\(\s*event\s*,\s*dependencies\s*\)\s*\{/);
  const handle = new Function(`return function handleBugCreateModalKeydown(event, dependencies) {${body}}`)();
  const calls = [];
  const dependencies = { visible: () => true, editorFullscreen: () => false, exitEditorFullscreen: () => {}, busy: () => false, close: () => calls.push("close"), trapFocus: () => calls.push("trap") };
  handle({ key: "Enter", preventDefault: () => calls.push("prevent") }, dependencies);
  assert.deepEqual(calls, []);
  handle({ key: "Tab", preventDefault: () => calls.push("prevent") }, dependencies);
  assert.deepEqual(calls, ["trap"]);
  handle({ key: "Escape", preventDefault: () => calls.push("prevent") }, dependencies);
  assert.deepEqual(calls.slice(-2), ["prevent", "close"]);
});
```

- [ ] **Step 2: 运行测试并确认弹窗 helper 尚不存在**

Run: `node --test --test-name-pattern="new-defect action opens and dismisses|defect modal keyboard behavior" frontend/tests/ui-design-system.test.mjs`

Expected: 2 tests FAIL。

- [ ] **Step 3: 删除全部缺陷快捷新建生产路径**

从 `frontend/app.js` 删除：

- `elements.bugQuickCreateRows`。
- `bugQuickCreateOpen`、`bugQuickCreateSubmitting`、`bugQuickCreateDraft`。
- `createBugQuickCreateDraft`、`syncBugQuickCreateTitle`、`openBugQuickCreateRow`、`closeBugQuickCreateRow`、`setBugQuickCreateSubmitting`、`submitBugQuickCreateWithDependencies`、`submitBugQuickCreate`。
- `#bugQuickCreateTitle` 的 input、compositionend、keydown 监听器。
- 缺陷快捷行的 document 空白点击监听器和 `isBugQuickCreateScrollbarEvent`。
- `renderBugQuickCreateField`、`renderBugQuickCreateRow` 及 `renderBugs` 对它的调用。
- `applyBugColumnOrder` 中 `elements.bugQuickCreateRows` 分支。

将任务快捷新建里调用 `closeBugQuickCreateRow()` 的交叉关闭替换为 `dismissBugCreateModal({ restoreFocus: false })`，并只在弹窗实际打开时生效。离开缺陷视图时也调用这一关闭边界，不得操作任务快捷新建的其他行为。

从 `setActiveProjectWithBugDraftCleanup` 删除 `closeBugQuickCreate` 依赖和 UI 关闭调用，只保留外项目附件草稿清理与 active project 更新；从新建弹窗内切换项目必须保持弹窗打开，由 Task 5 的 `changeBugCreateProject` 负责重新加载上下文。内部刷新再次写入同一项目时也不得关闭弹窗。

- [ ] **Step 4: 导入编辑器并实现统一打开/关闭 helper**

在 `frontend/app.js` 顶部加入带最终缓存 token 的模块导入，先使用计划内临时常量名，Task 8 再统一 token：

```js
import { bugRichTextToPlainText, createBugRichTextEditor, normalizeBugRichText } from "./bug-rich-text.js?v=20260818-bug-create-modal-rich-text-v1";
```

增加：

```js
let bugCreateReturnFocus = null;
const bugRichTextEditors = new Map();

function setBugCreateModalOpen(open, dependencies) {
  const projectID = dependencies.validProjectID();
  if (open) {
    if (!projectID) return false;
    dependencies.closeMenus();
    dependencies.reset(projectID);
    dependencies.show(true);
    dependencies.focusTitle();
    return true;
  }
  if (dependencies.isBusy()) return false;
  dependencies.reset(projectID);
  dependencies.show(false);
  dependencies.restoreTrigger();
  return true;
}

function openBugCreator(trigger = elements.bugCreateButton) {
  bugCreateReturnFocus = trigger;
  return setBugCreateModalOpen(true, {
    validProjectID: () => Number.isInteger(Number(state.activeProjectId)) && Number(state.activeProjectId) > 0 ? Number(state.activeProjectId) : 0,
    closeMenus: () => { closeBugStatusMenu(); closeBugFilterPanel(); closeBugSortMenu(); closeBugGroupMenu(); closeBugColumnMenu(); closeBugCreateMenu(); closeTaskQuickCreateRow(); },
    reset: resetBugCreateForm,
    show: visible => { if (elements.bugCreateModal) elements.bugCreateModal.hidden = !visible; },
    focusTitle: () => requestAnimationFrame(() => elements.bugForm?.elements.title?.focus()),
    restoreTrigger: () => {},
    isBusy: () => currentBugFormCloseIsBlocked("create"),
  });
}

function dismissBugCreateModal({ restoreFocus = true } = {}) {
  return setBugCreateModalOpen(false, {
    validProjectID: () => Number(elements.bugForm?.elements.project_id?.value || state.activeProjectId || 0),
    closeMenus: () => {},
    reset: resetBugCreateForm,
    show: visible => { if (elements.bugCreateModal) elements.bugCreateModal.hidden = !visible; },
    focusTitle: () => {},
    restoreTrigger: () => { if (restoreFocus) requestAnimationFrame(() => (bugCreateReturnFocus || elements.bugCreateButton)?.focus()); },
    isBusy: () => currentBugFormCloseIsBlocked("create"),
  });
}
```

`bugCreateButton` 点击调用 `openBugCreator(event.currentTarget)`。关闭按钮捕获监听器调用 `dismissBugCreateModal()` 并阻止通用 modal listener 二次处理；遮罩只在 `event.target === overlay` 时调用同一函数。

- [ ] **Step 5: 实现 Escape、富文本全屏优先和焦点循环**

```js
function handleBugCreateModalKeydown(event, dependencies) {
  if (!dependencies.visible()) return false;
  if (event.key === "Enter") return false;
  if (event.key === "Tab") { dependencies.trapFocus(event); return true; }
  if (event.key !== "Escape") return false;
  event.preventDefault();
  if (dependencies.editorFullscreen()) dependencies.exitEditorFullscreen();
  else if (!dependencies.busy()) dependencies.close();
  return true;
}
```

全局 keydown 监听器注入 `visible`、`bugRichTextEditors` 中的全屏实例、现有 `trapFocusWithin`、忙碌检查和 `dismissBugCreateModal`。不要为 Enter 调用 `preventDefault`，让富文本 Enter 正常产生段落；普通输入 Enter 因两个按钮的显式意图检查而不能提交。

- [ ] **Step 6: 运行生命周期和任务中心回归**

Run: `node --test --test-name-pattern="new-defect action opens and dismisses|defect modal keyboard behavior|task quick-create" frontend/tests/ui-design-system.test.mjs`

Expected: 新弹窗测试和所有任务快捷新建测试 PASS，源码中无 `bugQuickCreate`。

Run: `rg -n "bugQuickCreate|bug-quick-create|bugQuickCreateRows" frontend/index.html frontend/app.js frontend/styles-ui-system.css`

Expected: 无匹配；不得删除共享的 `task-quick-create-*` 样式。

### Task 5: 实现项目成员默认值、项目切换和表单重置

**Files:**
- Modify: `frontend/app.js:5193-5198, 6736-6742, 8384-8469`
- Modify: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: 写入默认负责人和项目切换失败测试**

```js
test("defect create defaults choose the current valid project member with safe fallback", () => {
  const body = extractFunctionBody(appJs, /function\s+bugCreateDefaultAssigneeID\s*\(\s*currentUserID\s*,\s*users\s*,\s*members\s*\)\s*\{/);
  const resolve = new Function(`return function bugCreateDefaultAssigneeID(currentUserID, users, members) {${body}}`)();
  const users = [{ id: 7, status: "active" }, { id: 8, status: "active" }, { id: 9, status: "disabled" }];
  assert.equal(resolve(7, users, [{ user_id: 7 }, { user_id: 8 }]), "7");
  assert.equal(resolve(5, users, [{ user_id: 8 }]), "8");
  assert.equal(resolve(9, users, [{ user_id: 9 }]), "");
  assert.equal(resolve(7, users, []), "");
});

test("defect create project change clears foreign relations and attachment ownership after loading context", async () => {
  const body = extractFunctionBody(appJs, /async\s+function\s+changeBugCreateProject\s*\(\s*projectID\s*,\s*dependencies\s*\)\s*\{/);
  const change = new Function(`return async function changeBugCreateProject(projectID, dependencies) {${body}}`)();
  const calls = [];
  await change(9, {
    valid: id => id === 9,
    resetOwnership: id => calls.push(["owner", id]),
    clearRelations: () => calls.push("relations"),
    loadContext: async id => calls.push(["context", id]),
    renderAssignees: id => calls.push(["assignees", id]),
    loadVersions: async id => calls.push(["versions", id]),
    applyDefaults: id => calls.push(["defaults", id]),
  });
  assert.deepEqual(calls, [["owner", 9], "relations", ["context", 9], ["assignees", 9], ["versions", 9], ["defaults", 9]]);
});
```

- [ ] **Step 2: 运行聚焦测试并确认 helper 尚不存在**

Run: `node --test --test-name-pattern="defect create defaults choose|defect create project change" frontend/tests/ui-design-system.test.mjs`

Expected: 2 tests FAIL。

- [ ] **Step 3: 实现负责人选项和所有默认值**

```js
function bugCreateDefaultAssigneeID(currentUserID, users, members) {
  const memberIDs = new Set((members || []).map(member => Number(member.user_id)));
  const selectable = (users || []).filter(user => user.status === "active" && memberIDs.has(Number(user.id)));
  if (selectable.some(user => Number(user.id) === Number(currentUserID))) return String(currentUserID);
  return String(selectable[0]?.id || "");
}

function renderBugAssigneePickerOptions(users = state.users, members = state.members) {
  const memberIDs = new Set((members || []).map(member => Number(member.user_id)));
  const selectable = (users || []).filter(user => user.status === "active" && memberIDs.has(Number(user.id)));
  const options = '<option value="">未分配</option>' + selectable.map(user => `<option value="${escapeAttribute(user.id)}">${escapeHTML(user.display_name || user.username)}</option>`).join("");
  $$('[data-bug-assignee-picker]').forEach(select => { select.innerHTML = options; });
  return bugCreateDefaultAssigneeID(state.user?.id, users, members);
}

function applyBugCreateDefaults(projectID) {
  const form = elements.bugForm;
  if (!form) return;
  form.elements.project_id.value = String(projectID || "");
  form.elements.assignee_id.value = renderBugAssigneePickerOptions();
  form.elements.type.value = "功能";
  form.elements.is_reproducible.value = "false";
  form.querySelectorAll('input[name="platforms"]').forEach(input => { input.checked = false; });
  form.elements.severity.value = "major";
  form.elements.priority.value = "P2";
  form.elements.found_version_id.value = "0";
}

function resetBugCreateForm(projectID) {
  elements.bugForm?.reset();
  resetCurrentBugFormOwnership("create", Number(projectID || 0), 0);
  bugRichTextEditors.get("create:description")?.clear();
  bugRichTextEditors.get("create:reproduce_steps")?.clear();
  setBugFormError("create", "");
  applyBugCreateDefaults(projectID);
}
```

- [ ] **Step 4: 实现项目切换的顺序边界**

```js
async function changeBugCreateProject(projectID, dependencies) {
  const id = Number(projectID || 0);
  if (!dependencies.valid(id)) return false;
  dependencies.resetOwnership(id);
  dependencies.clearRelations();
  await dependencies.loadContext(id);
  dependencies.renderAssignees(id);
  await dependencies.loadVersions(id);
  dependencies.applyDefaults(id);
  return true;
}
```

`bugForm` 的项目 change 监听器调用该 helper。生产依赖必须：先撤销外项目附件预览并设置新所有权；清空关联任务/用例；通过 `switchActiveProject(id)` 加载项目成员；重绘负责人；调用 `loadBugVersionPickerForProject`；最后重新应用当前用户/首位成员、版本 `0` 和固定默认值。异步完成前后都校验表单仍属于该项目。

- [ ] **Step 5: 运行默认值、版本和附件所有权回归**

Run: `node --test --test-name-pattern="defect create defaults choose|defect create project change|defect attachment submission project switch|version picker" frontend/tests/ui-design-system.test.mjs`

Expected: 所有匹配测试 PASS。

### Task 6: 接通双提交意图与附件失败续传

**Files:**
- Modify: `frontend/app.js:4992-5212`
- Modify: `frontend/tests/ui-design-system.test.mjs:22548-22854`

- [ ] **Step 1: 写入提交意图和继续创建失败测试**

```js
test("defect create submission captures immutable close and continue intents", async () => {
  const body = extractFunctionBody(appJs, /function\s+finishBugCreateSubmission\s*\(\s*snapshot\s*,\s*dependencies\s*\)\s*\{/);
  const finish = new Function(`return function finishBugCreateSubmission(snapshot, dependencies) {${body}}`)();
  const calls = [];
  const dependencies = { clear: () => calls.push("clear"), defaults: id => calls.push(["defaults", id]), close: () => calls.push("close"), focusTitle: () => calls.push("focus"), setTab: value => calls.push(["tab", value]), log: value => calls.push(["log", value]) };
  finish({ submitIntent: "continue", projectID: 7 }, dependencies);
  assert.deepEqual(calls, ["clear", ["defaults", 7], "focus", ["log", "缺陷已创建"]]);
  calls.length = 0;
  finish({ submitIntent: "close", projectID: 7 }, dependencies);
  assert.deepEqual(calls, ["clear", "close", ["tab", "bug-list"], ["log", "缺陷已创建"]]);
});

test("defect create form rejects implicit submit and snapshots sanitized rich text", () => {
  const snapshotBody = extractFunctionBody(appJs, /function\s+bugFormSnapshot\s*\(\s*mode\s*,\s*form\s*,\s*submitIntent\s*=\s*"close"\s*\)\s*\{/);
  assert.notEqual(snapshotBody, "");
  assert.match(snapshotBody, /submitIntent:\s*submitIntent/);
  assert.match(snapshotBody, /normalizeBugRichText\([^)]*description/);
  assert.match(snapshotBody, /normalizeBugRichText\([^)]*reproduce_steps/);
  assert.match(appJs, /on\(elements\.bugForm,\s*"submit"[\s\S]*?event\.preventDefault\(\)[\s\S]*?return false/);
  assert.match(appJs, /\[data-bug-submit-intent\][\s\S]*?submitBugCreate\(button\.dataset\.bugSubmitIntent\)/);
});

test("defect create validation rejects invalid ownership and relations before requests", () => {
  const body = extractFunctionBody(appJs, /function\s+validateBugCreateSnapshot\s*\(\s*snapshot\s*,\s*context\s*\)\s*\{/);
  const validate = new Function(`return function validateBugCreateSnapshot(snapshot, context) {${body}}`)();
  const context = { projectIDs: new Set([7]), assigneeIDs: new Set([8]), versionIDs: new Set([11]), taskIDs: new Set([21]), caseIDs: new Set([31]) };
  assert.deepEqual(validate({ projectID: 7, body: { title: "标题", assignee_id: 8, found_version_id: 11, related_task_id: 21, related_test_case_id: 31 } }, context), { ok: true, field: "", message: "" });
  assert.deepEqual(validate({ projectID: 0, body: { title: "标题" } }, context), { ok: false, field: "project_id", message: "请选择有效项目" });
  assert.deepEqual(validate({ projectID: 7, body: { title: " ", assignee_id: 0, found_version_id: 0, related_task_id: 0, related_test_case_id: 0 } }, context), { ok: false, field: "title", message: "请输入缺陷标题" });
  assert.equal(validate({ projectID: 7, body: { title: "标题", assignee_id: 99, found_version_id: 0, related_task_id: 0, related_test_case_id: 0 } }, context).field, "assignee_id");
  assert.equal(validate({ projectID: 7, body: { title: "标题", assignee_id: 0, found_version_id: 99, related_task_id: 0, related_test_case_id: 0 } }, context).field, "found_version_id");
  assert.equal(validate({ projectID: 7, body: { title: "标题", assignee_id: 0, found_version_id: 0, related_task_id: 99, related_test_case_id: 0 } }, context).field, "related_task_id");
  assert.equal(validate({ projectID: 7, body: { title: "标题", assignee_id: 0, found_version_id: 0, related_task_id: 0, related_test_case_id: 99 } }, context).field, "related_test_case_id");
});
```

- [ ] **Step 2: 运行聚焦测试并确认单一 close 路径失败**

Run: `node --test --test-name-pattern="defect create submission captures|defect create form rejects implicit|defect create validation rejects" frontend/tests/ui-design-system.test.mjs`

Expected: 3 tests FAIL。

- [ ] **Step 3: 将提交意图固化到快照**

把 `bugFormSnapshot` 签名改为：

```js
function bugFormSnapshot(mode, form, submitIntent = "close") {
  const values = new FormData(form);
  return {
    ownershipKey: bugAttachmentOwnershipKey(mode),
    bodyOwnershipKey: bugAttachmentBodyOwnershipKey(mode),
    projectID,
    mode,
    bugID,
    form,
    submitIntent,
    files: [...draft.files],
    body: {
      title: String(values.get("title") || "").trim(),
      description: normalizeBugRichText(values.get("description")),
      type: values.get("type"),
      is_reproducible: values.get("is_reproducible") === "true",
      platforms: values.getAll("platforms"),
      severity: values.get("severity"),
      priority: values.get("priority"),
      module_id: Number(values.get("module_id") || (mode === "create" ? 1 : 0)),
      found_version_id: versionProjectMatches ? Number(values.get("found_version_id") || 0) : 0,
      fixed_version_id: Number(values.get("fixed_version_id") || 0),
      related_task_id: Number(values.get("related_task_id") || 0),
      related_test_case_id: Number(values.get("related_test_case_id") || 0),
      assignee_id: Number(values.get("assignee_id") || 0),
      reproduce_steps: normalizeBugRichText(values.get("reproduce_steps")),
      expected_result: values.get("expected_result") || (mode === "create" ? "系统按预期展示或处理" : ""),
      actual_result: values.get("actual_result") || (mode === "create" ? "当前行为不符合预期" : ""),
    },
  };
}
```

保留原函数中 `projectID`、`bugID`、version ownership 和 draft 初始化语句，不能复制出第二套所有权计算。

增加严格校验 helper。`0` 只允许表示未分配、未指定版本或无关联；所有正 ID 必须存在于当前项目上下文：

```js
function validateBugCreateSnapshot(snapshot, context) {
  const body = snapshot.body || {};
  if (!context.projectIDs.has(Number(snapshot.projectID))) return { ok: false, field: "project_id", message: "请选择有效项目" };
  if (!String(body.title || "").trim()) return { ok: false, field: "title", message: "请输入缺陷标题" };
  if (body.assignee_id && !context.assigneeIDs.has(Number(body.assignee_id))) return { ok: false, field: "assignee_id", message: "请选择当前项目成员" };
  if (body.found_version_id && !context.versionIDs.has(Number(body.found_version_id))) return { ok: false, field: "found_version_id", message: "请选择当前项目版本" };
  if (body.related_task_id && !context.taskIDs.has(Number(body.related_task_id))) return { ok: false, field: "related_task_id", message: "关联任务不属于当前项目" };
  if (body.related_test_case_id && !context.caseIDs.has(Number(body.related_test_case_id))) return { ok: false, field: "related_test_case_id", message: "关联用例不属于当前项目" };
  return { ok: true, field: "", message: "" };
}
```

为彻底禁止 Enter 隐式提交，新建弹窗的两个操作保持 `type="button"`，点击后显式调用 `submitBugCreate(intent)`；`bugForm` 的原生 submit 监听器只 `preventDefault()` 并返回 false：

```js
on(elements.bugForm, "submit", event => {
  event.preventDefault();
  return false;
});

async function submitBugCreate(submitIntent) {
  if (!["continue", "close"].includes(submitIntent)) return false;
  bugRichTextEditors.get("create:description")?.getValue();
  bugRichTextEditors.get("create:reproduce_steps")?.getValue();
  setBugFormError("create", "");
  const snapshot = bugFormSnapshot("create", elements.bugForm, submitIntent);
  const validation = validateBugCreateSnapshot(snapshot, currentBugCreateValidationContext());
  if (!validation.ok) {
    setBugFormError("create", validation.message);
    setBugFieldError(elements.bugForm, validation.field, validation.message);
    const control = elements.bugForm.elements[validation.field];
    control?.setAttribute?.("aria-invalid", "true");
    control?.focus?.();
    return false;
  }
  return submitBugWithAttachments(snapshot, bugSubmissionDependencies("create"));
}

$$('[data-bug-submit-intent]').forEach(button => {
  button.addEventListener("click", () => submitBugCreate(button.dataset.bugSubmitIntent));
});
```

字段级错误由统一 helper 放入对应逐行容器，下一次提交和字段 input/change 时清除：

```js
function setBugFieldError(form, field, message = "") {
  form.querySelectorAll("[data-bug-field-error]").forEach(error => error.remove());
  form.querySelectorAll('[aria-invalid="true"]').forEach(control => control.removeAttribute("aria-invalid"));
  if (!field || !message) return;
  const row = form.querySelector(`[data-bug-create-field="${field}"]`);
  const control = form.elements[field];
  if (!row) return;
  const error = document.createElement("small");
  error.dataset.bugFieldError = field;
  error.className = "bug-create-field-error";
  error.textContent = message;
  row.append(error);
  control?.setAttribute?.("aria-invalid", "true");
}
```

在 CSS 中让 `.bug-create-field-error` 位于第三列、使用错误色；窄屏时位于第二列。错误节点只通过 `textContent` 写入。

- [ ] **Step 4: 分离成功后的 continue/close 界面处理**

```js
function finishBugCreateSubmission(snapshot, dependencies) {
  dependencies.clear();
  if (snapshot.submitIntent === "continue") {
    dependencies.defaults(snapshot.projectID);
    dependencies.focusTitle();
    dependencies.log("缺陷已创建");
    return;
  }
  dependencies.close();
  dependencies.setTab("bug-list");
  dependencies.log("缺陷已创建");
}
```

将 `bugSubmissionDependencies("create").close` 改为调用 `finishBugCreateSubmission`。`continue` 路径清理附件、富文本、关联项和错误，保留项目并重新计算默认负责人；`close` 路径关闭弹窗并恢复主按钮焦点。编辑模式仍保存后回到列表。

- [ ] **Step 5: 修正主体已创建后的刷新失败和附件失败文案**

在 `submitBugWithAttachments` 中保持 saved body 复用机制，调整结果边界：

- 主体失败：`缺陷保存失败，请重试`，保留全部草稿。
- 附件失败：`缺陷已创建，部分文件上传失败，请重试`，只保留失败文件，saved body 不清除。
- 刷新失败：`缺陷已创建，但刷新失败，请手动刷新`，清除 saved body 和已保存草稿，然后仍调用一次成功完成意图；返回 `{ ok: false, bodySaved: true, refreshFailed: true }`。
- 重试附件时若字段变化，保留现有 PATCH 一次再上传失败文件的行为；绝不再次 POST 主体。

- [ ] **Step 6: 扩展现有附件状态机测试并运行**

在现有 harness 的 `snapshot` 加 `submitIntent`，将 `close` spy 改为记录收到的 snapshot。增加：第一次点击 continue 后，即使模拟第二按钮点击，pending Promise 仍返回同一对象且完成方式为 continue；刷新失败时 create body 计数仍为 1、草稿被清理、finish 被调用一次；附件部分失败后 retry 的 create body 计数仍为 1。

Run: `node --test --test-name-pattern="defect create submission|defect attachment submission" frontend/tests/ui-design-system.test.mjs`

Expected: 所有匹配测试 PASS。

### Task 7: 将富文本接入新建、编辑、AI 回填和忙碌状态

**Files:**
- Modify: `frontend/app.js:4992-5000, 5209-5262, 7202-7236`
- Modify: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: 写入四个编辑器实例与编辑回载失败测试**

```js
test("defect create and edit mount the same rich text editor for description and reproduce steps", () => {
  const keys = [...appJs.matchAll(/bugRichTextEditors\.set\("([^"]+)"/g)].map(match => match[1]).sort();
  assert.deepEqual(keys, ["create:description", "create:reproduce_steps", "edit:description", "edit:reproduce_steps"]);
  const body = extractFunctionBody(appJs, /function\s+setBugRichTextValues\s*\(\s*mode\s*,\s*values\s*\)\s*\{/);
  const setValues = new Function("bugRichTextEditors", `return function setBugRichTextValues(mode, values) {${body}}`)(new Map([
    ["edit:description", { setValue: value => calls.push(["description", value]) }],
    ["edit:reproduce_steps", { setValue: value => calls.push(["steps", value]) }],
  ]));
  const calls = [];
  setValues("edit", { description: "旧描述", reproduce_steps: '<div data-pm-rich-text="1"><p><strong>步骤</strong></p></div>' });
  assert.deepEqual(calls, [["description", "旧描述"], ["steps", '<div data-pm-rich-text="1"><p><strong>步骤</strong></p></div>']]);
});

test("defect form busy state disables contenteditable editors and both submitters", () => {
  const body = extractFunctionBody(appJs, /function\s+setBugFormSubmitting\s*\(\s*mode\s*,\s*submitting\s*\)\s*\{/);
  assert.match(body, /bugRichTextEditors\.get\(`\$\{mode\}:description`\)\?\.setDisabled\(submitting\)/);
  assert.match(body, /bugRichTextEditors\.get\(`\$\{mode\}:reproduce_steps`\)\?\.setDisabled\(submitting\)/);
  assert.match(body, /document\.querySelectorAll\(`\[form="\$\{form\.id\}"\]`\)/);
});
```

- [ ] **Step 2: 运行聚焦测试并确认实例尚未挂载**

Run: `node --test --test-name-pattern="defect create and edit mount|defect form busy state" frontend/tests/ui-design-system.test.mjs`

Expected: 2 tests FAIL。

- [ ] **Step 3: 启动时挂载四个实例并集中赋值**

```js
function mountBugRichTextEditors() {
  for (const mode of ["create", "edit"]) {
    const form = mode === "create" ? elements.bugForm : elements.bugEditForm;
    for (const field of ["description", "reproduce_steps"]) {
      const input = form?.elements[field];
      const host = input?.closest("[data-bug-rich-text-editor]");
      if (!host || !input) continue;
      bugRichTextEditors.set(`${mode}:${field}`, createBugRichTextEditor({ host, input, label: host.dataset.bugRichTextLabel }));
    }
  }
}

function setBugRichTextValues(mode, values) {
  bugRichTextEditors.get(`${mode}:description`)?.setValue(values?.description || "");
  bugRichTextEditors.get(`${mode}:reproduce_steps`)?.setValue(values?.reproduce_steps || "");
}
```

在 DOM 查询完成、事件绑定前调用 `mountBugRichTextEditors()`。`openBugEditor` 用 `setBugRichTextValues("edit", bug)` 替代直接给两个 textarea 赋值。编辑 submit 前调用两个实例 `getValue()`；`setBugFormSubmitting` 对两个实例调用 `setDisabled(submitting)`。

- [ ] **Step 4: 让 AI 回填经过同一编辑器并提供纯文本边界**

`suggestBugReproduceSteps` 收到建议后调用：

```js
const currentSteps = bugRichTextEditors.get("edit:reproduce_steps")?.getValue() || form.elements.reproduce_steps.value;
bugRichTextEditors.get("edit:reproduce_steps")?.setValue(suggestion.reproduce_steps || currentSteps);
```

所有向搜索条件、AI 提示或日志拼接 `bug.description` / `bug.reproduce_steps` 的新增代码只能使用 `bugRichTextToPlainText`。列表当前未展示这两个字段，不要新增不需要的 HTML 渲染入口。

- [ ] **Step 5: 增加旧文本、格式回载、全屏与 AI 回填测试**

在 `frontend/tests/bug-rich-text.test.mjs` 验证 legacy `<tag>` 显示为文字、规范富文本 set/get 往返一致、全屏退出保留 input 值和焦点。在 `ui-design-system.test.mjs` 执行 `setBugRichTextValues` 与 AI 回填抽取体，断言两者都调用实例 `setValue`，而不是直接写 `innerHTML`。

Run: `node --test --test-name-pattern="bug rich text" frontend/tests/bug-rich-text.test.mjs`

Expected: 全部 PASS。

Run: `node --test --test-name-pattern="defect create and edit mount|AI.*reproduce|defect form busy" frontend/tests/ui-design-system.test.mjs`

Expected: 所有匹配测试 PASS。

### Task 8: 更新缓存合同并完成全量验证

**Files:**
- Modify: `frontend/index.html:8-12, 3013`
- Modify: `frontend/app.js:1-3`
- Modify: `frontend/tests/ui-design-system.test.mjs`
- Verify: `frontend/bug-rich-text.js`
- Verify: `frontend/tests/bug-rich-text.test.mjs`

- [ ] **Step 1: 先把缓存合同测试期望改为唯一新 token**

将 `frontend/tests/ui-design-system.test.mjs` 中统一缓存期望改成：

```js
const expectedVersion = "20260818-bug-create-modal-rich-text-v1";
```

所有本地 CSS 入口、`app.js` 入口，以及 `app.js` 对 `global-date-panel.js`、`date-reminder-toasts.js`、`bug-rich-text.js` 的静态 import 都必须使用这一 token。

- [ ] **Step 2: 运行缓存合同并确认旧 token 失败**

Run: `node --test --test-name-pattern="cache contract|cache version|versions every entry asset" frontend/tests/ui-design-system.test.mjs`

Expected: FAIL，actual 仍包含 `20260817-quick-create-no-status-dot-v1`。

- [ ] **Step 3: 精确替换活动入口 token**

只在以下活动入口中把旧 token 换成 `20260818-bug-create-modal-rich-text-v1`：

- `frontend/index.html` 的 5 个本地 CSS 与 `/app.js`。
- `frontend/app.js` 的 3 个静态模块 import。
- `frontend/tests/ui-design-system.test.mjs` 的缓存合同及 fixture。

不得修改 URL 路径、CDN GridStack 入口、业务文案或 localStorage key。

- [ ] **Step 4: 运行缓存和专项测试**

Run: `node --test --test-name-pattern="cache contract|cache version|versions every entry asset" frontend/tests/ui-design-system.test.mjs`

Expected: 所有匹配测试 PASS。

Run: `node --test frontend/tests/bug-rich-text.test.mjs`

Expected: 全部 PASS。

Run: `node --test --test-name-pattern="defect create|defect attachment|defect modal|defect fixed fields|task quick-create" frontend/tests/ui-design-system.test.mjs`

Expected: 所有匹配测试 PASS。

- [ ] **Step 5: 运行完整前端和语法验证**

Run: `node --test frontend/tests/*.test.mjs`

Expected: 0 failures。

Run: `node --check frontend/app.js`

Expected: exit 0。

Run: `node --check frontend/bug-rich-text.js`

Expected: exit 0。

Run: `git diff --check -- frontend/index.html frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs`

Expected: 除既有 LF/CRLF 提示外无空白错误。

- [ ] **Step 6: 运行后端字符串兼容回归**

在 `backend/` 下运行：`go test ./internal/store ./internal/app -count=1`

Expected: 与缺陷创建、更新和字符串字段相关测试 PASS；若现有日期提醒测试因当天日期失败，单独记录其测试名和与本功能无关的证据，不把它误报为本功能通过或失败。

- [ ] **Step 7: 浏览器手工验收**

使用本地页面完成以下连续场景并截图记录：

1. 选择项目 A，调整缺陷列表列宽，打开新建弹窗，确认表格中无快捷新建行且列宽未改变。
2. 确认 15 个字段逐行显示；短视口能滚动内容且头尾保持可见；窄屏标签堆叠无横向溢出。
3. 两个富文本字段分别设置标题、18px、蓝色文字、黄色高亮、列表和 HTTPS 链接；创建后进入编辑，格式仍存在。
4. 输入 `<img src=x onerror=alert(1)>` 作为旧纯文本或粘贴危险 HTML，确认只显示安全文本/安全格式且无脚本执行。
5. 普通输入 Enter、富文本 Enter、点击面板空白和点击遮罩均不创建；遮罩只关闭未忙碌弹窗。
6. “创建并继续”保持项目和默认负责人，清空标题、富文本、关联项和附件并聚焦标题；“创建缺陷”关闭并返回列表。
7. 模拟一个附件上传失败后重试，网络面板中主体 POST 仅出现一次，重试只上传失败文件。
8. 打开富文本全屏，第一次 Escape 只退出全屏，第二次 Escape 关闭未忙碌弹窗并把焦点还给“+ 新建缺陷”。

- [ ] **Step 8: 最终工作区审计**

Run: `git status --short`

Expected: 只包含执行前已存在的用户改动和本计划声明的前端文件；不得出现构建产物、临时截图、日志、被误删文件或已暂存内容。

Run: `git diff --stat -- frontend/index.html frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs`

Expected: 修改范围只覆盖缺陷弹窗、富文本、快捷新建删除、测试和缓存入口。`frontend/app.js` 与新增文件因当前未跟踪状态须用 `git diff --no-index` 或内容审查单独核验，不得据此覆盖用户已有代码。
