# 缺陷管理行内快速创建 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 将缺陷管理“+ 新建缺陷”改为与任务中心一致的标题优先行内快速创建流程，同时保留完整缺陷弹窗和导入/导出菜单。

**Architecture:** 在缺陷表格中加入独立快速创建 `tbody`，并在 `frontend/app.js` 中维护缺陷专用的打开、提交和草稿状态。渲染层按现有缺陷列顺序与显隐状态生成默认值单元格；提交层使用带项目修订号的快照防止陈旧请求覆盖新项目，并继续调用现有缺陷创建 API。

**Tech Stack:** 原生 HTML/CSS/JavaScript、Node.js `node:test`、现有 Go HTTP API（不修改）

---

## 文件结构与职责

- Modify: `frontend/index.html` — 增加缺陷快速创建表体，并更新前端资源缓存版本。
- Modify: `frontend/app.js` — 增加缺陷快速创建状态、渲染、键盘/空白点击交互、异步提交和生命周期清理。
- Modify: `frontend/styles-ui-system.css` — 让缺陷快速创建行复用任务中心的行高、背景、边框、输入框和焦点样式。
- Modify: `frontend/tests/ui-design-system.test.mjs` — 增加 DOM、默认值、交互、并发、陈旧请求、列配置和样式回归测试。

执行前先运行 `git status --short` 并保存现有工作区状态。上述前端文件在当前工作区已有用户改动，实施时必须使用 `apply_patch` 做局部编辑；提交前用 `git diff` 核对，只暂存本计划新增的变更块。若无法把既有改动与本计划改动安全分离，则跳过该任务的代码提交并保留工作树，不得把用户既有改动一并提交。

### Task 1: 建立缺陷快速创建行的 DOM 合同

**Files:**
- Modify: `frontend/index.html:1337-1358`
- Test: `frontend/tests/ui-design-system.test.mjs:7220-7313`

- [ ] **Step 1: 写入失败的 DOM 测试**

在现有 `bug list exposes the requested new-defect split control` 测试之后加入：

```js
test("defect list reserves a separate inline quick-create body while retaining the full dialog", () => {
  const bugTableStart = uncommentedHtml.indexOf('<table id="bugTable"');
  const bugTable = extractBalancedHtmlElement(uncommentedHtml, bugTableStart, "table");
  const quickBodyIndex = bugTable.indexOf('id="bugQuickCreateRows"');
  const normalBodyIndex = bugTable.indexOf('id="bugRows"');

  assert.ok(bugTableStart >= 0, "the defect table must exist");
  assert.match(
    bugTable,
    /<tbody\b[^>]*\bid=["']bugQuickCreateRows["'][^>]*\bhidden[^>]*><\/tbody>/i,
    "the defect table must reserve a hidden body for its inline draft",
  );
  assert.ok(
    quickBodyIndex >= 0 && normalBodyIndex > quickBodyIndex,
    "the inline draft must render before ordinary defect rows",
  );
  assert.match(
    uncommentedHtml,
    /id="bugCreateModal"[^>]*class="modal-overlay"[^>]*hidden/,
    "the legacy full defect dialog must remain available",
  );
});
```

- [ ] **Step 2: 运行测试并确认失败**

Run:

```powershell
node --test --test-name-pattern="defect list reserves a separate inline quick-create body" frontend/tests/ui-design-system.test.mjs
```

Expected: FAIL，错误包含 `the defect table must reserve a hidden body for its inline draft`。

- [ ] **Step 3: 添加独立的缺陷快速创建表体**

在 `bugTable` 的 `</thead>` 后、现有 `bugRows` 前加入：

```html
<tbody id="bugQuickCreateRows" hidden></tbody>
<tbody id="bugRows"></tbody>
```

确保删除原位置重复的 `<tbody id="bugRows"></tbody>`，最终两个 `tbody` 各出现一次。

- [ ] **Step 4: 运行测试并确认通过**

Run:

```powershell
node --test --test-name-pattern="defect list reserves a separate inline quick-create body" frontend/tests/ui-design-system.test.mjs
```

Expected: PASS。

- [ ] **Step 5: 创建任务检查点**

