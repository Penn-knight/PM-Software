# 缺陷富文本回车与列表续项实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让缺陷富文本编辑器的普通 Enter 稳定创建下一段，并让有序/无序列表的非空项按 Enter 创建下一列表项，同时保留空项退出列表、软换行和输入法行为。

**Architecture:** 保留现有语义化 `p/ol/ul/li`、净化和保存流程。在每个 `.bug-rich-text-editable` 实例上增加局部 Enter 处理，通过现有 `execCommand` 通道执行 `insertParagraph`，成功时阻止重复原生事件，失败时让浏览器默认行为降级接管。

**Tech Stack:** 原生 JavaScript、`contenteditable`、`document.execCommand`、Node.js `node:test`

---

## 文件结构

- `frontend/bug-rich-text.js`：为单个缺陷富文本编辑器增加 Enter 处理，并让命令执行通道返回明确成功状态。
- `frontend/tests/bug-rich-text.test.mjs`：用真实编辑器事件监听器验证段落、列表、软换行、组合输入、无选区和失败降级。
- `frontend/index.html`：刷新页面入口的统一静态资源缓存版本。
- `frontend/app.js`：刷新三个本地模块 import 的统一缓存版本。
- `frontend/tests/ui-design-system.test.mjs`：同步现有缓存版本契约，不改变其他 UI 断言。

工作区在本任务开始前已有大量未提交修改，且 `frontend/app.js`、`frontend/bug-rich-text.js` 等为既有未跟踪文件。实施只使用精确补丁，不执行 reset、clean、整文件重写、业务代码暂存或提交；每个任务结束都检查目标差异，避免覆盖用户已有成果。

### Task 1：用失败测试固定普通 Enter 与列表续项命令

**Files:**
- Modify: `frontend/tests/bug-rich-text.test.mjs`，放在 selection/keyboard 相关编辑器测试附近
- Test: `frontend/tests/bug-rich-text.test.mjs`

- [ ] **Step 1：增加段落与两类列表的失败测试**

```js
test("Enter inserts one semantic paragraph command in paragraphs and lists", () => {
  const contexts = [
    { tag: "p", html: "<p>正文</p>", label: "paragraph" },
    { tag: "ol", html: "<ol><li>第一项</li></ol>", label: "ordered list" },
    { tag: "ul", html: "<ul><li>第一项</li></ul>", label: "unordered list" },
  ];

  for (const context of contexts) {
    const harness = createEditorHarness(context.label);
    const editor = createBugRichTextEditor(harness);
    const container = harness.documentRef.createElement(context.tag);
    const item = context.tag === "p" ? container : harness.documentRef.createElement("li");
    const text = harness.documentRef.createTextNode(context.tag === "p" ? "正文" : "第一项");
    item.appendChild(text);
    if (context.tag !== "p") container.appendChild(item);
    harness.editable.appendChild(container);
    harness.editable.innerHTML = context.html;
    harness.documentRef.selection.range = new FakeRange(text, `${context.label}-enter`);
    harness.documentRef.dispatchEvent(fakeEvent("selectionchange"));

    const enter = fakeEvent("keydown", { key: "Enter" });
    harness.editable.dispatchEvent(enter);

    assert.equal(enter.defaultPrevented, true, `${context.label} must prevent duplicate native Enter`);
    assert.deepEqual(harness.documentRef.commands, [["insertParagraph", undefined]]);
    assert.equal(
      harness.input.value,
      `<div data-pm-rich-text="1">${context.html}</div>`,
      `${context.label} must synchronize the managed value after Enter`,
    );
    editor.destroy();
    assert.equal(harness.listenerCount(), 0);
  }
});
```

- [ ] **Step 2：增加降级与输入边界的失败测试**

