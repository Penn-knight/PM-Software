# 行内新建任务空白点击保存 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在任务中心行内新建任务时，按回车或点击新建行之外的空白区域都能保存已输入标题。

**Architecture:** 保留标题输入框现有的 Enter 提交与 `submitTaskQuickCreate` 接口调用。全局 `click` 处理器只忽略行内新建控件和表格原生滚动条；普通表格空白区域走既有的有标题提交、空标题关闭分支。

**Tech Stack:** 原生 JavaScript 事件委托、Node.js 内置测试运行器。

---

### Task 1: 为表格内空白点击保存建立回归测试

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs:2815-2850`
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: 在现有 `task inline quick-create saves a titled draft on blur` 测试中添加失败断言**

在 `quickCreateBlurHandler` 断言前增加：

```js
assert.doesNotMatch(
  quickCreateBlurHandler,
  /elements\.taskTable\?\.contains\(event\.target\)/,
  "table whitespace must not be excluded from quick-create save handling",
);
assert.match(
  quickCreateBlurHandler,
  /event\.target\.closest\(["']\.task-quick-create-row["']\)/,
  "editing controls inside the inline quick-create row must remain excluded",
);
```

- [ ] **Step 2: 运行测试并确认失败**

Run:

```powershell
node --test frontend/tests/ui-design-system.test.mjs
```

Expected: 新断言失败，指出任务表格仍被整体排除。

### Task 2: 收窄空白点击处理器的排除范围

**Files:**
- Modify: `frontend/app.js:996-1005`
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: 用以下最小处理器替换现有的全局 `pointerdown` 判断**

```js
on(document, "pointerdown", async (event) => {
  if (!taskQuickCreateOpen || taskQuickCreateSubmitting) return;
  if (event.target.closest(".task-quick-create-row")) return;
  if (event.target.closest("[data-open-task-create]")) return;
  if (taskQuickCreateDraft?.title.trim()) {
    await submitTaskQuickCreate();
  } else {
    closeTaskQuickCreateRow();
  }
});
```

此变更保留行内控件的编辑能力，同时让任务表格的空白区域可提交草稿。Enter 处理器与创建 API 不做改动。

- [ ] **Step 2: 运行测试并确认通过**

Run:

```powershell
node --test frontend/tests/ui-design-system.test.mjs
```

Expected: 全部测试通过，包含新增的表格空白点击回归测试。

### Task 3: 静态与服务验证

**Files:**
- Verify: `frontend/app.js`
- Verify: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: 检查脚本语法**

Run:

```powershell
node --check frontend/app.js
```

Expected: 退出码 0。

- [ ] **Step 2: 确认本地服务仍可加载页面**

Run:

```powershell
$response = Invoke-WebRequest -UseBasicParsing "http://localhost:8080/" -TimeoutSec 5
"status=$($response.StatusCode)"
```

Expected: 输出 `status=200`。

### 用户约束

- 不创建 Git 分支、不暂存、不提交。
- 不修改任务字段、创建接口、表格样式或列宽行为。
