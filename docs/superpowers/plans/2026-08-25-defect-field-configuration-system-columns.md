# Defect Field Configuration System Columns Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add 开始时间、截止时间、创建人、负责人 to defect field configuration and render them as real configurable table columns.

**Architecture:** Extend the existing fixed defect-column registry so persistence, visibility, and drag ordering continue to use the current configuration pipeline. Reuse task-center date and member presentation helpers; keep creator read-only and preserve the current API model without inventing new persisted defect dates.

**Tech Stack:** Vanilla JavaScript, HTML, Node.js built-in test runner.

---

### Task 1: Lock the four-column contract with tests

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs`

- [ ] Add source-contract tests asserting the four fixed keys and labels exist, assignee is no longer removed during migration, and row values use defect/member/date data.
- [ ] Run `node --test frontend/tests/ui-design-system.test.mjs` and verify the new assertions fail because the columns are absent.

### Task 2: Add configurable defect columns

**Files:**
- Modify: `frontend/app.js`
- Modify: `frontend/index.html`

- [ ] Add `start-at`, `due-at`, `creator`, and `assignee` to the fixed column registry and initial table headers.
- [ ] Map start/due values from available defect fields, and render creator/assignee with the existing avatar-and-name member identity.
- [ ] Stop removing the legacy assignee key during configuration migration so saved layouts remain compatible.
- [ ] Run the focused test and verify it passes.

### Task 3: Verify regressions

**Files:**
- Test: `frontend/tests/*.test.mjs`

- [ ] Run `node --test frontend/tests/*.test.mjs`.
- [ ] Confirm no new failures and report any already-known unrelated failure separately.