```js
test("Enter keeps soft breaks, composition, foreign selection, and failed commands native", () => {
  const harness = createEditorHarness();
  const editor = createBugRichTextEditor(harness);
  const paragraph = harness.documentRef.createElement("p");
  const text = harness.documentRef.createTextNode("正文");
  paragraph.appendChild(text);
  harness.editable.appendChild(paragraph);
  harness.editable.innerHTML = "<p>正文</p>";
  const ownedRange = new FakeRange(text, "enter-guards");
  harness.documentRef.selection.range = ownedRange;

  const shiftEnter = fakeEvent("keydown", { key: "Enter", shiftKey: true });
  harness.editable.dispatchEvent(shiftEnter);
  assert.equal(shiftEnter.defaultPrevented, false);

  const eventComposition = fakeEvent("keydown", { key: "Enter", isComposing: true });
  harness.editable.dispatchEvent(eventComposition);
  assert.equal(eventComposition.defaultPrevented, false);

  harness.editable.dispatchEvent(fakeEvent("compositionstart"));
  const trackedComposition = fakeEvent("keydown", { key: "Enter" });
  harness.editable.dispatchEvent(trackedComposition);
  assert.equal(trackedComposition.defaultPrevented, false);
  harness.editable.dispatchEvent(fakeEvent("compositionend"));

  harness.documentRef.selection.range = null;
  const missingSelection = fakeEvent("keydown", { key: "Enter" });
  harness.editable.dispatchEvent(missingSelection);
  assert.equal(missingSelection.defaultPrevented, false);

  harness.documentRef.selection.range = ownedRange;
  harness.documentRef.execCommand = () => false;
  const unsupported = fakeEvent("keydown", { key: "Enter" });
  harness.editable.dispatchEvent(unsupported);
  assert.equal(unsupported.defaultPrevented, false);

  harness.documentRef.execCommand = () => { throw new Error("unsupported"); };
  const failed = fakeEvent("keydown", { key: "Enter" });
  harness.editable.dispatchEvent(failed);
  assert.equal(failed.defaultPrevented, false);

  assert.deepEqual(harness.documentRef.commands, []);
  editor.destroy();
  assert.equal(harness.listenerCount(), 0);
});
```

- [ ] **Step 3：运行测试并确认红灯原因**

Run:

```powershell
node --test --test-name-pattern="Enter inserts one semantic paragraph command|Enter keeps soft breaks" frontend/tests/bug-rich-text.test.mjs
```

Expected: 第一条新增测试失败，原因是 Enter 未被阻止且没有 `insertParagraph` 命令；第二条保护性测试在当前实现下通过，用来确保后续实现不会错误接管软换行、组合输入、无选区或失败命令。两条测试均不得因语法或 harness 异常失败。

- [ ] **Step 4：检查测试语法与增量**

Run:

```powershell
node --check frontend/tests/bug-rich-text.test.mjs
git diff --check -- frontend/tests/bug-rich-text.test.mjs
git diff -- frontend/tests/bug-rich-text.test.mjs
```

Expected: 语法检查与 whitespace 检查通过；本 Task 只新增上述 Enter 行为测试。

### Task 2：实现局部 Enter 处理与失败降级

**Files:**
- Modify: `frontend/bug-rich-text.js:1001-1015`，让现有命令通道返回布尔状态
- Modify: `frontend/bug-rich-text.js:1807-1816`，在 editable 的 input/composition 监听器附近增加 keydown 监听器
- Test: `frontend/tests/bug-rich-text.test.mjs`

- [ ] **Step 1：让命令执行通道报告成功或失败**

将 `execCommand` 调整为以下行为；非内联命令捕获不支持/抛错并返回 `false`，内联命令在有有效选区且完成操作时返回 `true`：

```js
  const execCommand = (command, value) => {
    const elementName = inlineCommandElements.get(command);
    if (!elementName) {
      try {
        return doc.execCommand?.(command, false, value) === true;
      } catch {
        return false;
      }
    }
    const range = selectedRange();
    if (!range) return false;
    const existing = closestInlineElement(range, elementName);
    if (existing) {
      removeInlineFromRange(existing, range);
      return true;
    }
    surroundRange(range, doc.createElement(elementName));
    return true;
  };
```

- [ ] **Step 2：增加编辑器局部 Enter 监听器**

放在 `listen(editable, "input", syncHidden);` 之后、composition 监听器附近：

```js
  listen(editable, "keydown", (event) => {
    if (event.key !== "Enter" || event.shiftKey || event.isComposing || composing) return;
    if (!selectedRange()) return;
    const inserted = execCommand("insertParagraph");
    if (!inserted) return;
    event.preventDefault();
    saveSelection();
    syncHidden();
    updateToolbarState();
  });
```

不得增加列表编号字符串、伪元素、手工拆分 `ol/ul/li` 或弹窗级 Enter 拦截。

- [ ] **Step 3：运行新增测试并确认转绿**

Run:

```powershell
node --test --test-name-pattern="Enter inserts one semantic paragraph command|Enter keeps soft breaks" frontend/tests/bug-rich-text.test.mjs
```

Expected: 两条新增测试全部 `PASS`；普通段落、有序列表、无序列表各只执行一次 `insertParagraph`。

- [ ] **Step 4：运行富文本相邻回归**

Run:

```powershell
node --test --test-name-pattern="dispatches retained toolbar actions|implicitly closes consecutive list items|input updates only the hidden value|selection changes from keyboard" frontend/tests/bug-rich-text.test.mjs
```

Expected: 命令分发、列表规范化、输入同步和工具栏状态测试全部 `PASS`。

- [ ] **Step 5：运行富文本完整测试**

Run:

```powershell
node --test frontend/tests/bug-rich-text.test.mjs
```

