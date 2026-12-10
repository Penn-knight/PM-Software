# 自定义字段编辑入口 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 仅为任务中心的自定义字段提供悬停显示的“编辑字段”铅笔入口，并允许持久化修改名称、类型和选项。

**Architecture:** 字段配置列表继续由 `createTaskFieldConfigItem` 生成；该函数只为 `custom:` 键添加编辑按钮。现有自定义字段弹窗增加明确的编辑状态，复用已有草稿、选项和本地存储机制，在保存时保留字段 ID 与附件状态并刷新字段定义、配置列表和任务表格。

**Tech Stack:** 原生 HTML、CSS、JavaScript、Node.js 内置测试运行器。

---

## 文件结构

- `frontend/index.html`：给自定义字段弹窗的页签容器添加可控制的 ID；编辑模式可隐藏页签并更新弹窗标题与主按钮文本。
- `frontend/app.js`：生成编辑按钮，维护编辑状态，打开预填弹窗，并在保存后更新已创建字段和任务中心渲染。
- `frontend/styles-ui-system.css`：实现不引起文字跳动的悬停/聚焦铅笔样式。
- `frontend/tests/ui-design-system.test.mjs`：覆盖只编辑自定义字段、编辑弹窗预填和保存后的持久化/渲染调用顺序。

