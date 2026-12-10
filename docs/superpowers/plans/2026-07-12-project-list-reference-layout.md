# Project List Reference Layout Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rebuild the main project row to match the supplied cover/title/description reference and enforce stable 45/15/20/20 column proportions.

**Architecture:** Merge the current cover and name cells into one project information cell, then use a dedicated table class and `colgroup` to control proportions. Keep the existing project API, member stack, edit action, and administrator delete flow unchanged.

**Tech Stack:** Static HTML, CSS, browser JavaScript, Node.js built-in test runner, in-app browser verification.

---

## File Structure

- `frontend/index.html`: owns the project table headers and `colgroup`.
- `frontend/app.js`: renders the combined project information cell and formal cover placeholder.
- `frontend/styles-ui-system.css`: owns fixed column proportions, row height, cover dimensions, and title/description hierarchy.
- `frontend/tests/ui-design-system.test.mjs`: guards the four-column structure and reference layout contract.

### Task 1: Add the failing reference-layout contract

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Update the project-table assertions**

Change the project header expectation and add structure assertions:

```js
assert.deepEqual(projectHeaders, ["项目", "编号", "成员", "操作"]);
assert.match(projectPanelHtml, /<table\b[^>]*class=["'][^"']*project-list-table/);
assert.match(projectPanelHtml, /<col\b[^>]*class=["']project-col-info["']/);
assert.match(projectPanelHtml, /<col\b[^>]*class=["']project-col-number["']/);
assert.match(projectPanelHtml, /<col\b[^>]*class=["']project-col-members["']/);
assert.match(projectPanelHtml, /<col\b[^>]*class=["']project-col-actions["']/);
assert.match(mainProjectRowsSource, /renderProjectInfo\s*\(\s*project\s*\)/);
assert.match(mainProjectRowsSource, /emptyRow\(4,/);
assert.doesNotMatch(mainProjectRowsSource, /<td>\$\{renderProjectCover\(project\)\}<\/td>/);
```

Add CSS assertions:

```js
assert.equal(declarationValue(projectTableCss, "table-layout"), "fixed");
assert.equal(declarationValue(infoColumnCss, "width"), "45%");
assert.equal(declarationValue(numberColumnCss, "width"), "15%");
assert.equal(declarationValue(memberColumnCss, "width"), "20%");
assert.equal(declarationValue(actionColumnCss, "width"), "20%");
assert.equal(declarationValue(projectCoverCss, "width"), "52px");
assert.equal(declarationValue(projectCoverCss, "height"), "52px");
assert.equal(declarationValue(projectRowCellCss, "height"), "76px");
```

- [ ] **Step 2: Run the focused test and verify RED**

```powershell
node --test frontend\tests\ui-design-system.test.mjs
```

Expected: FAIL because the current table has five headers, no `colgroup`, separate cover/name cells, and 40px covers.

### Task 2: Implement the combined project information layout

**Files:**
- Modify: `frontend/index.html`
- Modify: `frontend/app.js`
- Modify: `frontend/styles-ui-system.css`
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Add the fixed table structure**

Use this project table opening and header:

```html
<table class="project-list-table">
  <colgroup>
    <col class="project-col-info" />
    <col class="project-col-number" />
    <col class="project-col-members" />
    <col class="project-col-actions" />
  </colgroup>
  <thead>
    <tr>
      <th>项目</th>
      <th>编号</th>
      <th>成员</th>
      <th>操作</th>
    </tr>
  </thead>
```

- [ ] **Step 2: Render one project information cell**

Change the main row to call `renderProjectInfo(project)` once, keep number, members, and actions, and change the empty state to four columns.

```js
function renderProjectInfo(project) {
  const description = String(project.description || "").trim() || "暂无项目描述";
  return `
    <div class="project-info-cell">
      ${renderProjectCover(project)}
      <div class="project-info-copy">
        <strong class="project-info-name">${escapeHTML(project.name)}</strong>
        <span class="project-info-description">${escapeHTML(description)}</span>
      </div>
    </div>
  `;
}
```

The row begins with:

```js
<tr>
  <td>${renderProjectInfo(project)}</td>
  <td class="project-number-cell">${escapeHTML(project.code)}</td>
  <td>${renderProjectMembers(project.members, project.member_count)}</td>
```

- [ ] **Step 3: Replace the letter placeholder with a cover graphic**

Keep uploaded images unchanged and replace the fallback return value with:

```js
return `
  <span class="project-cover-placeholder" aria-label="${escapeHTML(project.name)}默认封面">
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M5 5.5h6l1.7 2H19v11H5z" />
      <path d="M8 11h8M8 14h6" />
    </svg>
  </span>
`;
```

- [ ] **Step 4: Add the fixed proportions and reference hierarchy**

```css
body.ui-a-theme .project-list-table {
  width: 100%;
  min-width: 900px;
  table-layout: fixed;
}
body.ui-a-theme .project-list-table .project-col-info { width: 45%; }
body.ui-a-theme .project-list-table .project-col-number { width: 15%; }
body.ui-a-theme .project-list-table .project-col-members { width: 20%; }
body.ui-a-theme .project-list-table .project-col-actions { width: 20%; }
body.ui-a-theme .project-list-table #projectRows td { height: 76px; }
body.ui-a-theme .project-info-cell {
  display: flex;
  align-items: center;
  gap: 14px;
  min-width: 0;
}
body.ui-a-theme .project-cover-image,
body.ui-a-theme .project-cover-placeholder {
  flex: 0 0 52px;
  width: 52px;
  height: 52px;
  border-radius: 8px;
}
body.ui-a-theme .project-info-copy { min-width: 0; }
body.ui-a-theme .project-info-name {
  display: block;
  overflow: hidden;
  color: var(--ui-text);
  font-size: 15px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}
body.ui-a-theme .project-info-description {
  display: block;
  overflow: hidden;
  margin-top: 5px;
  color: var(--ui-text-muted);
  font-size: 13px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
```

Give the placeholder a dark blue gradient and size its SVG to 24px. Remove the old `.project-cover-column` rule.

- [ ] **Step 5: Run the focused test and verify GREEN**

```powershell
node --check frontend\app.js
node --test frontend\tests\ui-design-system.test.mjs
```

Expected: syntax check succeeds and all focused tests PASS.

### Task 3: Full and browser verification

**Files:**
- Verify: `frontend/index.html`
- Verify: `frontend/app.js`
- Verify: `frontend/styles-ui-system.css`

- [ ] **Step 1: Run the complete frontend suite**

```powershell
node --test frontend\tests\*.test.mjs
```

Expected: all tests PASS with zero failures.

- [ ] **Step 2: Reload the local preview**

Reload `http://localhost:8080/`; no backend restart is required because the running service reads frontend files directly.

- [ ] **Step 3: Verify computed layout**

At the current desktop preview width, read the four header widths and confirm their ratios are approximately 45%, 15%, 20%, and 20%, allowing a one-percent rounding difference. Confirm row height is at least 76px and the cover is exactly 52px square.

- [ ] **Step 4: Verify visual and functional behavior**

Confirm the project cell shows cover, bold title, and gray description like the reference. Confirm members, edit, administrator delete, and “我参与的” remain usable.

No Git staging, commit, branch, or worktree step is included because this desktop project remains outside a code repository.
