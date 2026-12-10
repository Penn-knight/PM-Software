# 中间结构树分割线一致性 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 将中间侧栏树状导航的分组线统一为任务中心参考图的内缩 1px 分割线。

**Architecture:** 在 `index.html` 中为任务中心、项目树和系统管理的边界节点添加同一个 `context-tree-divider` 标记。`styles-ui-system.css` 只在该共享标记上定义分割线几何属性，并在主题层撤销项目树的整行顶部边框；现有页面特定类保留以避免影响选择器和交互。

**Tech Stack:** 静态 HTML、层叠 CSS、Node.js 内置 `node:test`/`assert`。

---

## 文件结构

- `frontend/index.html`：中间侧栏结构树的静态标记；为全部分组边界添加共享类。
- `frontend/styles-ui-system.css`：当前 UI 主题的共享分割线样式，以及项目树旧顶部边框的覆盖规则。
- `frontend/tests/ui-design-system.test.mjs`：验证共享标记、统一几何属性和项目树边框覆盖的 UI 合约测试。

### Task 1: 编写共享分割线的失败测试

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs:405-432, 1526-1561, 1969-1984`
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: 用共享类契约替换分割线断言，并覆盖项目树**

  在任务中心结构树测试之后加入以下测试；将现有两个系统管理分割线测试中的 `settings-structure-divider` 类和专用 CSS 选择器替换为同一共享类与 `body.ui-a-theme .context-tree-divider` 选择器：

  ```js
  test("all middle context trees use the same inset group divider", () => {
    const taskTree = uncommentedHtml.match(/<section id="taskStructureSection"[\s\S]*?<\/section>/)?.[0] || "";
    const projectTree = uncommentedHtml.match(/<section class="side-section side-projects">[\s\S]*?<\/section>/)?.[0] || "";
    const settingsTrees = ["settingsStructureSection", "notificationSettingsSection"].map((sectionId) =>
      html.match(new RegExp(`<section\\b[^>]*\\bid=["']${sectionId}["'][^>]*>([\\s\\S]*?)<\\/section>`, "i"))?.[1] || "",
    );

    assert.equal(
      [...taskTree.matchAll(/<div class="context-tree-divider task-tree-divider" aria-hidden="true"><\/div>/g)].length,
      2,
      "task center must retain two shared group dividers",
    );
    assert.match(
      projectTree,
      /^<section class="side-section side-projects">\s*<div class="context-tree-divider side-projects-divider" aria-hidden="true"><\/div>/,
      "project tree must start with the shared inner divider",
    );
    for (const settingsTree of settingsTrees) {
      assert.match(
        settingsTree,
        /<div class="context-tree-divider settings-structure-divider" aria-hidden="true"><\/div>\s*$/,
        "settings groups must end with the shared divider",
      );
    }

    const dividerBlocks = declarationsForExactSelector(
      uncommentedSystemCss,
      "body.ui-a-theme .context-tree-divider",
    );
    assert.ok(
      dividerBlocks.some((block) =>
        declarationValue(block, "flex") === "0 0 1px" &&
        declarationValue(block, "height") === "1px" &&
        declarationValue(block, "margin") === "12px 8px" &&
        declarationValue(block, "background") === "var(--ui-border)"),
      "all tree dividers must share the 1px inset separator contract",
    );
  });

  test("project tree disables the legacy full-width top border", () => {
    const projectTreeBlocks = declarationsForExactSelector(
      uncommentedSystemCss,
      "body.ui-a-theme .side-panel .side-projects",
    );
    assert.ok(
      projectTreeBlocks.some((block) =>
        declarationValue(block, "border-top") === "0" &&
        declarationValue(block, "padding-top") === "0"),
      "the themed project tree must rely on the shared inset divider instead of its container border",
    );
  });
  ```

- [ ] **Step 2: 运行单文件测试，确认它在未实现时失败**

  Run: `node --test frontend/tests/ui-design-system.test.mjs`

  Expected: FAIL，错误指出任务中心、项目树或系统管理尚未使用 `context-tree-divider`，或共享 CSS 选择器不存在。

- [ ] **Step 3: 提交失败测试**

  ```powershell
  git add -- frontend/tests/ui-design-system.test.mjs
  git commit -m "test: define shared context tree divider contract"
  ```

### Task 2: 以共享标记和主题样式实现统一分割线

**Files:**
- Modify: `frontend/index.html:150,174,247-250,272,291`
- Modify: `frontend/styles-ui-system.css:501-533,798-803`
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: 为五条现有/新增边界添加共享 HTML 标记**

  在 `frontend/index.html` 中保留已有专用类并添加共享类；在项目树标题前插入新节点：

  ```html
  <div class="context-tree-divider task-tree-divider" aria-hidden="true"></div>
  <!-- 两处 task-tree-divider 都使用上行标记 -->

  <section class="side-section side-projects">
    <div class="context-tree-divider side-projects-divider" aria-hidden="true"></div>
    <p>项目</p>
    <div id="sidebarProjectList" class="side-project-list"></div>
  </section>

  <div class="context-tree-divider settings-structure-divider" aria-hidden="true"></div>
  <!-- 两处 settings-structure-divider 都使用上行标记 -->
  ```

- [ ] **Step 2: 将几何属性收敛到共享 CSS 规则**

  删除现有 `task-tree-divider` 与 `settings-structure-divider` 的重复几何规则，改为下面唯一规则。它必须放在 `frontend/styles-ui-system.css` 的 UI 主题层中：

  ```css
  body.ui-a-theme .context-tree-divider {
    flex: 0 0 1px;
    width: auto;
    height: 1px;
    margin: 12px 8px;
    background: var(--ui-border);
  }
  ```

- [ ] **Step 3: 覆盖项目树的旧整行边框，并保留内容高度行为**

  在同一主题样式表中新增以下覆盖。该规则位于 `styles-v2.css` 之后，因此仅在当前主题下取代旧 `border-top`，不需要改动基础样式表：

  ```css
  body.ui-a-theme .side-panel .side-projects {
    border-top: 0;
    padding-top: 0;
  }
  ```

  不修改 `.side-projects` 的 `flex`、`min-height`、`overflow`，也不改动项目列表、菜单项或路由脚本。

- [ ] **Step 4: 运行单文件测试，确认新合约通过**

  Run: `node --test frontend/tests/ui-design-system.test.mjs`

  Expected: PASS，包含共享分割线和项目树边框覆盖的新增断言。

- [ ] **Step 5: 提交实现**

  ```powershell
  git add -- frontend/index.html frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs
  git commit -m "fix: unify context tree dividers"
  ```

### Task 3: 回归与视觉验证

**Files:**
- Verify: `frontend/index.html`
- Verify: `frontend/styles-ui-system.css`
- Verify: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: 运行完整前端测试**

  Run: `node --test frontend/tests/*.test.mjs`

  Expected: PASS，零失败、零跳过；已有任务中心、系统管理、项目树和导航测试均保持通过。

- [ ] **Step 2: 在浏览器中复查三个代表页**

  使用后端提供的 `http://localhost:8080`，分别打开任务中心、缺陷管理和系统管理。确认：

  - 三处中间树的分组线均为 1px，左右各内缩 20px。
  - 缺陷管理的“工作 / 项目”边界不再贯穿整个侧栏。
  - 菜单选中态、项目列表滚动和任务中心筛选点击均未变化。

  若无可用浏览器窗口，记录无法进行实时视觉复查的原因；不以截图或代码推断替代已通过的自动化测试。

- [ ] **Step 3: 检查工作区与提交内容**

  Run: `git status --short` and `git show --stat --oneline HEAD`

  Expected: 本功能仅涉及计划中列出的 HTML、CSS 与测试文件；不暂存或修改用户已有的无关未跟踪文件。
