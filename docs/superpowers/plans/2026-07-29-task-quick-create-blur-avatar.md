# 任务快速创建失焦保存与负责人头像 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让任务中心内联快速创建行在标题非空时失焦保存，并把负责人改为“头像 + 截断姓名”的可选择标签。

**Architecture:** 保持 `taskQuickCreateDraft` 作为创建行唯一草稿状态。页面级 `pointerdown` 根据标题是否有非空内容决定提交或关闭；负责人字段仍使用现有用户列表，但将文字选择器透明覆盖在“头像 + 姓名”标签上。

**Tech Stack:** 原生 JavaScript、HTML 模板、CSS、Node.js 内置测试运行器。

---

### Task 1: 写失焦保存与头像负责人回归测试

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: 写失败测试**

```js
assert.match(appJs, /if \(taskQuickCreateDraft\.title\.trim\(\)\) \{[\s\S]*?await submitTaskQuickCreate\(\);[\s\S]*?\} else \{[\s\S]*?closeTaskQuickCreateRow\(\);/);
assert.match(appJs, /class="task-quick-create-avatar"[\s\S]*?task-quick-create-assignee-name[\s\S]*?<select class="task-quick-create-assignee"[\s\S]*?data-task-quick-create-field="assignee"/);
assert.match(uncommentedSystemCss, /\.task-quick-create-assignee\s*\{[\s\S]*?opacity:\s*0/);
```

- [ ] **Step 2: 验证测试失败**

Run: `node --test --test-name-pattern='quick-create blur' frontend/tests/ui-design-system.test.mjs`

Expected: FAIL，因为现有空白处逻辑始终取消，负责人仍使用文字选择框。

### Task 2: 实现最小交互与样式

**Files:**
- Modify: `frontend/app.js:970-1010,4430-4560`
- Modify: `frontend/styles-ui-system.css:4130-4170`

- [ ] **Step 1: 失焦处理按标题内容分支**

```js
if (taskQuickCreateDraft?.title.trim()) {
  await submitTaskQuickCreate();
} else {
  closeTaskQuickCreateRow();
}
```

- [ ] **Step 2: 将负责人字段渲染为头像按钮**

```js
return `<td class="task-quick-create-cell task-quick-create-assignee-cell">
  <span class="task-quick-create-avatar" aria-hidden="true">${escapeHTML(selectedName.slice(0, 1))}</span>
  <span class="task-quick-create-assignee-name">${escapeHTML(selectedName)}</span>
  <select class="task-quick-create-assignee" data-task-quick-create-field="assignee" aria-label="选择负责人">${options}</select>
</td>`;
```

- [ ] **Step 3: 为头像按钮增加可见键盘焦点和指针样式**

```css
body.ui-a-theme .task-quick-create-avatar {
  pointer-events: none;
}
body.ui-a-theme .task-quick-create-assignee-name {
  max-width: 72px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
body.ui-a-theme .task-quick-create-assignee {
  position: absolute;
  opacity: 0;
}
body.ui-a-theme .task-quick-create-assignee:focus-visible + .task-quick-create-avatar {
  box-shadow: 0 0 0 2px rgba(36, 107, 253, .35);
}
```

### Task 3: 验证

**Files:**
- Test: `frontend/tests/ui-design-system.test.mjs`
- Verify: `frontend/app.js`, `frontend/index.html`, `frontend/styles-ui-system.css`

- [ ] **Step 1: 运行目标测试**

Run: `node --test --test-name-pattern='quick-create blur' frontend/tests/ui-design-system.test.mjs`

Expected: PASS。

- [ ] **Step 2: 运行全量测试与语法检查**

Run: `node --test frontend/tests/*.test.mjs; node --check frontend/app.js`

Expected: 所有测试通过，语法检查退出码为 0。

- [ ] **Step 3: 运行资源加载检查**

Run: `Invoke-WebRequest -UseBasicParsing http://localhost:8080/ -TimeoutSec 5`

Expected: 状态码 200。