```powershell
git diff -- frontend/index.html frontend/tests/ui-design-system.test.mjs
git add -p -- frontend/index.html frontend/tests/ui-design-system.test.mjs
git diff --cached --check
git commit -m "test: reserve defect quick create row"
```

若 `git add -p` 无法隔离会话开始前的改动，不执行 `git commit`，继续保留本任务变更。

### Task 2: 实现缺陷草稿默认值和列感知渲染

**Files:**
- Modify: `frontend/app.js:448-505, 2952-3138, 10567-10608`
- Test: `frontend/tests/ui-design-system.test.mjs:7315` 附近

- [ ] **Step 1: 写入失败的默认值与渲染测试**

加入以下测试：

```js
test("defect inline quick-create exposes fixed defaults and follows defect column configuration", () => {
  assert.match(appJs, /bugQuickCreateRows:\s*\$\("#bugQuickCreateRows"\)/);

  const draftBody = extractFunctionBody(
    appJs,
    /function\s+createBugQuickCreateDraft\s*\(\s*\)\s*\{/,
  );
  assert.match(draftBody, /title:\s*["']["']/);
  assert.match(draftBody, /type:\s*["']功能["']/);
  assert.match(draftBody, /isReproducible:\s*false/);
  assert.match(draftBody, /platforms:\s*\[\]/);
  assert.match(draftBody, /severity:\s*["']major["']/);
  assert.match(draftBody, /priority:\s*["']P2["']/);
  assert.match(draftBody, /status:\s*["']new["']/);

  const fieldRenderer = extractFunctionBody(
    appJs,
    /function\s+renderBugQuickCreateField\s*\(\s*fieldKey\s*\)\s*\{/,
  );
  assert.match(fieldRenderer, /fieldKey\s*===\s*["']name["'][\s\S]*?id="bugQuickCreateTitle"/);
  assert.match(fieldRenderer, /data-bug-column-key=/);
  assert.match(fieldRenderer, /aria-label="缺陷名称"/);
  assert.match(fieldRenderer, /data-bug-quick-create-default/);

  const rowRenderer = extractFunctionBody(
    appJs,
    /function\s+renderBugQuickCreateRow\s*\(\s*\)\s*\{/,
  );
  assert.match(rowRenderer, /getBugColumnOrder\(\)/);
  assert.match(rowRenderer, /bugColumnVisibility/);
  assert.match(rowRenderer, /bugQuickCreateDraft\.title/);
  assert.match(rowRenderer, /data-bug-system-column="actions"/);
});
```

- [ ] **Step 2: 运行测试并确认失败**

Run:

```powershell
node --test --test-name-pattern="defect inline quick-create exposes fixed defaults" frontend/tests/ui-design-system.test.mjs
```

Expected: FAIL，最先缺少 `bugQuickCreateRows` 元素映射或 `createBugQuickCreateDraft`。

- [ ] **Step 3: 注册 DOM 元素和独立状态**

在 `elements` 的缺陷行映射旁加入：

```js
bugQuickCreateRows: $("#bugQuickCreateRows"),
```

在缺陷列状态定义前加入：

```js
let bugQuickCreateOpen = false;
let bugQuickCreateSubmitting = false;
let bugQuickCreateDraft = null;

function createBugQuickCreateDraft() {
  return {
    title: "",
    type: "功能",
    isReproducible: false,
    platforms: [],
    severity: "major",
    priority: "P2",
    status: "new",
    foundVersionID: 0,
  };
}
```

- [ ] **Step 4: 实现标题同步和列感知渲染**

在 `getBugColumnOrder` 后加入：

