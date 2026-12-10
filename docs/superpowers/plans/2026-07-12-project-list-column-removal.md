# Project List Column Removal Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Remove the `ID` and `状态` columns from the main project list while preserving project editing and all backend project data.

**Architecture:** Keep the change entirely in the existing frontend table contract. Update the static table header and the `renderProjectRows` row template together, while retaining `project.id` only in the edit button data attribute.

**Tech Stack:** Static HTML, browser JavaScript, Node.js built-in test runner.

---

## File Structure

- `frontend/index.html`: owns the main project-list table header.
- `frontend/app.js`: owns project row rendering, empty-state colspan, and edit-button binding.
- `frontend/tests/ui-design-system.test.mjs`: guards the approved four-column structure.

### Task 1: Add the four-column regression contract

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs`
- Test: `frontend/tests/ui-design-system.test.mjs`

- [x] **Step 1: Write the failing test**

Add a test that extracts the `project-list` panel and `renderProjectRows` function, then verifies:

```js
assert.deepEqual(projectHeaders, ["编码", "名称", "负责人", "操作"]);
assert.doesNotMatch(renderProjectRowsSource, /<td>\$\{project\.id\}<\/td>/);
assert.doesNotMatch(renderProjectRowsSource, /status-pill/);
assert.match(renderProjectRowsSource, /emptyRow\(4,/);
assert.match(renderProjectRowsSource, /data-edit-project="\$\{project\.id\}"/);
```

- [x] **Step 2: Run the focused test to verify it fails**

Run:

```powershell
node --test frontend\tests\ui-design-system.test.mjs
```

Expected: FAIL because the current table still contains ID and status cells and uses `emptyRow(6, ...)`.

### Task 2: Implement the four-column project list

**Files:**
- Modify: `frontend/index.html`
- Modify: `frontend/app.js`
- Test: `frontend/tests/ui-design-system.test.mjs`

- [x] **Step 1: Remove the two table headers**

Change the main project-list header to:

```html
<tr>
  <th>编码</th>
  <th>名称</th>
  <th>负责人</th>
  <th>操作</th>
</tr>
```

- [x] **Step 2: Remove the two row cells and update the empty state**

Keep the row template equivalent to:

```js
<tr>
  <td>${escapeHTML(project.code)}</td>
  <td>${escapeHTML(project.name)}</td>
  <td>${project.owner_id}</td>
  <td>
    <div class="table-actions">
      <button class="link-button" type="button" data-edit-project="${project.id}">编辑</button>
    </div>
  </td>
</tr>
```

Change the empty state to `emptyRow(4, "暂无项目")`.

- [x] **Step 3: Run the focused test to verify it passes**

Run:

```powershell
node --test frontend\tests\ui-design-system.test.mjs
```

Expected: PASS with all tests in the file successful.

### Task 3: Full verification and preview acceptance

**Files:**
- Verify: `frontend/index.html`
- Verify: `frontend/app.js`
- Verify: `frontend/tests/*.test.mjs`

- [x] **Step 1: Run JavaScript syntax verification**

```powershell
node --check frontend\app.js
```

Expected: exit code 0 with no syntax errors.

- [x] **Step 2: Run the full frontend suite**

```powershell
node --test frontend\tests\*.test.mjs
```

Expected: all tests pass with zero failures.

- [x] **Step 3: Verify the running preview**

Reload `http://localhost:8080/`, open “项目管理 / 全部项目”, and confirm:

```text
表头：编码 | 名称 | 负责人 | 操作
数据行：IPMS | 内部项目管理系统 | 2 | 编辑
```

Click “编辑” and confirm the project edit modal still opens for the selected project.

Confirm the change is limited to this main project list so 其他页面 remain unchanged.

No Git staging or commit step is included because this desktop project is intentionally not being placed in a code repository yet.
