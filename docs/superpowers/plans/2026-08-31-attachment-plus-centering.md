# Attachment Plus Centering Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让任务详情和缺陷详情附件按钮中的“+”字符在现有 26×26 像素点击区域内稳定地水平、垂直居中。

**Architecture:** 不改标记和事件逻辑，只在两个现有按钮选择器上增加相同的 CSS Grid 内容对齐声明。测试读取去除注释后的最终 CSS 声明，确保 `line-height: 1` 位于 `font` 简写之后并真正生效。

**Tech Stack:** CSS、Node.js 内置测试运行器（`node --test`）。

---

## File map

- `frontend/styles-ui-system.css`：为任务与缺陷详情的附件添加按钮增加相同的内容居中规则。
- `frontend/tests/ui-design-system.test.mjs`：锁定两个按钮的尺寸、布局方式和最终行高。

### Task 1: Center both attachment-add glyphs

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs:31156-31249`
- Modify: `frontend/styles-ui-system.css:719-730`
- Modify: `frontend/styles-ui-system.css:2631-2642`
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Write the failing centering contract test**

在缺陷详情附件标题测试之后加入：

```js
test("task and defect detail attachment add buttons center their glyphs", () => {
  const css = stripCssComments(systemCss);
  const selectors = [
    "body.ui-a-theme .bug-detail-add-attachment",
    ".task-detail-attachment-add",
  ];

  for (const selector of selectors) {
    const declarations = declarationsForExactSelector(css, selector).at(-1) || "";
    assert.notEqual(declarations, "", `${selector} must define its own button layout`);
    assert.equal(declarationValue(declarations, "display"), "grid");
    assert.equal(declarationValue(declarations, "place-items"), "center");
    assert.equal(declarationValue(declarations, "line-height"), "1");
    assert.equal(declarationValue(declarations, "width"), "26px");
    assert.equal(declarationValue(declarations, "height"), "26px");
  }
});
```

- [ ] **Step 2: Run the focused test and verify it fails**

Run:

```powershell
node --test --test-name-pattern="task and defect detail attachment add buttons center their glyphs" frontend/tests/ui-design-system.test.mjs
```

Expected: FAIL，因为两个按钮尚未声明 `display: grid`、`place-items: center` 和最终 `line-height: 1`。

- [ ] **Step 3: Add the minimal centering declarations to the defect button**

将缺陷按钮基础规则调整为：

```css
body.ui-a-theme .bug-detail-add-attachment {
  display: grid;
  place-items: center;
  justify-self: center;
  width: 26px;
  height: 26px;
  padding: 0;
  color: #64748b;
  background: transparent;
  border: 0;
  border-radius: 4px;
  font: 20px/26px "Microsoft YaHei", "微软雅黑", sans-serif;
  line-height: 1;
  cursor: pointer;
}
```

`line-height: 1` 必须位于 `font` 简写之后，避免被简写中的 `26px` 行高覆盖。缺陷上传中的“…”沿用这个按钮并自动居中。

- [ ] **Step 4: Add the same centering declarations to the task button**

将任务按钮基础规则调整为：

```css
.task-detail-attachment-add {
  display: grid;
  place-items: center;
  justify-self: end;
  width: 26px;
  height: 26px;
  padding: 0;
  color: #64748b;
  background: transparent;
  border: 0;
  border-radius: 4px;
  font: 20px/26px "Microsoft YaHei", "微软雅黑", sans-serif;
  line-height: 1;
  cursor: pointer;
}
```

`justify-self: end` 保留按钮在标题行右侧的位置，只改变按钮内部字符的对齐。

- [ ] **Step 5: Run the focused test and verify it passes**

Run:

```powershell
node --test --test-name-pattern="task and defect detail attachment add buttons center their glyphs" frontend/tests/ui-design-system.test.mjs
```

Expected: PASS（1/1）。

- [ ] **Step 6: Run attachment regressions**

Run:

```powershell
node --test --test-name-pattern="attachment add buttons center|task detail attachment|task attachment delete|defect detail attachment" frontend/tests/ui-design-system.test.mjs
```

Expected: 所有匹配测试 PASS，任务与缺陷附件选择、上传、预览、删除和下载行为保持不变。

- [ ] **Step 7: Check the scoped diff and commit**

Run:

```powershell
git diff --check -- frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs
git diff -- frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs
```

Expected: `git diff --check` 无空白错误；差异只包含两个按钮的三项居中声明和对应测试。由于样式表存在其他未提交改动，必须只暂存本次两个 CSS hunk，不得整文件暂存无关内容。

Commit:

```powershell
git add -p -- frontend/styles-ui-system.css
git add -- frontend/tests/ui-design-system.test.mjs
git diff --cached --check
git commit -m "fix: center attachment add glyphs"
```

### Task 2: Verify the complete feature contract

**Files:**
- Verify: `frontend/styles-ui-system.css`
- Verify: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Run the full UI design-system suite**

Run:

```powershell
node --test frontend/tests/ui-design-system.test.mjs
```

Expected: 新增居中测试和附件测试 PASS；若只剩此前确认忽略的七个既有基线失败，记录其名称并且不修改无关功能。

- [ ] **Step 2: Verify committed scope**

Run:

```powershell
git show --stat --oneline HEAD
git show --check HEAD
git status --short
```

Expected: 功能提交只包含 `frontend/styles-ui-system.css` 的两个居中 hunk 与 `frontend/tests/ui-design-system.test.mjs`；其他用户改动仍保持未提交。
