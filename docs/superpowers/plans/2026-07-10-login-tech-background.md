# 登录页科技动效实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 删除登录卡片中的标题说明和演示账号提示，并加入高性能、可降级的 Canvas 科技动效背景。

**Architecture:** HTML 只提供装饰层和登录表单结构，CSS 负责透视网格、光晕、玻璃卡片与响应式，JavaScript 负责独立的粒子动画控制器。认证逻辑保持原样，动画根据登录视图、页面可见性和减少动态效果设置启停。

**Tech Stack:** HTML5、CSS3、原生 JavaScript、Canvas 2D、Node.js 内置测试与语法检查

---

### Task 1: 登录页结构与回归测试

**Files:**
- Create: `frontend/tests/login-tech-background.test.mjs`
- Modify: `frontend/index.html:187-212`

- [ ] **Step 1: 写结构失败测试**

测试使用 `node:test` 和 `node:fs` 读取前端文件，断言：

```js
assert.doesNotMatch(html, /登录项目管理系统/);
assert.doesNotMatch(html, /使用本地演示账号/);
assert.doesNotMatch(html, /admin \/ admin123|alice \/ alice123|bob \/ bob123/);
assert.match(html, /<canvas[^>]+id="loginTechCanvas"[^>]+aria-hidden="true"/);
assert.match(html, /class="login-grid"[^>]+aria-hidden="true"/);
assert.match(html, /id="loginForm"/);
```

- [ ] **Step 2: 运行测试确认 RED**

Run: `node --test frontend/tests/login-tech-background.test.mjs`

Expected: FAIL，指出旧文案仍存在且 Canvas/网格层不存在。

- [ ] **Step 3: 最小修改 HTML**

登录结构调整为：

```html
<div class="login-shell">
  <canvas id="loginTechCanvas" class="login-tech-canvas" aria-hidden="true"></canvas>
  <div class="login-grid" aria-hidden="true"></div>
  <div class="login-aurora login-aurora-one" aria-hidden="true"></div>
  <div class="login-aurora login-aurora-two" aria-hidden="true"></div>
  <section class="login-panel">
    <span class="login-mark" aria-label="项目管理系统">PM</span>
    <form id="loginForm" class="form-grid">
      <!-- 保留现有用户名、密码和提交按钮 -->
    </form>
  </section>
</div>
```

完整删除标题说明容器和 `.demo-accounts`。

- [ ] **Step 4: 运行结构测试**

Run: `node --test frontend/tests/login-tech-background.test.mjs`

Expected: 结构断言 PASS；尚未加入的 CSS/JS 断言可继续 RED。

### Task 2: 科技背景和粒子控制器

**Files:**
- Modify: `frontend/styles-v2.css:1669-1745`
- Modify: `frontend/app.js`
- Modify: `frontend/tests/login-tech-background.test.mjs`

- [ ] **Step 1: 增加 CSS/JS 行为失败断言**

测试应锁定：

```js
assert.match(css, /\.login-tech-canvas/);
assert.match(css, /\.login-grid/);
assert.match(css, /backdrop-filter:\s*blur/);
assert.match(css, /prefers-reduced-motion:\s*reduce/);
assert.match(js, /function createLoginTechBackground/);
assert.match(js, /requestAnimationFrame/);
assert.match(js, /document\.visibilityState/);
assert.match(js, /prefers-reduced-motion/);
```

- [ ] **Step 2: 运行测试确认新增断言 RED**

Run: `node --test frontend/tests/login-tech-background.test.mjs`

Expected: FAIL，缺少科技背景样式和动画控制器。

- [ ] **Step 3: 实现 CSS 视觉层**

实现以下职责：

- `.login-shell`：深蓝黑渐变、隔离堆叠上下文、全屏居中。
- `.login-tech-canvas`：绝对铺满、`pointer-events:none`。
- `.login-grid`：透视网格与向远处消失的遮罩动画。
- `.login-aurora-*`：低透明蓝青光晕缓慢漂移。
- `.login-panel`：深色玻璃背景、蓝青描边、模糊、外发光，宽度约 390px。
- `.login-mark`：居中渐变标识和呼吸光环。
- 表单标签、输入框、按钮：高对比度深色主题和清晰焦点态。
- `@media (max-width: 560px)`：减少外边距和面板内边距。
- `@media (prefers-reduced-motion: reduce)`：停止网格、光晕和标识动画。

- [ ] **Step 4: 实现 Canvas 动画控制器**

新增独立工厂：

```js
function createLoginTechBackground(canvas) {
  // 返回 { sync(active), destroy() }
}
```

控制器必须：

- Canvas 2D 粒子缓慢漂浮，近距离绘制蓝青连线。
- 粒子数按面积计算并限制桌面 45–70、窄屏 24–36。
- DPR 上限 1.5，resize 时重建尺寸与节点。
- 指针位置只产生轻微视差，Canvas 不接受点击。
- `document.visibilityState !== "visible"`、非登录视图或 reduced motion 时停止 RAF。
- 登录页重新显示后恢复；不得重复创建多个 RAF 循环。
- `setView()` 切换 body `is-login` 后调用控制器 `sync(view === "login")`。

- [ ] **Step 5: 语法与单元测试 GREEN**

Run: `node --check frontend/app.js`

Run: `node --test frontend/tests/login-tech-background.test.mjs`

Expected: 全部 PASS。

### Task 3: 浏览器视觉与交互验证

**Files:**
- Verify: `frontend/index.html`
- Verify: `frontend/styles-v2.css`
- Verify: `frontend/app.js`

- [ ] **Step 1: 启动本地页面并打开登录视图**

使用现有后端静态文件服务访问 `http://localhost:8080`；清除当前页面 token 或执行退出登录，确认进入登录页。

- [ ] **Step 2: 桌面视觉检查**

确认：两块框选内容消失；Canvas 节点和连线运行；网格与流光层次清晰；玻璃卡片和输入文字对比度足够；背景不拦截表单。

- [ ] **Step 3: 窄屏与减少动态效果检查**

将视口缩至约 390px 宽，确认面板不溢出、输入框和按钮完整。模拟 `prefers-reduced-motion: reduce`，确认粒子停止且静态背景仍完整。

- [ ] **Step 4: 登录与退出回归**

使用现有账号登录，确认进入系统且动画暂停；执行退出登录，确认重新显示登录页且动画恢复，没有第二个重复动画循环。

- [ ] **Step 5: 最终检查**

确认控制台无错误，运行：

```powershell
node --check frontend/app.js
node --test frontend/tests/login-tech-background.test.mjs
```

Expected: 全部 PASS。

> 按用户要求，本计划不包含 Git 提交、分支或工作树步骤。