```js
function syncBugQuickCreateTitle() {
  const titleInput = $("#bugQuickCreateTitle");
  if (!titleInput || !bugQuickCreateDraft) return "";
  bugQuickCreateDraft.title = titleInput.value;
  titleInput.removeAttribute("aria-invalid");
  return bugQuickCreateDraft.title;
}

function renderBugQuickCreateField(fieldKey) {
  if (!bugQuickCreateDraft) {
    return `<td class="bug-quick-create-cell" data-bug-column-key="${escapeAttribute(fieldKey)}"></td>`;
  }
  if (fieldKey === "name") {
    return `
      <td class="bug-quick-create-cell bug-quick-create-name-cell" data-bug-column-key="name">
        <span class="bug-quick-create-status-dot" aria-hidden="true"></span>
        <input id="bugQuickCreateTitle" class="bug-quick-create-title" type="text" maxlength="255" autocomplete="off" placeholder="输入标题，回车确认" aria-label="缺陷名称" value="${escapeAttribute(bugQuickCreateDraft.title)}" />
      </td>`;
  }
  const values = {
    number: "-",
    type: bugQuickCreateDraft.type,
    severity: label(bugQuickCreateDraft.severity),
    reproducible: "否",
    priority: bugQuickCreateDraft.priority,
    platforms: "-",
    status: label(bugQuickCreateDraft.status),
    version: "-",
    images: "-",
    attachments: "-",
  };
  const value = Object.hasOwn(values, fieldKey) ? values[fieldKey] : "-";
  return `<td class="bug-quick-create-cell" data-bug-column-key="${escapeAttribute(fieldKey)}" data-bug-quick-create-default>${escapeHTML(value)}</td>`;
}

function renderBugQuickCreateRow() {
  if (!elements.bugQuickCreateRows) return;
  elements.bugQuickCreateRows.hidden = !bugQuickCreateOpen;
  if (!bugQuickCreateOpen) {
    elements.bugQuickCreateRows.innerHTML = "";
    return;
  }
  if (!bugQuickCreateDraft) bugQuickCreateDraft = createBugQuickCreateDraft();
  const orderedKeys = getBugColumnOrder();
  elements.bugQuickCreateRows.innerHTML = `
    <tr class="bug-quick-create-row">
      ${orderedKeys.map((fieldKey) => renderBugQuickCreateField(fieldKey)).join("")}
      <td data-bug-system-column="actions"></td>
    </tr>`;
  $$('[data-bug-column-key]', elements.bugQuickCreateRows).forEach((cell) => {
    cell.hidden = !bugColumnVisibility.has(cell.dataset.bugColumnKey);
  });
}
```

在 `renderBugs` 的普通列表分支设置 `elements.bugRows.innerHTML` 之前调用 `renderBugQuickCreateRow()`。字段拖拽成功、字段显隐切换和自定义字段附加完成后也调用 `renderBugQuickCreateRow()`；调用前不得重建 `bugQuickCreateDraft`，保证标题保留。

- [ ] **Step 5: 运行聚焦测试和缺陷字段配置回归**

Run:

```powershell
node --test --test-name-pattern="defect inline quick-create exposes fixed defaults|bug list exposes the task-center field panel|defect fixed fields" frontend/tests/ui-design-system.test.mjs
```

Expected: PASS。

- [ ] **Step 6: 创建任务检查点**

```powershell
git diff -- frontend/app.js frontend/tests/ui-design-system.test.mjs
git add -p -- frontend/app.js frontend/tests/ui-design-system.test.mjs
git diff --cached --check
git commit -m "feat: render defect quick create draft"
```

若无法隔离既有改动，保留工作树并跳过提交。

### Task 3: 对齐打开、Enter、Esc 和空白单击行为

**Files:**
- Modify: `frontend/app.js:1122-1225, 3240-3266`
- Test: `frontend/tests/ui-design-system.test.mjs:5880-6341, 7220-7313`

- [ ] **Step 1: 写入失败的入口和键盘测试**

加入：

```js
test("new-defect action opens the inline row and mirrors task quick-create keyboard behavior", () => {
  const createHandler = appJs.match(
    /on\(elements\.bugCreateButton,\s*["']click["'],[\s\S]*?\n\}\);/,
  )?.[0] ?? "";
  assert.match(createHandler, /openBugQuickCreateRow\(\)/);
  assert.doesNotMatch(createHandler, /bugCreateModal\.hidden\s*=\s*false/);

  const opener = extractFunctionBody(appJs, /function\s+openBugQuickCreateRow\s*\(\s*\)\s*\{/);
  assert.match(opener, /state\.activeProjectId/);
  assert.match(opener, /bugQuickCreateOpen\s*=\s*true/);
  assert.match(opener, /renderBugQuickCreateRow\(\)/);
  assert.match(opener, /#bugQuickCreateTitle/);

  assert.match(
    appJs,
    /#bugQuickCreateTitle[\s\S]*?event\.key\s*===\s*["']Escape["'][\s\S]*?closeBugQuickCreateRow\(\)[\s\S]*?event\.key\s*===\s*["']Enter["'][\s\S]*?submitBugQuickCreate\(\)/,
  );
});
```

