# 新建缺陷平台下拉框点击空白保存并关闭实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让新建缺陷的平台多选下拉框在点击外部空白区域时收起，同时完整保留当前表单中的已选平台。

**Architecture:** 继续使用三个平台复选框作为唯一数据源，并保留现有 `change` 事件对摘要文字的即时同步。新增一个纯关闭职责的外部指针事件辅助函数，由现有文档级 `pointerdown` 监听器调用；辅助函数仅切换平台 `<details>.open`，不改动复选框、摘要或网络提交流程。

**Tech Stack:** 原生 HTML `<details>`/复选框、原生 JavaScript 事件委托、Node.js `node:test`

---

## 文件结构

- `frontend/app.js`：新增平台选择器外部点击关闭函数，并接入既有文档级 `pointerdown` 事件链。
- `frontend/tests/ui-design-system.test.mjs`：增加可执行行为测试，覆盖内部点击、外部点击、缺失目标和字段状态保持；同步新的静态资源版本契约。
- `frontend/index.html`：更新所有本地入口资源的统一缓存版本，确保浏览器加载修复后的脚本。

当前工作区的 `frontend/app.js` 在任务开始前已经是未跟踪文件，且三个目标文件均包含此前功能修改。实施时只做精确补丁和差异检查，不暂存或提交这些业务文件，以免把既有用户修改混入新提交。

### Task 1：用失败测试固定平台下拉框关闭契约

**Files:**
- Test: `frontend/tests/ui-design-system.test.mjs:26332`

- [ ] **Step 1：在现有平台摘要测试后增加失败测试**

```js
test("defect create platform dropdown closes on outside pointerdown without clearing selected values", () => {
  const body = extractFunctionBody(
    appJs,
    /function\s+closeBugCreatePlatformPickerOnOutsidePointerDown\s*\(\s*event\s*,\s*form\s*=\s*elements\.bugForm\s*\)\s*\{/,
  );
  assert.notEqual(body, "", "the platform picker needs a scoped outside-pointer close helper");

  const inside = {};
  const outside = {};
  const picker = {
    open: true,
    contains(target) { return target === inside; },
  };
  const checked = [
    { checked: true, value: "iOS" },
    { checked: true, value: "Android" },
    { checked: false, value: "PC" },
  ];
  const summary = { textContent: "iOS、Android" };
  const form = {
    querySelector(selector) {
      if (selector === "[data-bug-platform-picker]") return picker;
      if (selector === "[data-bug-platform-summary]") return summary;
      return null;
    },
  };
  const close = new Function(
    "elements",
    `return function closeBugCreatePlatformPickerOnOutsidePointerDown(event, form = elements.bugForm) {${body}}`,
  )({ bugForm: null });

  assert.equal(close({ target: inside }, form), false);
  assert.equal(picker.open, true, "clicking inside keeps the multi-select open");
  assert.equal(close({}, form), false, "an event without a target is ignored safely");
  assert.equal(close({ target: outside }, form), true);
  assert.equal(picker.open, false, "clicking outside closes the multi-select");
  assert.deepEqual(checked.map(input => [input.checked, input.value]), [
    [true, "iOS"], [true, "Android"], [false, "PC"],
  ]);
  assert.equal(summary.textContent, "iOS、Android", "closing does not clear the saved form summary");

  assert.match(
    appJs,
    /on\(document,\s*"pointerdown",\s*event\s*=>\s*\{[\s\S]*?\[data-bug-create-assignee-picker\][\s\S]*?closeBugCreatePlatformPickerOnOutsidePointerDown\(event\);[\s\S]*?\}\);/,
    "the existing document pointerdown chain must invoke the platform close helper",
  );
});
```

- [ ] **Step 2：运行定向测试并确认失败原因正确**

Run:

```powershell
node --test --test-name-pattern="defect create platform dropdown closes on outside pointerdown" frontend/tests/ui-design-system.test.mjs
```

Expected: `FAIL`，失败点为 `closeBugCreatePlatformPickerOnOutsidePointerDown` 函数体不存在，而不是语法错误或既有测试失败。

- [ ] **Step 3：检查测试补丁范围**

Run:

```powershell
git diff --check -- frontend/tests/ui-design-system.test.mjs
git diff -- frontend/tests/ui-design-system.test.mjs
```

Expected: `git diff --check` 无输出；差异只新增上述行为测试，不改写既有测试语义。

### Task 2：实现最小外部点击关闭逻辑

**Files:**
- Modify: `frontend/app.js:3256-3265`
- Modify: `frontend/app.js:5638-5643`
- Test: `frontend/tests/ui-design-system.test.mjs:26332`

