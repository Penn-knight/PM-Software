# 登录页透明 Logo 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 用透明背景的完整 Q-FORGE Logo 替换当前白底图片，使其完全融入登录卡片。

**Architecture:** 原始白底 Logo 保留不变；新增透明 PNG 资源。登录页只更换图片地址，移除为旧白底图片服务的混合模式；登录与 Canvas 逻辑不变。

**Tech Stack:** PNG 图像处理、HTML、CSS、Node.js `node:test`。

---

## 文件范围

- Create: `frontend/assets/qforge-project-management-logo-transparent.png` — 透明背景的完整 Logo。
- Modify: `frontend/index.html` — 引用新资源。
- Modify: `frontend/styles-v2.css` — 删除 `.login-brand-image` 的 `mix-blend-mode`。
- Modify: `frontend/tests/login-tech-background.test.mjs` — 锁定新资源路径与普通图像合成规则。

### Task 1: 添加透明 Logo 回归测试

**Files:**
- Modify: `frontend/tests/login-tech-background.test.mjs`
- Test: `frontend/tests/login-tech-background.test.mjs`

- [ ] **Step 1: 编写失败测试**

  在 Logo 断言后新增：

  ```js
  assert.match(
    html,
    /<img[^>]+class="login-brand-image"[^>]+src="\.\/assets\/qforge-project-management-logo-transparent\.png"/,
  );
  assert.doesNotMatch(
    css,
    /\.login-brand-image\s*\{[^}]*mix-blend-mode\s*:/,
  );
  ```

- [ ] **Step 2: 运行测试，确认失败**

  Run: `node --test frontend/tests/login-tech-background.test.mjs`

  Expected: 测试失败，并指出页面仍引用白底 Logo 或仍包含混合模式。

### Task 2: 生成并接入透明 Logo

**Files:**
- Create: `frontend/assets/qforge-project-management-logo-transparent.png`
- Modify: `frontend/index.html`
- Modify: `frontend/styles-v2.css`
- Test: `frontend/tests/login-tech-background.test.mjs`

- [ ] **Step 1: 使用图片处理生成透明底候选图**

  使用内置图片处理工具，以 `C:\Users\Administrator\Desktop\logo.png` 为来源。提示词必须要求完整保留蓝色图形、黑色英文与中文文字、比例和位置，仅将白底置为单一洋红色抠图底，不增加或改写任何文字。

- [ ] **Step 2: 生成最终透明 PNG 并校验透明度**

  将选定候选图复制至项目资源目录，然后运行：

  ```powershell
  python "C:\Users\Administrator\.codex\skills\.system\imagegen\scripts\remove_chroma_key.py" `
    --input "frontend\assets\qforge-project-management-logo-transparent-source.png" `
    --out "frontend\assets\qforge-project-management-logo-transparent.png" `
    --auto-key border --soft-matte --transparent-threshold 12 --opaque-threshold 220 --despill
  ```

  使用图像检查工具确认最终 PNG 的四角透明，Logo 蓝黑主体完整。

- [ ] **Step 3: 更新登录页引用并移除混合模式**

  在 `frontend/index.html` 中使用：

  ```html
  <img class="login-brand-image" src="./assets/qforge-project-management-logo-transparent.png" alt="Q-FORGE 项目管理系统" />
  ```

  从 `.login-brand-image` 中删除：

  ```css
  mix-blend-mode: multiply;
  ```

- [ ] **Step 4: 运行测试，确认通过**

  Run: `node --test frontend/tests/login-tech-background.test.mjs`

  Expected: 4 个测试全部通过。

### Task 3: 最终验证

**Files:**
- Test: `frontend/app.js`
- Test: `frontend/tests/login-tech-background.test.mjs`

- [ ] **Step 1: 检查前端脚本语法**

  Run: `node --check frontend/app.js`

  Expected: 退出码为 0，且无输出。

- [ ] **Step 2: 运行登录页完整静态测试**

  Run: `node --test frontend/tests/login-tech-background.test.mjs`

  Expected: 4 个测试全部通过，无失败项。

- [ ] **Step 3: 检查资源和引用**

  Run: `Get-Item frontend\assets\qforge-project-management-logo-transparent.png; rg -n "logo-transparent|mix-blend-mode" frontend\index.html frontend\styles-v2.css frontend\tests\login-tech-background.test.mjs`

  Expected: 透明资源存在，登录页引用透明资源，`.login-brand-image` 不包含混合模式。

本桌面文件夹不进行 Git 提交、分支、推送或合并操作。