- [ ] **Step 2: 写入失败的空白单击与滚动条保护测试**

加入可执行测试：

```js
test("defect inline quick-create saves only on completed primary blank clicks", async () => {
  const clickHandlers = [...appJs.matchAll(
    /on\(\s*document\s*,\s*["']click["']\s*,\s*async\s*\(\s*event\s*\)\s*=>\s*\{([\s\S]*?)\n\s*\}\s*\);/g,
  )].map((match) => match[1]);
  const body = clickHandlers.find((handler) => handler.includes("bugQuickCreateOpen")) ?? "";
  assert.notEqual(body, "");

  const matchingTarget = (...matches) => ({
    closest(selector) {
      return selector.split(",").some((part) => matches.includes(part.trim())) ? this : null;
    },
  });
  const calls = { submit: 0, close: 0 };
  const handler = new Function(
    "bugQuickCreateOpen", "bugQuickCreateSubmitting", "bugQuickCreateDraft",
    "submitBugQuickCreate", "closeBugQuickCreateRow", "isBugQuickCreateScrollbarEvent",
    "syncBugQuickCreateTitle",
    `return async function defectBlankClick(event) {${body}};`,
  )(
    true,
    false,
    { title: "可保存缺陷" },
    async () => { calls.submit += 1; },
    () => { calls.close += 1; },
    () => false,
    () => {},
  );

  await handler({ button: 0, target: matchingTarget() });
  assert.deepEqual(calls, { submit: 1, close: 0 });

  for (const selector of ["#bugCreateButton", "#bugQuickCreateRows", "button", "a", "input", "select", "textarea", "[role=button]", "[role=menuitem]"]) {
    calls.submit = 0;
    calls.close = 0;
    await handler({ button: 0, target: matchingTarget(selector) });
    assert.deepEqual(calls, { submit: 0, close: 0 }, `${selector} must not submit or close the draft`);
  }
});
```

- [ ] **Step 3: 运行两个测试并确认失败**

Run:

```powershell
node --test --test-name-pattern="new-defect action opens the inline row|defect inline quick-create saves only" frontend/tests/ui-design-system.test.mjs
```

Expected: FAIL，缺少 `openBugQuickCreateRow` 或缺陷空白单击处理器。

- [ ] **Step 4: 实现打开、关闭和滚动条保护**

在缺陷快速创建渲染函数后加入：

```js
function openBugQuickCreateRow() {
  const projectID = Number(state.activeProjectId || 0);
  if (!Number.isInteger(projectID) || projectID <= 0) {
    writeLog("请先选择有效项目", true);
    return;
  }
  closeBugStatusMenu();
  closeBugFilterPanel();
  closeBugSortMenu();
  closeBugGroupMenu();
  closeBugColumnMenu();
  closeBugCreateMenu();
  if (!bugQuickCreateOpen) bugQuickCreateDraft = createBugQuickCreateDraft();
  bugQuickCreateOpen = true;
  renderBugQuickCreateRow();
  requestAnimationFrame(() => $("#bugQuickCreateTitle")?.focus());
}

function closeBugQuickCreateRow() {
  bugQuickCreateOpen = false;
  bugQuickCreateSubmitting = false;
  bugQuickCreateDraft = null;
  renderBugQuickCreateRow();
}

function isBugQuickCreateScrollbarEvent(event) {
  return isTaskQuickCreateScrollbarEvent(event);
}
```

将现有 `bugCreateButton` 点击处理器替换为：

```js
on(elements.bugCreateButton, "click", () => {
  openBugQuickCreateRow();
});
```

- [ ] **Step 5: 实现标题同步、键盘和空白单击事件**

在任务快速创建事件旁加入：