- [ ] **Step 1：在平台摘要同步函数后新增单一职责辅助函数**

```js
function closeBugCreatePlatformPickerOnOutsidePointerDown(event, form = elements.bugForm) {
  const picker = form?.querySelector?.("[data-bug-platform-picker]");
  const target = event?.target;
  if (!picker || !picker.open || !target || picker.contains(target)) return false;
  picker.open = false;
  return true;
}
```

该函数不得调用 `form.reset()`、`syncBugCreatePlatformPicker()`、`fetch()` 或创建缺陷提交逻辑。

- [ ] **Step 2：接入既有文档级 `pointerdown` 监听器**

将当前监听器改为：

```js
on(document, "pointerdown", event => {
  const picker = elements.bugForm?.querySelector?.("[data-bug-create-assignee-picker]");
  if (picker && !picker.contains(event.target)) {
    setBugCreateAssigneePickerOpen(elements.bugForm, false);
  }
  closeBugCreatePlatformPickerOnOutsidePointerDown(event);
});
```

- [ ] **Step 3：重跑定向测试并确认转绿**

Run:

```powershell
node --test --test-name-pattern="defect create platform dropdown closes on outside pointerdown" frontend/tests/ui-design-system.test.mjs
```

Expected: 新测试 `PASS`；未匹配的测试显示为跳过，不出现异常。

- [ ] **Step 4：运行相邻平台与负责人测试**

Run:

```powershell
node --test --test-name-pattern="defect create platform dropdown|defect create owner picker lifecycle" frontend/tests/ui-design-system.test.mjs
```

Expected: 平台摘要、平台外部点击和负责人生命周期相关测试全部 `PASS`。

- [ ] **Step 5：检查实现差异**

Run:

```powershell
git diff --check -- frontend/app.js frontend/tests/ui-design-system.test.mjs
git diff -- frontend/app.js frontend/tests/ui-design-system.test.mjs
```

Expected: 无空白错误；实现只新增辅助函数、一次事件链调用及对应测试。由于目标文件包含任务前既有修改，本步骤不执行 `git add` 或 `git commit`。

### Task 3：发布缓存版本并完成回归验证

**Files:**
- Modify: `frontend/index.html:8-12,3054`
- Modify: `frontend/app.js:1-3`
- Modify: `frontend/tests/ui-design-system.test.mjs` 中全部当前缓存版本断言

- [ ] **Step 1：统一更新本地静态资源缓存版本**

将三个文件中的精确旧令牌：

```text
20260821-bug-list-remove-actions-column-v1
```

统一替换为：

```text
20260821-bug-create-platform-outside-close-v1
```

不得更改 URL、资源顺序或 Task Center 的数据缓存 schema 版本。

- [ ] **Step 2：验证旧版本令牌已清空且新版本覆盖所有既有位置**

Run:

```powershell
rg -n "20260821-bug-list-remove-actions-column-v1" frontend/index.html frontend/app.js frontend/tests/ui-design-system.test.mjs
rg -n "20260821-bug-create-platform-outside-close-v1" frontend/index.html frontend/app.js frontend/tests/ui-design-system.test.mjs
```

Expected: 第一条命令无匹配；第二条命令覆盖 `index.html` 的 5 个本地样式入口、1 个应用入口，`app.js` 的 3 个本地模块导入，以及测试中的全部对应缓存契约。

- [ ] **Step 3：运行 JavaScript 语法检查**

Run:

```powershell
node --check frontend/app.js
node --check frontend/tests/ui-design-system.test.mjs
```

Expected: 两条命令退出码均为 `0`，无输出。

- [ ] **Step 4：运行 UI 设计系统完整测试**

Run:

```powershell
node --test frontend/tests/ui-design-system.test.mjs
```

Expected: 全部测试 `PASS`，失败数为 `0`。

- [ ] **Step 5：运行前端完整测试集**

Run:

```powershell
node --test frontend/tests/*.test.mjs
```

Expected: 全部前端测试 `PASS`，失败数为 `0`。

- [ ] **Step 6：做最终差异与作用域检查**

Run:

```powershell
git diff --check -- frontend/index.html frontend/app.js frontend/tests/ui-design-system.test.mjs
git status --short -- frontend/index.html frontend/app.js frontend/tests/ui-design-system.test.mjs
```

Expected: 无空白错误；状态仅反映这三个原有脏文件。人工确认本次增量只有外部点击关闭辅助函数、监听器接入、行为测试和统一缓存令牌更新。由于这些文件含有任务前修改，本计划不创建业务代码提交。
