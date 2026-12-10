# 登录页动效增强与 Logo 融合实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 提高浅色登录页的节点、连线和流光可见度，并让完整 Q-FORGE Logo 直接融入登录卡片。

**Architecture:** Canvas 继续使用现有生命周期与粒子模型，只提高绘制透明度和颜色对比度。CSS 提升 Canvas、网格与极光图层的可见度；Logo 容器取消自身装饰，并让图片以 `multiply` 混合模式淡化源图白底。

**Tech Stack:** 原生 JavaScript Canvas、CSS、Node.js `node:test`。

---

## 文件范围

- 修改：`frontend/app.js` — 节点、连线、节点光晕的 Canvas 颜色与透明度。
- 修改：`frontend/styles-v2.css` — 登录背景图层强度、无边框 Logo 容器与 Logo 混合模式。
- 修改：`frontend/tests/login-tech-background.test.mjs` — 锁定动效可见度与 Logo 融合规则。

### Task 1: 添加动效与 Logo 融合回归测试

**Files:**
- Modify: `frontend/tests/login-tech-background.test.mjs`
- Test: `frontend/tests/login-tech-background.test.mjs`

- [ ] **Step 1: 编写失败测试**

  新增测试：

  ```js
  test("login motion remains visible on the light theme and the logo has no frame", () => {
    assert.match(css, /\.login-tech-canvas\s*\{[\s\S]*?opacity:\s*\.76;/);
    assert.match(css, /\.login-grid\s*\{[\s\S]*?opacity:\s*\.32;/);
    assert.match(css, /\.login-brand\s*\{[\s\S]*?border:\s*0;/);
    assert.match(css, /\.login-brand\s*\{[\s\S]*?background:\s*transparent;/);
    assert.match(css, /\.login-brand\s*\{[\s\S]*?box-shadow:\s*none;/);
    assert.match(css, /\.login-brand-image\s*\{[\s\S]*?mix-blend-mode:\s*multiply;/);
    assert.match(js, /const opacity = \(1 - distance \/ connectionDistance\) \* 0\.38;/);
    assert.match(js, /rgba\(36, 164, 232, \$\{shimmer\}\)/);
  });
  ```

- [ ] **Step 2: 运行测试，确认失败**

  Run: `node --test frontend/tests/login-tech-background.test.mjs`

  Expected: 新测试失败，并指出当前 Canvas 或 Logo 规则仍为旧值。

### Task 2: 实现清晰动效与无边框 Logo

**Files:**
- Modify: `frontend/app.js`
- Modify: `frontend/styles-v2.css`
- Test: `frontend/tests/login-tech-background.test.mjs`

- [ ] **Step 1: 调整 Canvas 节点、连线和光晕**

  在 `createLoginTechBackground` 中替换为：

  ```js
  const opacity = (1 - distance / connectionDistance) * 0.38;
  context.strokeStyle = `rgba(49, 157, 224, ${opacity})`;
  const shimmer = 0.72 + Math.sin(time * 0.0012 + particle.phase) * 0.2;
  context.fillStyle = `rgba(36, 164, 232, ${shimmer})`;
  context.fillStyle = "rgba(35, 145, 224, 0.16)";
  ```

- [ ] **Step 2: 提升浅色背景图层可见度**

  在 `frontend/styles-v2.css` 中设置：

  ```css
  .login-tech-canvas { opacity: .76; }
  .login-grid { opacity: .32; }
  .login-aurora { opacity: .2; }
  ```

  保持粒子数量、动画时长、`prefers-reduced-motion` 规则不变。

- [ ] **Step 3: 移除 Logo 容器装饰并融合源图白底**

  在 `.login-brand` 中设置：

  ```css
  padding: 0;
  overflow: visible;
  border: 0;
  border-radius: 0;
  background: transparent;
  box-shadow: none;
  ```

  在 `.login-brand-image` 中新增：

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

- [ ] **Step 1: 检查脚本语法**

  Run: `node --check frontend/app.js`

  Expected: 退出码为 0，且无输出。

- [ ] **Step 2: 运行全部登录页测试**

  Run: `node --test frontend/tests/login-tech-background.test.mjs`

  Expected: 4 个测试全部通过，无失败项。

- [ ] **Step 3: 检查变更范围**

  Run: `rg -n "login-tech-canvas|login-grid|login-brand|mix-blend-mode|connectionDistance|fillStyle" frontend/styles-v2.css frontend/app.js frontend/tests/login-tech-background.test.mjs`

  Expected: 输出仅包含登录页动效、Logo 融合及测试断言。

本桌面文件夹不进行 Git 提交、分支、推送或合并操作。
