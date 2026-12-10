# 通知设置 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add notification settings as a same-level system-management panel with project, goal, and approval preference tabs.

**Architecture:** Keep the existing `settingsStructureSection` and `settingsView` navigation contract. Add one tree control and one `settingsView` panel; render the message rows from a small in-memory configuration in `app.js` and persist checkbox values per signed-in user with `localStorage`.

**Tech Stack:** Static HTML, CSS, vanilla JavaScript, Node built-in test runner.

---

### Task 1: Lock the system-settings navigation and panel contract

**Files:**
- Modify: `C:\Users\Administrator\Desktop\项目管理系统\frontend\tests\ui-design-system.test.mjs`
- Modify: `C:\Users\Administrator\Desktop\项目管理系统\frontend\index.html`

- [ ] **Step 1: Write the failing test**

```js
test("notification settings stays inside the system settings layout", () => {
  assert.match(settingsTreeHtml, /data-tab=["']notification-settings["']/);
  assert.match(settingsTreeHtml, /data-tab-target=["']settingsView["']/);
  assert.match(html, /data-tab-panel=["']notification-settings["']/);
  for (const tabName of ["project", "goal", "approval"]) {
    assert.match(html, new RegExp(`data-notification-settings-tab=["']${tabName}["']`));
  }
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test --test-name-pattern="notification settings stays" frontend/tests/ui-design-system.test.mjs`

Expected: failure because the new settings-tree item and panel do not exist.

- [ ] **Step 3: Write minimal implementation**

```html
<button class="menu-item settings-structure-item" data-tab="notification-settings" data-tab-target="settingsView" type="button">
  <span class="menu-icon cyan"></span>
  通知设置
</button>

<div class="tab-panel" data-tab-panel="notification-settings">
  <section class="notification-settings-panel">…</section>
</div>
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test --test-name-pattern="notification settings stays" frontend/tests/ui-design-system.test.mjs`

Expected: pass.

### Task 2: Render and persist the three preference lists

**Files:**
- Modify: `C:\Users\Administrator\Desktop\项目管理系统\frontend\tests\ui-design-system.test.mjs`
- Modify: `C:\Users\Administrator\Desktop\项目管理系统\frontend\app.js`

- [ ] **Step 1: Write the failing test**

```js
test("notification settings declares all three reference message groups", () => {
  for (const label of ["分配给我任务", "分配目标", "同意/拒绝"]) {
    assert.match(appJs, new RegExp(label));
  }
  assert.match(appJs, /localStorage\.setItem\(.*notification/);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test --test-name-pattern="notification settings declares" frontend/tests/ui-design-system.test.mjs`

Expected: failure because message groups and persistence are absent.

- [ ] **Step 3: Write minimal implementation**

```js
const notificationSettingGroups = {
  project: ["分配给我任务", "待我审批", "评论中提到了我"],
  goal: ["分配目标", "邀请参与目标", "评论目标"],
  approval: ["同意/拒绝", "待我审批", "评论中提到了我"],
};

function saveNotificationSettings() {
  localStorage.setItem(notificationSettingsStorageKey(), JSON.stringify(state.notificationSettings));
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test --test-name-pattern="notification settings declares" frontend/tests/ui-design-system.test.mjs`

Expected: pass.

### Task 3: Match the existing settings page rather than introduce a new layout

**Files:**
- Modify: `C:\Users\Administrator\Desktop\项目管理系统\frontend\styles-ui-system.css`
- Test: `C:\Users\Administrator\Desktop\项目管理系统\frontend\tests\ui-design-system.test.mjs`

- [ ] **Step 1: Write the failing test**

```js
test("notification settings uses the settings view table presentation", () => {
  assert.match(systemCss, /\.notification-settings-table/);
  assert.doesNotMatch(systemCss, /\.notification-settings-panel\s*\{[^}]*border-radius/i);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test --test-name-pattern="notification settings uses" frontend/tests/ui-design-system.test.mjs`

Expected: failure because the styles do not exist.

- [ ] **Step 3: Write minimal implementation**

```css
body.ui-a-theme .notification-settings-panel { max-width: 760px; }
body.ui-a-theme .notification-settings-table { width: 100%; border-collapse: collapse; }
body.ui-a-theme .notification-settings-table th,
body.ui-a-theme .notification-settings-table td { border-bottom: 1px solid var(--ui-line); }
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test --test-name-pattern="notification settings uses" frontend/tests/ui-design-system.test.mjs`

Expected: pass.

### Task 4: Verify the complete change

**Files:**
- Modify: `C:\Users\Administrator\Desktop\项目管理系统\frontend\index.html`
- Modify: `C:\Users\Administrator\Desktop\项目管理系统\frontend\app.js`
- Modify: `C:\Users\Administrator\Desktop\项目管理系统\frontend\styles-ui-system.css`
- Modify: `C:\Users\Administrator\Desktop\项目管理系统\frontend\tests\ui-design-system.test.mjs`

- [ ] **Step 1: Check JavaScript syntax**

Run: `node --check frontend/app.js`

Expected: exit code 0.

- [ ] **Step 2: Run the full front-end regression tests**

Run: `node --test --test-reporter=dot frontend/tests/ui-design-system.test.mjs frontend/tests/login-tech-background.test.mjs`

Expected: exit code 0 with no failures.

- [ ] **Step 3: Check whitespace errors**

Run: `git diff --check`

Expected: exit code 0 and no output.
