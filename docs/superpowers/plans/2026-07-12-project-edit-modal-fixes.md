# 编辑项目弹窗异常修复实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 修复编辑项目弹窗的项目图片错位和“保存修改”无响应问题，并加入回归保护。

**Architecture:** 保留单页前端现有的共享弹窗、`api()` 和 `loadProjects()` 数据流。先用现有 Node 静态测试锁定 DOM/CSS/事件契约，再最小化调整图片层级和提交处理；提交处理统一负责校验、忙碌状态、成功关闭以及失败恢复。

**Tech Stack:** 原生 HTML、CSS、JavaScript，Node.js `node:test`，Go 后端 API（只验证，不预期修改）。

---

## 文件结构

- 修改 `frontend/tests/ui-design-system.test.mjs`：增加项目图片布局和编辑提交反馈的回归断言。
- 修改 `frontend/styles-ui-system.css`：固定预览图定位、裁切和占位图/徽标层级。
- 修改 `frontend/app.js`：修正编辑表单提交链路，加入校验、保存状态与错误恢复。
- 不修改 `frontend/index.html`，除非根因调查证明现有外部提交按钮的 `form="projectEditForm"` 关联失效。

### Task 1: 确认根因与建立失败用例

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs`
- Inspect: `frontend/app.js:999-1131`
- Inspect: `frontend/styles-ui-system.css:879-944`

- [ ] **Step 1: 运行现有前端测试建立基线**

Run: `node --test frontend/tests/*.test.mjs`

Expected: 当前测试通过，证明两个用户报告的问题尚未被测试覆盖。

- [ ] **Step 2: 检查运行时语法和编辑链路**

Run: `node --check frontend/app.js`

Expected: `frontend/app.js` 语法有效；若失败，先记录报错行并将其作为保存无响应的根因继续追踪。

- [ ] **Step 3: 写入图片布局失败测试**

在现有项目编辑弹窗测试中增加精确断言，要求预览图绝对填满容器、占位图具备明确层级、徽标位于最上层：

```js
for (const snippet of [
  "body.ui-a-theme .project-edit-image-upload img",
  "position: absolute",
  "inset: 0",
  "object-fit: cover",
  "body.ui-a-theme .project-edit-image-placeholder",
  "z-index: 1",
  "body.ui-a-theme .project-edit-image-badge",
  "z-index: 2",
]) {
  assert.match(styles, new RegExp(escapeRegExp(snippet)), `missing project image rule: ${snippet}`);
}
```

- [ ] **Step 4: 写入保存反馈失败测试**

增加断言，要求提交处理定位提交按钮、校验项目 ID、设置 busy 状态，并使用 `try/catch/finally` 恢复按钮：

```js
assert.match(app, /on\(elements\.projectEditForm,\s*["']submit["'],\s*async/);
assert.match(app, /event\.currentTarget\.checkValidity\(\)/);
assert.match(app, /projectID\s*<=\s*0/);
assert.match(app, /submitButton\.disabled\s*=\s*true/);
assert.match(app, /try\s*\{/);
assert.match(app, /catch\s*\(error\)/);
assert.match(app, /finally\s*\{/);
assert.match(app, /submitButton\.disabled\s*=\s*false/);
```

- [ ] **Step 5: 运行新增测试并确认 RED**

Run: `node --test frontend/tests/ui-design-system.test.mjs`

Expected: FAIL，且失败信息只指向缺少图片层级规则和保存反馈处理。

### Task 2: 最小修复图片显示

**Files:**
- Modify: `frontend/styles-ui-system.css:893-944`
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: 固定图片、占位图和徽标层级**

将相关规则调整为：

```css
body.ui-a-theme .project-edit-image-upload img {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  z-index: 0;
}

body.ui-a-theme .project-edit-image-placeholder {
  position: relative;
  z-index: 1;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

body.ui-a-theme .project-edit-image-badge {
  z-index: 2;
}
```

- [ ] **Step 2: 运行图片回归测试并确认 GREEN**

Run: `node --test frontend/tests/ui-design-system.test.mjs`

Expected: 图片布局断言 PASS；保存反馈断言仍 FAIL。

### Task 3: 最小修复保存交互

**Files:**
- Modify: `frontend/app.js:1111-1131`
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: 用可恢复的提交处理替换现有处理器**

处理器应执行以下等价逻辑：

```js
on(elements.projectEditForm, "submit", async (event) => {
  event.preventDefault();
  const formElement = event.currentTarget;
  if (!formElement.checkValidity()) {
    formElement.reportValidity();
    return;
  }
  const form = new FormData(formElement);
  const projectID = Number(form.get("project_id"));
  if (!Number.isInteger(projectID) || projectID <= 0) {
    writeLog("无法识别要保存的项目，请关闭弹窗后重试", true);
    return;
  }
  const submitButton = document.querySelector('[type="submit"][form="projectEditForm"]');
  const originalText = submitButton?.textContent || "保存修改";
  if (submitButton) {
    submitButton.disabled = true;
    submitButton.textContent = "保存中...";
  }
  try {
    await api(`/api/v1/projects/${projectID}`, {
      method: "PATCH",
      body: {
        name: form.get("name"),
        code: form.get("code"),
        description: form.get("description"),
        image_data: state.projectEditImageData,
        status: form.get("status"),
      },
    });
    state.activeProjectId = projectID;
    elements.projectEditModal.hidden = true;
    writeLog("项目已保存");
    await loadProjects();
    setProjectIDDefaults(projectID);
    await refreshProjectWork();
  } catch (error) {
    writeLog(error?.message || "项目保存失败，请重试", true);
  } finally {
    if (submitButton) {
      submitButton.disabled = false;
      submitButton.textContent = originalText;
    }
  }
});
```

若 `elements` 尚未包含弹窗引用，则在元素映射中加入：

```js
projectEditModal: $("#projectEditModal"),
```

- [ ] **Step 2: 运行编辑弹窗测试并确认 GREEN**

Run: `node --test frontend/tests/ui-design-system.test.mjs`

Expected: PASS。

### Task 4: 全量验证

**Files:**
- Verify: `frontend/app.js`
- Verify: `frontend/tests/*.test.mjs`
- Verify: `backend/...`

- [ ] **Step 1: 检查 JavaScript 语法**

Run: `node --check frontend/app.js`

Expected: exit code 0，无语法错误。

- [ ] **Step 2: 执行全部前端测试**

Run: `node --test frontend/tests/*.test.mjs`

Expected: 全部 PASS，无失败或跳过。

- [ ] **Step 3: 执行后端测试确认接口契约未回归**

Run: `go test ./...`

Working directory: `backend`

Expected: 全部 PASS。

- [ ] **Step 4: 检查最终差异**

Run: `git diff -- frontend/app.js frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs`

Expected: 仅包含项目编辑弹窗图片布局、保存处理和对应测试，没有无关重构。