```js
on(document, "input", (event) => {
  const titleInput = event.target.closest("#bugQuickCreateTitle");
  if (!titleInput || !bugQuickCreateDraft) return;
  syncBugQuickCreateTitle();
});

on(document, "compositionend", (event) => {
  const titleInput = event.target.closest("#bugQuickCreateTitle");
  if (!titleInput || !bugQuickCreateDraft) return;
  syncBugQuickCreateTitle();
});

on(document, "keydown", async (event) => {
  const titleInput = event.target.closest("#bugQuickCreateTitle");
  if (!titleInput) return;
  if (event.key === "Escape") {
    event.preventDefault();
    closeBugQuickCreateRow();
    return;
  }
  if (event.key === "Enter") {
    if (event.isComposing) return;
    event.preventDefault();
    syncBugQuickCreateTitle();
    await submitBugQuickCreate();
  }
});

on(document, "click", async (event) => {
  if (!bugQuickCreateOpen || bugQuickCreateSubmitting) return;
  if (event.button !== 0) return;
  if (event.target.closest("#bugCreateButton")) return;
  if (event.target.closest("#bugQuickCreateRows")) return;
  if (event.target.closest('button, a, input, select, textarea, [role="button"], [role="menuitem"]')) return;
  if (isBugQuickCreateScrollbarEvent(event)) return;
  syncBugQuickCreateTitle();
  if (bugQuickCreateDraft?.title.trim()) {
    await submitBugQuickCreate();
  } else {
    closeBugQuickCreateRow();
  }
});
```

Task 4 会实现 `submitBugQuickCreate`；在本任务中先加入最小声明以便语法检查和事件测试运行：

```js
async function submitBugQuickCreate() {
  return false;
}
```

- [ ] **Step 6: 运行交互测试和语法检查**

Run:

```powershell
node --test --test-name-pattern="new-defect action opens the inline row|defect inline quick-create saves only|bug list exposes the requested new-defect split control" frontend/tests/ui-design-system.test.mjs
node --check frontend/app.js
```

Expected: PASS。更新旧分离按钮测试：完整弹窗存在断言保留；“主按钮打开弹窗”断言改为“主按钮调用 `openBugQuickCreateRow` 且不修改 `bugCreateModal.hidden`”。

- [ ] **Step 7: 创建任务检查点**

```powershell
git diff -- frontend/app.js frontend/tests/ui-design-system.test.mjs
git add -p -- frontend/app.js frontend/tests/ui-design-system.test.mjs
git diff --cached --check
git commit -m "feat: align defect quick create interactions"
```

若无法隔离既有改动，保留工作树并跳过提交。

### Task 4: 实现默认请求、重复提交保护和项目生命周期隔离

**Files:**
- Modify: `frontend/app.js:1045-1062, 4167-4220, 5490-5578, 6053-6127` 及 `submitBugQuickCreate`
- Test: `frontend/tests/ui-design-system.test.mjs` 缺陷快速创建测试区

- [ ] **Step 1: 写入失败的异步提交测试**

加入：

```js
test("defect quick-create submits fixed defaults, deduplicates, and ignores stale completion", async () => {
  const body = extractFunctionBody(
    appJs,
    /async\s+function\s+submitBugQuickCreateWithDependencies\s*\(\s*snapshot\s*,\s*dependencies\s*\)\s*\{/,
  );
  assert.notEqual(body, "");
  const submit = new Function(
    `return async function submitBugQuickCreateWithDependencies(snapshot, dependencies) {${body}}`,
  )();

  let resolveRequest;
  const request = new Promise((resolve) => { resolveRequest = resolve; });
  const trace = [];
  let pending = false;
  let current = true;
  const dependencies = {
    isSubmitting: () => pending,
    setSubmitting: (value) => { pending = value; trace.push(`busy:${value}`); },
    create: async (snapshot) => { trace.push(["create", snapshot]); await request; },
    isCurrent: () => current,
    close: () => { pending = false; current = false; trace.push("close"); },
    refresh: async () => trace.push("refresh"),
    fail: (error) => trace.push(["fail", error.message]),
  };
  const snapshot = { projectID: 4, projectRevision: 7, title: "行内缺陷" };
  const first = submit(snapshot, dependencies);
  const duplicate = await submit(snapshot, dependencies);
  assert.equal(duplicate, false, "a pending draft must not create twice");
  resolveRequest();
  assert.equal(await first, true);
  assert.deepEqual(trace.map((item) => Array.isArray(item) ? item[0] : item), ["busy:true", "create", "close", "refresh"]);

  pending = false;
  current = false;
  trace.length = 0;
  await submit(snapshot, { ...dependencies, create: async () => trace.push("create") });
  assert.deepEqual(trace, ["busy:true", "create"], "stale completion must not close or refresh the new project");
});
```

