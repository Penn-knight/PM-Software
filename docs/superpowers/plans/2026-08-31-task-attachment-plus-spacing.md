# Task Attachment Plus Spacing Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让任务详情附件“+”在第三列中的定位与缺陷详情一致，从而缩短它与“附件”文字之间的距离。

**Architecture:** 复用现有任务/缺陷附件按钮居中回归测试，在精确声明和有效 CSS 级联两层锁定 `justify-self: center`。生产代码只把任务按钮的 `justify-self` 从 `end` 改成 `center`，不改结构或交互。

**Tech Stack:** CSS、Node.js 内置测试运行器（`node --test`）。

---

## File map

- `frontend/styles-ui-system.css`：修改任务详情附件按钮在第三列内的定位。
- `frontend/tests/ui-design-system.test.mjs`：扩展现有任务/缺陷附件按钮测试，锁定精确声明与有效级联值。

### Task 1: Match task plus positioning to defect detail

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs:31172-31230`
- Modify: `frontend/styles-ui-system.css:2631-2644`
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Extend the existing contract test with the positioning requirement**

在 `task and defect detail attachment add buttons center their glyphs` 测试的精确选择器循环中，尺寸断言之后加入：

```js
assert.equal(declarationValue(declarations, "justify-self"), "center");
```

并在有效级联属性表中加入：

```js
["justify-self", "center"],
```

修改后的属性表完整内容为：

```js
for (const [property, expected] of [
  ["display", "grid"],
  ["place-items", "center"],
  ["line-height", "1"],
  ["width", "26px"],
  ["height", "26px"],
  ["justify-self", "center"],
]) {
  assert.equal(resolved[property], expected, `${context} attachment add ${property}`);
}
```

- [ ] **Step 2: Run the focused test and verify it fails for the task button**

Run:

```powershell
node --test --test-name-pattern="task and defect detail attachment add buttons center their glyphs" frontend/tests/ui-design-system.test.mjs
```

Expected: FAIL，缺陷按钮已经是 `center`，任务按钮当前实际值为 `end`。

- [ ] **Step 3: Apply the one-line production change**

在 `.task-detail-attachment-add` 中将：

```css
justify-self: end;
```

改为：

```css
justify-self: center;
```

保留同一规则中的 `display: grid`、`place-items: center`、26×26 像素尺寸、`line-height: 1` 及其他声明。

- [ ] **Step 4: Run the focused test and verify it passes**

Run:

```powershell
node --test --test-name-pattern="task and defect detail attachment add buttons center their glyphs" frontend/tests/ui-design-system.test.mjs
```

Expected: PASS（1/1）。

- [ ] **Step 5: Run attachment regressions**

Run:

```powershell
node --test --test-name-pattern="attachment add buttons center|task detail attachment|task attachment delete|defect detail attachment" frontend/tests/ui-design-system.test.mjs
```

Expected: 所有 15 个匹配测试 PASS，上传、预览、删除、下载及缺陷详情行为不变。

- [ ] **Step 6: Check and commit only the scoped hunks**

Run:

```powershell
git diff --check -- frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs
git diff -- frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs
```

Expected: `git diff --check` 无空白错误；功能差异只有任务按钮的一行定位值和两处测试断言。由于样式表存在其他未提交改动，只能暂存本次 CSS hunk：

```powershell
git add -p -- frontend/styles-ui-system.css
git add -- frontend/tests/ui-design-system.test.mjs
git diff --cached --check
git diff --cached
git commit -m "fix: align task attachment plus spacing"
```

### Task 2: Verify the complete UI contract

**Files:**
- Verify: `frontend/styles-ui-system.css`
- Verify: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Run the full UI design-system suite**

Run:

```powershell
node --test frontend/tests/ui-design-system.test.mjs
```

Expected: 新增定位断言及附件测试 PASS；若只剩此前确认忽略的七个既有基线失败，记录名称并不修改无关功能。

- [ ] **Step 2: Verify committed scope**

Run:

```powershell
git show --stat --oneline HEAD
git show --check HEAD
git status --short
```

Expected: 功能提交只包含 `frontend/styles-ui-system.css` 的一行任务按钮定位修改和 `frontend/tests/ui-design-system.test.mjs` 的定位断言；其他用户改动保持未提交。
