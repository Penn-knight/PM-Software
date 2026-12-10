# 任务字段配置双面板图标样式 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让任务中心字段配置呈现参考图中的两个独立浮层，并为右侧字段库补齐字段图标和紧凑样式。

**Architecture:** 继续使用 `taskFieldConfigMenu` 与 `taskFieldLibraryMenu` 的现有 DOM ID 和开闭逻辑。只扩展右侧字段库的内联 SVG 标记与任务组件限定 CSS；不增加字段数据操作、表格列变化或后端调用。

**Tech Stack:** 原生 HTML、CSS、内联 SVG、Node.js 内置 `node:test`。

---

### Task 1: 写右侧字段库图标的失败契约测试

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs:398-568`
- Inspect: `frontend/index.html:924-1023`, `frontend/styles-ui-system.css:2495-2664`

- [ ] **Step 1: 在已有任务字段配置测试中加入图标断言**

在已取得 `taskFieldLibraryMenu` 片段后加入下列契约。每个字段名称必须位于同一行的 16px SVG 图标之后：

```js
for (const label of ["单选", "多选", "人员", "数值", "日期", "文本", "优先级", "价格", "风险级", "成本"]) {
  assert.match(
    taskFieldLibraryMenu,
    new RegExp(`<div[^>]*task-field-library-row[^>]*>\\s*<svg[^>]*task-field-library-icon[^>]*>[\\s\\S]*?<\\/svg>\\s*<span>\\s*${label}\\s*<\\/span>`),
  );
}
assert.match(taskFieldLibraryMenu, /task-field-library-created[\s\S]*?task-field-library-icon[\s\S]*?选择已创建的字段/);
assert.match(uncommentedSystemCss, /\.task-field-library-row[\s\S]*?display:\s*flex/);
assert.match(uncommentedSystemCss, /\.task-field-library-icon[\s\S]*?width:\s*16px/);
assert.match(uncommentedSystemCss, /\.task-field-library-menu[\s\S]*?left:\s*calc\(100%\s*\+\s*8px\)/);
```

- [ ] **Step 2: 运行 RED 验证**

Run: `node --test frontend/tests/ui-design-system.test.mjs`

Expected: 只有新增字段库图标断言失败，因为当前右侧字段行是纯文字；既有字段配置交互测试仍通过。

### Task 2: 渲染字段图标并调整双面板视觉

**Files:**
- Modify: `frontend/index.html:1005-1022`
- Modify: `frontend/styles-ui-system.css:2495-2664`
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: 为十个字段行添加内联图标和文字容器**

保留两个面板的 ID、分组顺序和文字。将每个纯文字行改为图标加 `span`，例如：

```html
<div class="task-field-library-row">
  <svg class="task-field-library-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" aria-hidden="true"><circle cx="8" cy="8" r="6"/><path d="m5.5 8 1.7 1.7L10.8 6"/></svg>
  <span>单选</span>
</div>
<div class="task-field-library-row">
  <svg class="task-field-library-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" aria-hidden="true"><path d="M5 2 3.5 14M12.5 2 11 14M2 6h12M1.5 10h12"/></svg>
  <span>数值</span>
</div>
```

多选使用列表对勾路径；人员使用用户轮廓；日期使用日历；文本使用字母 A；优先级和风险级使用圆形图标；价格和成本复用井号。底部“选择已创建的字段”同样使用 `task-field-library-icon` 和 `span`。

- [ ] **Step 2: 以任务限定 CSS 对齐参考图**

在既有字段配置样式中加入：

```css
body.ui-a-theme .task-field-config-add {
  margin: 0 6px;
  width: calc(100% - 12px);
  min-height: 34px;
  padding: 0 10px;
  border: 0;
  border-radius: 4px;
  background: #f2f3f5;
}
body.ui-a-theme .task-field-library-row,
body.ui-a-theme .task-field-library-created { display: flex; align-items: center; gap: 8px; }
body.ui-a-theme .task-field-library-icon { flex: 0 0 16px; width: 16px; height: 16px; color: var(--ui-muted); stroke-width: 1.5; }
```

保留 `.task-field-config-menu` 的 316px 宽度、`.task-field-library-menu` 的独立定位 `left: calc(100% + 8px)`、边框阴影、滚动和现有窄屏堆叠。不得修改 `.defect-` 或任务清单更多菜单选择器。

- [ ] **Step 3: 验证 GREEN**

Run: `node --test frontend/tests/ui-design-system.test.mjs`

Expected: 字段配置的新图标契约与全部既有测试通过。

- [ ] **Step 4: 运行语法和空白检查**

Run: `node --check frontend/app.js`

Expected: exit code 0.

Run: `git diff --check`

Expected: 无空白错误。

- [ ] **Step 5: 提交最小功能文件集**

```bash
git add frontend/index.html frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs
git commit -m "style: align task field config panels"
```

仅在工作区没有混入用户的未关联修改时执行；否则保留改动并在交付时说明，不扩大暂存范围。