- [ ] **Step 2: 写入失败的请求合同和生命周期测试**

加入：

```js
test("defect quick-create request and lifecycle match the approved contract", () => {
  const submitter = extractFunctionBody(appJs, /async\s+function\s+submitBugQuickCreate\s*\(\s*\)\s*\{/);
  assert.match(submitter, /syncBugQuickCreateTitle\(\)/);
  assert.match(submitter, /aria-invalid/);
  assert.match(submitter, /type:\s*["']功能["']/);
  assert.match(submitter, /is_reproducible:\s*false/);
  assert.match(submitter, /platforms:\s*\[\]/);
  assert.match(submitter, /severity:\s*["']major["']/);
  assert.match(submitter, /priority:\s*["']P2["']/);
  assert.match(submitter, /assignee_id:\s*0/);
  assert.match(submitter, /found_version_id:\s*0/);
  assert.match(submitter, /\/api\/v1\/projects\/\$\{current\.projectID\}\/bugs/);

  assert.match(appJs, /function\s+setView\(view\)[\s\S]*?view\s*!==\s*["']bugs["'][\s\S]*?closeBugQuickCreateRow\(\)/);
  assert.match(appJs, /bugCenterFilterButtons[\s\S]*?filter\s*===\s*["']activity["'][\s\S]*?closeBugQuickCreateRow\(\)/);
  assert.match(appJs, /function\s+clearProjectScopedData\(\)[\s\S]*?closeBugQuickCreateRow\(\)/);
  assert.match(appJs, /on\(elements\.logoutButton,[\s\S]*?closeBugQuickCreateRow\(\)/);
  assert.match(appJs, /function\s+setTab\(tabName\)[\s\S]*?group\.id\s*===\s*["']bugsView["'][\s\S]*?tabName\s*!==\s*["']bug-list["'][\s\S]*?closeBugQuickCreateRow\(\)/);
});
```

- [ ] **Step 3: 运行测试并确认失败**

Run:

```powershell
node --test --test-name-pattern="defect quick-create submits fixed defaults|defect quick-create request and lifecycle" frontend/tests/ui-design-system.test.mjs
```

Expected: FAIL，缺少依赖注入提交函数或生命周期清理。

- [ ] **Step 4: 实现可测试的异步提交状态机**

用以下实现替换 Task 3 的最小 `submitBugQuickCreate`：

```js
async function submitBugQuickCreateWithDependencies(snapshot, dependencies) {
  if (dependencies.isSubmitting()) return false;
  dependencies.setSubmitting(true);
  try {
    await dependencies.create(snapshot);
    if (!dependencies.isCurrent(snapshot)) return true;
    dependencies.close();
    await dependencies.refresh(snapshot);
    return true;
  } catch (error) {
    if (dependencies.isCurrent(snapshot)) dependencies.fail(error);
    return false;
  } finally {
    if (dependencies.isCurrent(snapshot)) dependencies.setSubmitting(false);
  }
}

async function submitBugQuickCreate() {
  if (!bugQuickCreateDraft) return false;
  syncBugQuickCreateTitle();
  const title = bugQuickCreateDraft.title.trim();
  if (!title) {
    const titleInput = $("#bugQuickCreateTitle");
    titleInput?.setAttribute("aria-invalid", "true");
    titleInput?.focus();
    return false;
  }
  const projectID = Number(state.activeProjectId || 0);
  if (!Number.isInteger(projectID) || projectID <= 0) {
    writeLog("请先选择有效项目", true);
    return false;
  }
  const snapshot = {
    projectID,
    projectRevision: Number(state.projectContextRevision || 0),
    title,
  };
  return submitBugQuickCreateWithDependencies(snapshot, {
    isSubmitting: () => bugQuickCreateSubmitting,
    setSubmitting: (value) => { bugQuickCreateSubmitting = value; },
    create: current => api(`/api/v1/projects/${current.projectID}/bugs`, {
      method: "POST",
      body: {
        title: current.title,
        type: "功能",
        is_reproducible: false,
        platforms: [],
        severity: "major",
        priority: "P2",
        assignee_id: 0,
        found_version_id: 0,
      },
    }),
    isCurrent: current => bugQuickCreateOpen
      && Number(state.activeProjectId || 0) === current.projectID
      && Number(state.projectContextRevision || 0) === current.projectRevision,
    close: () => closeBugQuickCreateRow(),
    refresh: async () => { await refreshProjectWork(); },
    fail: error => writeLog(error.message || "创建缺陷失败", true),
  });
}
```