### Task 1: 先补充失败的编辑入口与保存行为测试

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs:6723-6851`

- [ ] **Step 1: 写入静态 UI 失败测试**

在现有 `task center can attach saved custom fields through the created-field picker` 测试后新增：

```js
test("task center edits attached custom fields without exposing system-field editors", () => {
  const configItemFactory = extractFunctionBody(
    appJs,
    /function\s+createTaskFieldConfigItem\s*\(\s*key\s*\)\s*\{/,
  );
  const editHandler = extractFunctionBody(
    appJs,
    /on\(elements\.taskFieldConfigList,\s*["']click["'],\s*\(event\)\s*=>\s*\{/,
  );
  const saveHandler = extractFunctionBody(
    appJs,
    /on\(elements\.taskCustomFieldCreateButton,\s*["']click["'],\s*\(\)\s*=>\s*\{/,
  );

  assert.match(configItemFactory, /key\.startsWith\(["']custom:["']\)/);
  assert.match(configItemFactory, /data-task-custom-field-edit/);
  assert.match(configItemFactory, /title=["']编辑字段["']/);
  assert.match(editHandler, /data-task-custom-field-edit/);
  assert.match(editHandler, /openTaskCustomFieldEditModal\(/);
  assert.match(saveHandler, /taskCustomFieldEditingId/);
  assert.match(saveHandler, /registerAttachedTaskCustomFields\(\)/);
  assert.match(saveHandler, /saveTaskCustomFields\(\)/);
  assert.match(saveHandler, /renderTaskFieldConfiguration\(\)/);
  assert.match(saveHandler, /renderTasks\(state\.tasks\)/);
});
```

- [ ] **Step 2: 运行测试确认其失败**

Run: `node --test --test-name-pattern="task center edits attached custom fields" frontend/tests/ui-design-system.test.mjs`

Expected: FAIL，当前代码尚未包含 `data-task-custom-field-edit` 和编辑保存分支。

### Task 2: 渲染仅限自定义字段的编辑入口

**Files:**
- Modify: `frontend/app.js:1885-1913`
- Modify: `frontend/styles-ui-system.css:3410-3472`

- [ ] **Step 1: 在字段配置行中生成铅笔按钮**

在 `createTaskFieldConfigItem(key)` 中根据 `key.startsWith("custom:")` 生成按钮。按钮紧随字段标题，不能成为拖拽把手；系统字段返回空字符串：

```js
const isCustomField = key.startsWith("custom:");
const editButton = isCustomField
  ? `<button class="task-field-config-edit" type="button" data-task-custom-field-edit title="编辑字段" aria-label="编辑字段：${escapeHTML(definition.label)}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden="true"><path d="m14.7 4.3 5 5M4 20l4.1-1 10.6-10.6a2 2 0 0 0-2.8-2.8L5.3 16.2 4 20Z"/></svg></button>`
  : "";
const visibilityButton = `<button class="task-field-config-visibility" type="button" data-task-field-visibility aria-pressed="${isVisible}" aria-label="${isVisible ? "隐藏" : "显示"}${escapeHTML(definition.label)}">${taskFieldVisibilityIconMarkup(isVisible)}</button>`;
item.innerHTML = `${taskFieldDragMarkup}<span class="task-field-config-label">${escapeHTML(definition.label)}</span>${editButton}${visibilityButton}`;
```

- [ ] **Step 2: 增加稳定的悬停与键盘聚焦样式**

在现有字段配置样式旁加入：

```css
body.ui-a-theme .task-field-config-edit {
  visibility: hidden;
  display: inline-flex;
  flex: 0 0 24px;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  margin-left: 4px;
  padding: 0;
  border: 0;
  border-radius: 3px;
  background: transparent;
  color: var(--ui-muted);
  cursor: pointer;
}
body.ui-a-theme .task-field-config-item:hover .task-field-config-edit,
body.ui-a-theme .task-field-config-item:focus-within .task-field-config-edit {
  visibility: visible;
}
body.ui-a-theme .task-field-config-edit:hover {
  color: var(--ui-text);
  background: var(--ui-button-secondary-hover-background);
}
```

- [ ] **Step 3: 复查系统字段边界**

确认静态系统字段及由 `createTaskFieldConfigItem` 重新渲染的系统字段没有 `data-task-custom-field-edit`；仅附加的 `custom:` 字段有铅笔。

### Task 3: 复用字段弹窗实现编辑和持久化

**Files:**
- Modify: `frontend/index.html:2455-2501`
- Modify: `frontend/app.js:356-374, 1460-1673, 2360-2395`

- [ ] **Step 1: 增加编辑模式状态和可控制的弹窗元素**

给页签容器加 `id="taskCustomFieldTabs"`，并在 `elements` 中取得 `taskCustomFieldModalTitle` 与 `taskCustomFieldTabs`。在草稿状态附近新增：

```js
let taskCustomFieldEditingId = "";

function isTaskCustomFieldEditing() {
  return Boolean(taskCustomFieldEditingId);
}
```

- [ ] **Step 2: 新增预填的编辑弹窗打开函数**

新增 `openTaskCustomFieldEditModal(fieldId, trigger)`：查找 `taskCreatedFields` 中的字段；找不到则直接返回。找到后保存返回焦点，设置 `taskCustomFieldEditingId`、将活动页固定为 `new`，清空选择和搜索，并把 `title`、`type`、`options` 复制到草稿，随后关闭字段配置并调用 `renderTaskCustomFieldModal()`。

```js
const field = taskCreatedFields.find((item) => item.id === fieldId);
if (!field) return;
taskCustomFieldEditingId = field.id;
taskCustomFieldActiveTab = "new";
taskCustomFieldDraft.title = field.title;
taskCustomFieldDraft.type = field.type;
taskCustomFieldDraft.options = [...field.options];
```

- [ ] **Step 3: 让渲染函数区分创建、选择和编辑**

在 `renderTaskCustomFieldModal()` 中计算 `const isEditing = isTaskCustomFieldEditing();`。编辑时隐藏 `taskCustomFieldTabs`，只显示新建字段面板，标题改为“编辑自定义字段”，主按钮文字改为“保存字段”，并只按非空标题控制按钮禁用状态；附加按钮隐藏。其他两种模式保持现有页签与按钮逻辑。

- [ ] **Step 4: 在列表委托点击中打开编辑模式**

在显示/隐藏处理器之前处理编辑按钮，阻止冒泡，确保按钮既不进入拖拽也不切换可见性：

```js
const editButton = event.target.closest("button[data-task-custom-field-edit]");
const editItem = editButton?.closest(".task-field-config-item[data-task-field-key]");
const editKey = editItem?.dataset.taskFieldKey || "";
if (editButton && editKey.startsWith("custom:")) {
  event.preventDefault();
  event.stopPropagation();
  openTaskCustomFieldEditModal(editKey.slice("custom:".length), editButton);
  return;
}
```

- [ ] **Step 5: 在主按钮处理器中保存编辑结果**

在原创建分支前增加编辑分支。字段不存在时关闭弹窗；存在时映射更新 `title`、`type` 和选项副本，保留其他属性及 ID，再按下列顺序同步：

```js
taskCreatedFields = taskCreatedFields.map((field) => (
  field.id === taskCustomFieldEditingId
    ? { ...field, title, type: taskCustomFieldDraft.type, options: [...taskCustomFieldDraft.options] }
    : field
));
registerAttachedTaskCustomFields();
saveTaskCustomFields();
renderTaskFieldConfiguration();
renderTasks(state.tasks);
closeTaskCustomFieldModal();
```

`openTaskCustomFieldModal` 与 `closeTaskCustomFieldModal` 都需重置 `taskCustomFieldEditingId`，使下一次新建或选择字段不继承编辑状态。

### Task 4: 验证绿色测试与回归

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs:6723-6851`

- [ ] **Step 1: 运行新增用例**

Run: `node --test --test-name-pattern="task center edits attached custom fields" frontend/tests/ui-design-system.test.mjs`

Expected: PASS，新增测试通过。

- [ ] **Step 2: 运行全量前端测试**

Run: `node --test frontend/tests/*.test.mjs`

Expected: 所有测试通过。

- [ ] **Step 3: 做语法和差异检查**

Run: `node --check frontend/app.js`

Expected: 退出码 0。

Run: `git diff --check`

Expected: 退出码 0。

- [ ] **Step 4: 手工验证交互**

在任务中心添加并附加一个自定义字段，打开“字段配置”，验证：自定义字段行悬停显示铅笔、系统字段不显示；铅笔打开预填编辑弹窗；保存后表头名称变化；刷新页面后名称、类型、选项、排序和显示/隐藏状态仍保留。

> 此工作区禁止执行提交、合并或推送；完成后仅报告验证结果。
