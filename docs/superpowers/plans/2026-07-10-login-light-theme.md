# 登录页云雾浅蓝主题实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 将登录页改为明亮、低饱和的云雾浅蓝主题，同时保留 Logo、动态背景和认证逻辑。

**Architecture:** 只修改登录页的样式层，并在现有静态前端测试中增加关键浅色视觉约束。HTML、动态背景 JavaScript 和后端接口保持不变。

**Tech Stack:** HTML、CSS、原生 JavaScript、Node.js `node:test`。

---

## 文件范围

- 修改：`frontend/styles-v2.css` — 登录页背景、卡片、表单控件和按钮的浅色样式。
- 修改：`frontend/index.html` — 更新 `styles-v2.css` 的缓存版本号，确保浏览器获得新样式。
- 修改：`frontend/tests/login-tech-background.test.mjs` — 锁定云雾浅蓝主题的关键样式以及既有动态背景与 Logo 约束。

### Task 1: 添加浅色主题回归测试

**Files:**
- Modify: `frontend/tests/login-tech-background.test.mjs`
- Test: `frontend/tests/login-tech-background.test.mjs`

- [ ] **Step 1: 为浅色视觉规则编写失败测试**

  在第二个测试后新增：

  ```js
  test("login cloud-blue theme keeps a bright low-saturation visual hierarchy", () => {
    assert.match(css, /linear-gradient\(145deg, #edf8ff 0%, #dcefff 52%, #edf9f7 100%\)/);
    assert.match(css, /background:\s*rgba\(255, 255, 255, \.78\)/);
    assert.match(css, /background:\s*rgba\(255, 255, 255, \.9\)/);
    assert.match(css, /background:\s*linear-gradient\(100deg, #5b9de6 0%, #76bddf 52%, #76c9c5 100%\)/);
  });
  ```

- [ ] **Step 2: 运行测试，确认其因浅色样式尚未实现而失败**

  Run: `node --test frontend/tests/login-tech-background.test.mjs`

  Expected: 第三个测试失败，并报告找不到云雾浅蓝背景渐变。

### Task 2: 实现云雾浅蓝登录样式

**Files:**
- Modify: `frontend/styles-v2.css`
- Modify: `frontend/index.html`
- Test: `frontend/tests/login-tech-background.test.mjs`

- [ ] **Step 1: 替换登录页背景与覆盖层颜色**

  将 `.login-shell` 改为：

  ```css
  background:
    radial-gradient(circle at 50% 38%, rgba(124, 194, 239, .28), transparent 35%),
    linear-gradient(145deg, #edf8ff 0%, #dcefff 52%, #edf9f7 100%);
  ```

  将 `.login-shell::after` 改为使用 `rgba(118, 160, 194, .12)` 的轻微边缘渐变，并降低网格、极光和粒子相关样式的蓝色不透明度。

- [ ] **Step 2: 替换卡片、表单与按钮颜色**

  设置 `.login-panel` 使用白色半透明渐变和淡蓝灰边框；设置输入框为近白背景、深灰蓝文字与淡蓝聚焦描边；设置按钮为：

  ```css
  background: linear-gradient(100deg, #5b9de6 0%, #76bddf 52%, #76c9c5 100%);
  ```

  将输入框自动填充色同步改为近白底与深灰蓝文字，避免浏览器自动填充时回到深色。

- [ ] **Step 3: 更新样式缓存版本号**

  在 `frontend/index.html` 中将 `styles-v2.css` 的查询版本更新为 `20260710-login-light`。

- [ ] **Step 4: 运行浅色主题测试，确认通过**

  Run: `node --test frontend/tests/login-tech-background.test.mjs`

  Expected: 3 个测试全部通过。

### Task 3: 完整验证

**Files:**
- Test: `frontend/app.js`
- Test: `frontend/tests/login-tech-background.test.mjs`

- [ ] **Step 1: 检查前端脚本语法**

  Run: `node --check frontend/app.js`

  Expected: 命令以退出码 0 结束，且无输出。

- [ ] **Step 2: 运行登录页完整静态测试**

  Run: `node --test frontend/tests/login-tech-background.test.mjs`

  Expected: 3 个测试全部通过，无失败项。

- [ ] **Step 3: 检查变更范围**

  Run: `rg -n "login-shell|login-panel|login-brand|login-light|cloud-blue" frontend/styles-v2.css frontend/index.html frontend/tests/login-tech-background.test.mjs`

  Expected: 输出仅涉及登录页主题、Logo 保持和对应测试断言。

本桌面文件夹不进行 Git 提交或分支操作。