- [ ] **Step 5: 添加生命周期清理**

在对应现有函数中加入以下精确规则：

```js
// bugCenterFilterButtons 点击处理器内，写入 filter 后：
if (filter === "activity") closeBugQuickCreateRow();

// setView 的开头：
if (view !== "bugs") closeBugQuickCreateRow();

// setTab 在确认 group 存在后：
if (group.id === "bugsView" && tabName !== "bug-list") closeBugQuickCreateRow();

// clearProjectScopedData 的开头：
closeBugQuickCreateRow();

// logout 点击处理器在清空 token 前：
closeBugQuickCreateRow();
```

项目切换已调用 `clearProjectScopedData`，因此不再添加第二次清理。提交快照同时校验 `activeProjectId` 与 `projectContextRevision`，确保旧请求只完成旧项目创建，不关闭或刷新新项目界面。

- [ ] **Step 6: 运行异步、生命周期和现有附件测试**

Run:

```powershell
node --test --test-name-pattern="defect quick-create submits fixed defaults|defect quick-create request and lifecycle|defect attachment submission|defect create modal" frontend/tests/ui-design-system.test.mjs
node --check frontend/app.js
```

Expected: PASS。

- [ ] **Step 7: 创建任务检查点**

```powershell
git diff -- frontend/app.js frontend/tests/ui-design-system.test.mjs
git add -p -- frontend/app.js frontend/tests/ui-design-system.test.mjs
git diff --cached --check
git commit -m "feat: submit defect quick create safely"
```

若无法隔离既有改动，保留工作树并跳过提交。

### Task 5: 对齐快速创建视觉并完成全量回归

**Files:**
- Modify: `frontend/styles-ui-system.css:7379-7429`
- Modify: `frontend/index.html:10, 3012`
- Test: `frontend/tests/ui-design-system.test.mjs:7195` 附近

- [ ] **Step 1: 写入失败的共享样式测试**

加入：

```js
test("defect and task quick-create rows share dimensions, colors, and focus treatment", () => {
  assert.match(
    uncommentedSystemCss,
    /\.task-quick-create-row\s*>\s*td,[\s\S]*?\.bug-quick-create-row\s*>\s*td\s*\{[\s\S]*?height:\s*46px[\s\S]*?background:\s*#E8F0FF[\s\S]*?border-top:\s*1px solid #D8E5F5[\s\S]*?border-bottom:\s*1px solid #D8E5F5/,
  );
  assert.match(
    uncommentedSystemCss,
    /\.task-quick-create-title,[\s\S]*?\.bug-quick-create-title\s*\{[\s\S]*?height:\s*46px[\s\S]*?border:\s*1px solid #246BFD/,
  );
  assert.match(uncommentedSystemCss, /\.bug-quick-create-name-cell\s*\{[\s\S]*?display:\s*flex[\s\S]*?align-items:\s*center/);
  assert.match(uncommentedSystemCss, /\.bug-quick-create-status-dot\s*\{[\s\S]*?border-radius:\s*50%/);
  assert.match(uncommentedSystemCss, /\.bug-quick-create-title:focus\s*\{[\s\S]*?box-shadow:\s*inset 0 0 0 1px #246BFD/);
  assert.match(uncommentedHtml, /styles-ui-system\.css\?v=20260817-defect-quick-create-v1/);
  assert.match(uncommentedHtml, /app\.js\?v=20260817-defect-quick-create-v1/);
});
```

- [ ] **Step 2: 运行测试并确认失败**

