# AI Generated Case Table Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the AI generation page task-history table with a project-scoped AI-generated test-case list using the required ten columns.

**Architecture:** The existing test-case list API will return an additional step map keyed by test-case ID while retaining its existing `test_cases` field. The frontend stores that map, renders only AI-sourced cases in the AI page table, and leaves the existing test-case page renderer untouched. Header and row checkboxes form a page-local selection model.

**Tech Stack:** Go HTTP API, vanilla JavaScript, HTML, Node.js static UI tests.

---

### Task 1: Define the new AI table contract

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs`
- Modify: `frontend/index.html`

- [ ] **Step 1: Write the failing static UI test**

Add a test that isolates `#aiView` and requires exactly these table headings, in order: an input with `data-ai-select-all`, `序号`, `项目`, `模块`, `测试点`, `等级`, `前置条件`, `操作步骤`, `预期结果`, `备注`.

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test frontend/tests/ui-design-system.test.mjs`

Expected: FAIL because the AI table currently has `ID`, `状态`, `来源`, `创建人`, `更新时间`, `摘要`, and `操作` headings.

- [ ] **Step 3: Replace only the AI view headings**

Replace the seven `<th>` elements in `#aiView` with the ten required headings and put `<input type="checkbox" data-ai-select-all aria-label="全选生成用例" />` in the first heading. Keep `#aiJobRows` and the refresh button so the existing page layout and refresh entry point remain intact.

- [ ] **Step 4: Run the test to verify it passes**

Run: `node --test frontend/tests/ui-design-system.test.mjs`

Expected: PASS for the new table contract.

### Task 2: Supply step data with project-scoped test cases

**Files:**
- Modify: `backend/internal/app/app.go:1317-1345`
- Test: `backend/internal/app/app_test.go`

- [ ] **Step 1: Write the failing API test**

Create a project test case with two steps, request `GET /api/v1/projects/{id}/test-cases`, and assert that the response retains `test_cases` and returns `steps_by_test_case` with the string test-case ID mapped to the two ordered steps.

- [ ] **Step 2: Run the focused Go test to verify it fails**

Run: `go test ./internal/app -run TestProjectTestCasesIncludesSteps -count=1`

Expected: FAIL because the response currently only contains `test_cases`.

- [ ] **Step 3: Add a backward-compatible step map**

In `projectTestCases`, build `map[string][]domain.TestCaseStep` from each listed case with `app.store.ListTestCaseSteps(testCase.ID)`, then add it as `steps_by_test_case` beside the unchanged `test_cases` response key.

- [ ] **Step 4: Run the focused Go test to verify it passes**

Run: `go test ./internal/app -run TestProjectTestCasesIncludesSteps -count=1`

Expected: PASS.

### Task 3: Render selectable AI-generated cases in the AI page

**Files:**
- Modify: `frontend/app.js:144-190, 2839-2855, 4635-4672`
- Modify: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Write failing UI contract assertions**

Add test assertions that `loadTestCases` preserves `result.steps_by_test_case`, the AI renderer filters `testCase.source === "ai"`, joins step actions and expected results, renders ten table cells including row checkboxes, and uses `emptyRow(10, "暂无 AI 生成用例")`.

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test frontend/tests/ui-design-system.test.mjs`

Expected: FAIL because `renderAIJobs` still renders AI job metadata in seven cells.

- [ ] **Step 3: Implement the page-local generated-case renderer**

Add `state.testCaseStepsByID` and populate it in `loadTestCases`. Replace `renderAIJobs` with an AI-page renderer that uses the current project name, module name from `state.modules`, only `source === "ai"` cases, first-column row checkboxes, one-based sequence numbers, and the eight requested test-case fields. Add an `input` listener for `data-ai-select-all` to synchronize visible row checkbox state. Preserve `renderAIJobs` as a no-op compatibility call or update only its existing call sites to render the generated case table.

- [ ] **Step 4: Run the static UI test to verify it passes**

Run: `node --test frontend/tests/ui-design-system.test.mjs`

Expected: PASS.

### Task 4: Run regression verification

**Files:**
- Verify: `frontend/tests/ui-design-system.test.mjs`
- Verify: `backend/internal/app/app_test.go`

- [ ] **Step 1: Run all frontend UI contracts**

Run: `node --test frontend/tests/ui-design-system.test.mjs`

Expected: PASS with zero failures.

- [ ] **Step 2: Run all backend app tests**

Run: `go test ./internal/app -count=1`

Expected: PASS with zero failures.
