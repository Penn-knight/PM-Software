# AI Generation Context Fields Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the AI-only module/version tree with the shared Work/Project context navigation and implement project-aware module/version generation fields without creating project metadata.

**Architecture:** Reuse the existing project picker and sidebar project list. Render AI generation module/version controls from current project state, submit both IDs and display names, and let the Go API validate project ownership before passing names to the AI service. Manual names remain request context only and persist with association ID `0`.

**Tech Stack:** Vanilla HTML/CSS/JavaScript, Go HTTP backend, Python FastAPI AI service, Node `node:test`, Go `testing`, Python `unittest`.

---

### Task 1: Lock the shared sidebar and form contract

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs`
- Modify: `frontend/index.html`
- Modify: `frontend/styles-ui-system.css`

- [ ] **Step 1: Write the failing frontend contract test**

Add assertions requiring the AI view to show an AI work section plus `.side-projects`, omit `#aiStructureSection`, keep `select[name="project_id"][data-project-picker]`, expose `input[name="module_name"]`, hidden `input[name="module_id"]`, and an `#aiVersionField` render target.

- [ ] **Step 2: Run the focused test and verify RED**

```powershell
node --test --test-name-pattern="AI generation uses shared work and project navigation|AI generation exposes project-aware context fields" frontend\tests\ui-design-system.test.mjs
```

Expected: FAIL because the old `#aiStructureSection` and numeric ID inputs still exist.

- [ ] **Step 3: Implement the minimal HTML and CSS**

Replace the AI structure section with an AI work section containing an active “用例生成” menu item. In the form, keep the project picker, replace the module ID input with a visible module name input plus hidden module ID, and replace the version ID input with `#aiVersionField`. Add AI-view CSS that shows the AI work section and shared project list with the same spacing as other structure trees.

- [ ] **Step 4: Run the focused test and verify GREEN**

Run the command from Step 2. Expected: both focused tests PASS.

### Task 2: Render project-aware module and version controls

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs`
- Modify: `frontend/app.js`

- [ ] **Step 1: Write the failing behavior test**

Require `syncAIGenerationContextFields()` to match a typed module name only against `state.modules`, set `module_id` to `0` when unmatched, render a version select from `state.versions` when non-empty, and render a version text input when empty.

- [ ] **Step 2: Run the focused test and verify RED**

```powershell
node --test --test-name-pattern="AI generation context fields follow the active project" frontend\tests\ui-design-system.test.mjs
```

Expected: FAIL because `syncAIGenerationContextFields` does not exist.

- [ ] **Step 3: Implement field synchronization and submission**

Add a renderer that preserves a valid selected version, emits only current-project version options, and emits a manual `version_name` input for an empty version list. Bind module input changes to update the hidden ID. Call the renderer from project context sync and current module/version load completion paths. Submit trimmed `module_name` and `version_name` beside numeric IDs. Remove obsolete tree rendering and binding.

- [ ] **Step 4: Run full frontend tests**

```powershell
node --test frontend\tests\ui-design-system.test.mjs frontend\tests\login-tech-background.test.mjs
```

Expected: all frontend tests PASS.

### Task 3: Accept manual context names without creating records

**Files:**
- Modify: `backend/internal/app/app_test.go`
- Modify: `backend/internal/app/app.go`

- [ ] **Step 1: Write failing Go API tests**

Post `module_id: 0`, `module_name: "临时模块"`, `version_id: 0`, and `version_name: "临时版本"`. Assert the AI service receives both names, generated records keep IDs at `0`, and module/version counts do not change. Add a cross-project ID request expecting HTTP `400`.

- [ ] **Step 2: Run focused tests and verify RED**

```powershell
go test ./internal/app -run "TestAIGenerationUsesManualContextWithoutCreatingMetadata|TestAIGenerationRejectsCrossProjectContextIDs" -count=1
```

Run from `backend`. Expected: FAIL because names are ignored and IDs are not validated.

- [ ] **Step 3: Implement request resolution**

Add `ModuleName` and `VersionName` JSON fields. Resolve non-zero IDs only from the URL project’s module/version lists and reject missing IDs. For zero IDs, trim and pass manual names. Keep job and generated test-case IDs unchanged at zero.

- [ ] **Step 4: Run full Go tests**

```powershell
go test ./... -count=1
```

Expected: all Go tests PASS.

### Task 4: Pass version context through the AI service

**Files:**
- Modify: `ai-service/tests/test_service.py`
- Modify: `ai-service/app/service.py`

- [ ] **Step 1: Write the failing AI service test**

Post a generation request containing `version_name` and assert the response content uses the supplied version context while requests without it remain valid.

- [ ] **Step 2: Run the focused test and verify RED**

```powershell
python -m unittest tests.test_service.ServiceTests.test_generate_test_cases_accepts_version_context -v
```

Run from `ai-service`. Expected: FAIL because `version_name` is absent from the request model.

- [ ] **Step 3: Implement optional version context**

Add `version_name: str = Field(default="", max_length=128)` to `TestCaseGenerateRequest` and include the trimmed version in generated preconditions when present.

- [ ] **Step 4: Run full Python tests**

```powershell
python -m unittest discover -s tests -v
```

Expected: all AI service tests PASS.

### Task 5: Fresh verification

**Files:**
- Verify: `frontend/index.html`
- Verify: `frontend/app.js`
- Verify: `frontend/styles-ui-system.css`
- Verify: `backend/internal/app/app.go`
- Verify: `ai-service/app/service.py`

- [ ] **Step 1: Run automated checks**

```powershell
node --test frontend\tests\ui-design-system.test.mjs frontend\tests\login-tech-background.test.mjs
Push-Location backend
go test ./... -count=1
Pop-Location
Push-Location ai-service
python -m unittest discover -s tests -v
Pop-Location
git diff --check
```

Expected: every command exits `0` with no failed tests.

- [ ] **Step 2: Verify the running application**

Request `/`, `/api/v1/health`, and the current stylesheet/script resources. Confirm HTTP `200`, the new cache token is present, and the served page contains no stale AI tree markup.