Run:

```powershell
node --test --test-name-pattern="defect and task quick-create rows share" frontend/tests/ui-design-system.test.mjs
```

Expected: FAIL，缺少缺陷快速创建选择器或新缓存版本。

- [ ] **Step 3: 扩展任务中心快速创建样式**

将现有快速创建基础规则扩展为：

```css
body.ui-a-theme .task-quick-create-row > td,
body.ui-a-theme .bug-quick-create-row > td {
  height: 46px;
  padding: 0 8px;
  vertical-align: middle;
  background: #E8F0FF;
  border-top: 1px solid #D8E5F5;
  border-bottom: 1px solid #D8E5F5;
}

body.ui-a-theme .task-quick-create-row > td:first-child,
body.ui-a-theme .bug-quick-create-row > td:first-child {
  padding-left: 12px;
}

body.ui-a-theme .task-quick-create-title,
body.ui-a-theme .bug-quick-create-title {
  min-width: 0;
  flex: 1 1 auto;
  box-sizing: border-box;
  width: 100%;
  height: 46px;
  padding: 0 8px;
  color: var(--ui-text);
  font: inherit;
  background: #fff;
  border: 1px solid #246BFD;
  border-radius: 0;
  outline: none;
}

body.ui-a-theme .task-quick-create-title:focus,
body.ui-a-theme .bug-quick-create-title:focus {
  box-shadow: inset 0 0 0 1px #246BFD;
}

body.ui-a-theme .bug-quick-create-cell {
  position: relative;
  color: #6B7A90;
}

body.ui-a-theme .bug-quick-create-name-cell {
  display: flex;
  align-items: center;
  gap: 8px;
}

body.ui-a-theme .bug-quick-create-status-dot {
  flex: 0 0 auto;
  width: 14px;
  height: 14px;
  border: 1px solid #BAC4D1;
  border-radius: 50%;
  background: #fff;
}
```

保留后续任务中心负责人、状态和日期专属样式不变。

- [ ] **Step 4: 更新资源缓存版本**

在 `frontend/index.html` 中将两个资源查询版本统一更新为：

```html
<link rel="stylesheet" href="/styles-ui-system.css?v=20260817-defect-quick-create-v1" />
<script type="module" src="/app.js?v=20260817-defect-quick-create-v1"></script>
```

同步更新测试中仍硬编码旧 `20260815-defect-fixed-fields-v1` 的缓存版本断言，使整份测试文件只期望新版本。

- [ ] **Step 5: 运行完整前端验证**

Run:

```powershell
node --test frontend/tests/ui-design-system.test.mjs
node --check frontend/app.js
git diff --check -- frontend/index.html frontend/app.js frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs
```

Expected: 全部测试 PASS、JavaScript 语法检查无输出、`git diff --check` 无输出。

- [ ] **Step 6: 手动浏览器验收**

启动现有本地服务并在缺陷管理完成以下检查：

1. 选择有效项目并点击“+ 新建缺陷”，确认表头下方出现浅蓝色行且标题自动聚焦。
2. 输入标题后按 Enter，确认只创建一次、列表刷新，并按当前筛选/排序/分组决定是否显示新缺陷。
3. 再次打开，输入标题后单击普通空白处，确认保存；空标题单击空白处时仅关闭。
4. 按 Esc 取消；点击快速行、工具栏、导入/导出菜单和表格滚动条时不误提交。
5. 调整缺陷字段顺序和显隐，确认快速行同步变化且标题草稿不丢失。
6. 在请求期间切换项目或离开缺陷管理，确认旧请求不会关闭或刷新新项目界面。
7. 确认右侧导入/导出下拉仍工作；完整缺陷弹窗 DOM、缺陷编辑、图片和附件流程无回归。
8. 进入任务中心，确认“+ 新建任务”的快速创建行为未改变。

- [ ] **Step 7: 创建最终检查点**

```powershell
git diff -- frontend/index.html frontend/app.js frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs
git add -p -- frontend/index.html frontend/app.js frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs
git diff --cached --check
git commit -m "feat: add defect inline quick create"
```

若既有改动无法与本功能安全分离，不执行最终提交；在交付说明中列出未提交原因和实际验证结果。
