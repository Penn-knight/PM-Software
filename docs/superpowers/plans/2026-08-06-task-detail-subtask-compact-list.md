# 任务详情子任务紧凑清单 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Render task-detail subtasks as the compact reference list rather than a boxed creation form.

**Architecture:** Update `renderTaskDetailSubtaskComposer` markup while retaining data attributes and persistence handlers; replace scoped subtask CSS only; add static contracts for progress, row metadata and compact editor.

**Tech Stack:** Vanilla JavaScript, CSS, Node.js built-in test runner.

---

### Task 1: Compact subtask rendering and styles

**Files:**
- Modify: `frontend/app.js:renderTaskDetailSubtaskComposer`
- Modify: `frontend/styles-ui-system.css:.task-detail-subtask-*`
- Modify: `frontend/tests/ui-design-system.test.mjs`

- [ ] Add a failing test requiring progress count/bar, circular status control, title, due-date/reminder/assignee metadata and a non-boxed inline create row with the existing subtask data attributes.
- [ ] Run `node --test --test-name-pattern="task detail.*subtask" frontend/tests/ui-design-system.test.mjs` and observe failure.
- [ ] Render existing subtask rows with status/title and metadata; keep current input, date picker, assignee picker and create/complete event data attributes intact.
- [ ] Apply scoped compact row CSS: 32px progress bar, 16px circular completion control, row-aligned metadata, no large light-gray form surface or square checkbox.
- [ ] Run focused test, `node --check frontend/app.js`, full frontend tests and `git diff --check`.