Expected: `frontend/tests/bug-rich-text.test.mjs` 全部通过，失败数为 `0`。

- [ ] **Step 6：检查生产代码语法与差异**

Run:

```powershell
node --check frontend/bug-rich-text.js
git diff --check -- frontend/bug-rich-text.js frontend/tests/bug-rich-text.test.mjs
git diff -- frontend/bug-rich-text.js frontend/tests/bug-rich-text.test.mjs
```

Expected: 语法检查和 whitespace 检查通过；生产增量仅为命令返回状态与 editable 局部 Enter 监听器。

### Task 3：刷新缓存版本并完成回归验证

**Files:**
- Modify: `frontend/index.html:8-12,3054`
- Modify: `frontend/app.js:1-3`
- Modify: `frontend/tests/ui-design-system.test.mjs` 中统一缓存版本契约
- Verify: `frontend/bug-rich-text.js`
- Verify: `frontend/tests/bug-rich-text.test.mjs`

- [ ] **Step 1：精确更新统一静态资源缓存令牌**

在 `frontend/index.html`、`frontend/app.js` 和 `frontend/tests/ui-design-system.test.mjs` 中，将：

```text
20260821-bug-rich-text-list-markers-v1
```

精确替换为：

```text
20260822-bug-rich-text-enter-continuation-v1
```

预期分布保持为 `index.html` 6 处、`app.js` 3 处、UI 测试 22 处，共 31 处；不得改变资源 URL、加载顺序或 Task Center 数据缓存 schema。

- [ ] **Step 2：验证缓存令牌计数**

Run:

```powershell
rg -n "20260821-bug-rich-text-list-markers-v1" frontend/index.html frontend/app.js frontend/tests/ui-design-system.test.mjs
rg -n "20260822-bug-rich-text-enter-continuation-v1" frontend/index.html frontend/app.js frontend/tests/ui-design-system.test.mjs
```

Expected: 旧令牌匹配数为 `0`；新令牌分布为 `6 + 3 + 22 = 31`。

- [ ] **Step 3：运行 JavaScript 语法检查**

Run:

```powershell
node --check frontend/bug-rich-text.js
node --check frontend/app.js
node --check frontend/tests/bug-rich-text.test.mjs
node --check frontend/tests/ui-design-system.test.mjs
```

Expected: 四条命令退出码均为 `0`。

- [ ] **Step 4：运行 Enter 与列表定向测试**

Run:

```powershell
node --test --test-name-pattern="Enter inserts one semantic paragraph command|Enter keeps soft breaks|dispatches retained toolbar actions|implicitly closes consecutive list items" frontend/tests/bug-rich-text.test.mjs
```

Expected: 所有匹配测试通过，失败数为 `0`。

- [ ] **Step 5：运行 UI 设计系统完整测试**

Run:

```powershell
node --test frontend/tests/ui-design-system.test.mjs
```

Expected: 本功能和缓存相关测试通过。当前工作区已知仅有 `global date panel stylesheet preserves the compact screenshot contract` 一条与本功能隔离的既有失败；不得把它误报为本次 Enter 改动引入。

- [ ] **Step 6：运行前端完整测试**

Run:

```powershell
node --test frontend/tests/*.test.mjs
```

Expected: 新增 Enter 测试与所有富文本测试通过；完整套件若仍有失败，只允许是上述已隔离的日期面板媒体查询契约失败。任何其他失败必须先修复或明确阻塞。

- [ ] **Step 7：最终检查范围和工作区状态**

Run:

```powershell
git diff --check -- frontend/index.html frontend/app.js frontend/bug-rich-text.js frontend/tests/bug-rich-text.test.mjs frontend/tests/ui-design-system.test.mjs
git status --short -- frontend/index.html frontend/app.js frontend/bug-rich-text.js frontend/tests/bug-rich-text.test.mjs frontend/tests/ui-design-system.test.mjs
```

Expected: 无新增 whitespace error；人工确认本次增量仅包含 Enter 行为、对应测试和统一缓存令牌更新。由于目标文件包含任务前修改，不暂存或提交业务代码。

- [ ] **Step 8：在本地页面可用时做真实浏览器验收**

启动项目后刷新页面，依次验证：

1. 普通文本输入“第一行”，按 Enter 后输入“第二行”，两行分别位于连续段落。
2. 点击有序列表，输入“第一项”，按 Enter 后出现编号 `2`。
3. 点击无序列表，输入“第一项”，按 Enter 后下一行继续显示圆点。
4. 在空列表项再次按 Enter，光标退出列表进入普通段落。
5. `Shift + Enter` 只产生软换行；中文输入法确认文字时不额外换行。

Expected: 五项均符合设计；若本地后端仍未运行，保留自动化证据并在交付说明中明确未完成浏览器手工验收。
