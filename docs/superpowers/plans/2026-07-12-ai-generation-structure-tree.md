# AI Generation Structure Tree Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a 240px middle structure tree to the AI test-case generation page so users can select the current project's modules and versions and populate the generation form without typing IDs manually.

**Architecture:** Reuse the existing application side panel as the AI context column, while keeping ordinary project navigation hidden on the AI view. Render the tree from the existing `state.projects`, `state.modules`, and `state.versions` collections; tree interactions only update the existing form fields, so the API request and persistence flow remain unchanged.

**Tech Stack:** Vanilla HTML, CSS, JavaScript, existing REST APIs, Node.js `node:test` contract tests.

---

### Task 1: Add the AI structure-tree contract

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs`
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Add one failing structure-tree contract test**

Append this test after the dashboard compact-layout test:

```js
test("AI generation exposes a project structure tree that drives module and version fields", () => {
  const issues = [];

  for (const pattern of [
    /id="aiStructureSection"[^>]*class="[^"]*ai-structure-section[^"]*"/i,
    /id="aiStructureTree"[^>]*role="tree"/i,
    /id="aiStructureTree"[^>]*aria-label="用例结构"/i,
  ]) {
    if (!pattern.test(uncommentedHtml)) {
      issues.push(`missing AI structure tree markup: ${pattern}`);
    }
  }

  const aiContextDeclarations = declarationsForExactSelector(
    uncommentedSystemCss,
    'body.ui-a-theme:not(.is-login)[data-active-view="ai"]',
  );
  if (!aiContextDeclarations.some((block) =>
    /(?:^|;)\s*--ui-context-width\s*:\s*240px\s*(?:;|$)/i.test(block))) {
    issues.push("AI view must enable the 240px context column");
  }

  const aiPanelDeclarations = declarationsForExactSelector(
    uncommentedSystemCss,
    'body.ui-a-theme:not(.is-login)[data-active-view="ai"] .side-panel',
  );
  if (!aiPanelDeclarations.some((block) =>
    /(?:^|;)\s*display\s*:\s*flex\s*(?:;|$)/i.test(block))) {
    issues.push("AI view must display the middle side panel");
  }

  const renderTreeFunctionSource = extractFunctionBody(
    appJs,
    /\bfunction\s+renderAIStructureTree\s*\(\s*\)\s*\{/,
  );
  const renderTreeSource = stripJsNonCode(renderTreeFunctionSource);
  for (const pattern of [
    /state\s*\.\s*modules/,
    /state\s*\.\s*versions/,
    /dataset\s*\.\s*aiStructureKind/,
    /elements\s*\.\s*aiGenerateForm/,
    /form\s*\.\s*elements\s*\[\s*fieldName\s*\]\s*\.\s*value\s*=\s*button\s*\.\s*dataset\s*\.\s*aiStructureId/,
  ]) {
    if (!pattern.test(renderTreeSource)) {
      issues.push(`renderAIStructureTree is missing ${pattern}`);
    }
  }
  if (!/aria-selected\s*=/.test(renderTreeFunctionSource)) {
    issues.push("AI structure leaves must expose aria-selected");
  }

  const projectContextSource = extractFunctionBody(
    appJs,
    /\bfunction\s+syncAIGenerationProjectContext\s*\(\s*projectID\s*\)\s*\{/,
  );
  if (!/form\s*\.\s*elements\s*\[\s*["']module_id["']\s*\]\s*\.\s*value\s*=\s*""/.test(projectContextSource) ||
      !/form\s*\.\s*elements\s*\[\s*["']version_id["']\s*\]\s*\.\s*value\s*=\s*""/.test(projectContextSource) ||
      !/state\s*\.\s*modules\s*=\s*\[\s*\]/.test(projectContextSource) ||
      !/state\s*\.\s*versions\s*=\s*\[\s*\]/.test(projectContextSource)) {
    issues.push("project changes must clear stale AI module and version IDs");
  }

  const loadModulesSource = stripJsNonCode(extractFunctionBody(
    appJs,
    /\basync\s+function\s+loadModules\s*\([^)]*\)\s*\{/,
  ));
  const loadVersionsSource = stripJsNonCode(extractFunctionBody(
    appJs,
    /\basync\s+function\s+loadVersions\s*\([^)]*\)\s*\{/,
  ));
  if (!/renderAIStructureTree\s*\(\s*\)/.test(loadModulesSource) ||
      !/renderAIStructureTree\s*\(\s*\)/.test(loadVersionsSource)) {
    issues.push("module and version loads must refresh the AI structure tree");
  }

  assert.deepEqual(issues, [], issues.join("; "));
});
```

- [ ] **Step 2: Run the focused test and verify RED**

Run:

```powershell
node --test frontend/tests/ui-design-system.test.mjs
```

Expected: 10 tests total, 9 pass and the new AI structure-tree test fails. The failure must report missing HTML, CSS context rules, renderer, project-clearing logic, and load integration rather than a syntax or path error.

### Task 2: Add the AI-only middle-panel markup and context layout

**Files:**
- Modify: `frontend/index.html:131-136`
- Modify: `frontend/styles-ui-system.css:69-214`
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Add the dedicated structure-tree container**

Insert this section inside the existing `.side-panel`, after `.side-projects` and before `</aside>`:

```html
<section id="aiStructureSection" class="side-section ai-structure-section" aria-labelledby="aiStructureTitle">
  <div class="ai-structure-heading">
    <strong id="aiStructureTitle">用例结构</strong>
    <span>选择模块和版本</span>
  </div>
  <div id="aiStructureTree" class="ai-structure-tree" role="tree" aria-label="用例结构">
    <p class="ai-tree-empty">请选择项目</p>
  </div>
</section>
```

- [ ] **Step 2: Enable the 240px AI context column**

Add these standalone rules after the existing side-panel visibility rules:

```css
body.ui-a-theme:not(.is-login)[data-active-view="ai"] {
  --ui-context-width: 240px;
}

body.ui-a-theme:not(.is-login)[data-active-view="ai"] .side-panel {
  display: flex;
}
```

The existing `@media (max-width: 1023px)` rule keeps `--ui-context-width: 0px !important` and `.side-panel { display: none !important; }`, so no extra mobile override is needed.

- [ ] **Step 3: Run the focused test**

Run:

```powershell
node --test frontend/tests/ui-design-system.test.mjs
```

Expected: the HTML and CSS context issues disappear; the new test remains RED only for missing JavaScript behavior and tree styling not asserted by this contract.

### Task 3: Render and interact with the project/module/version tree

**Files:**
- Modify: `frontend/app.js:150-330`
- Modify: `frontend/app.js:1594-1600`
- Modify: `frontend/app.js:2837-2897`
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Cache the new DOM elements**

Add these entries to `elements` near `sidebarProjectList` and `aiGenerateForm`:

```js
aiStructureSection: $("#aiStructureSection"),
aiStructureTree: $("#aiStructureTree"),
```

- [ ] **Step 2: Add the renderer and input binding**

Insert these functions immediately before `renderModules()`:

```js
function renderAIStructureTree() {
  const tree = elements.aiStructureTree;
  const form = elements.aiGenerateForm;
  if (!tree || !form) {
    return;
  }

  const project = state.projects.find(
    (item) => Number(item.id) === Number(state.activeProjectId),
  );
  if (!project) {
    tree.innerHTML = '<p class="ai-tree-empty">请选择项目</p>';
    return;
  }

  const selectedModuleID = Number(form.elements.module_id.value || 0);
  const selectedVersionID = Number(form.elements.version_id.value || 0);
  const renderLeaf = (item, kind, selectedID) => {
    const selected = Number(item.id) === selectedID;
    const meta = kind === "module"
      ? `#${item.id}`
      : `${label(item.status)} · #${item.id}`;
    return `
      <button
        class="ai-tree-node${selected ? " active" : ""}"
        type="button"
        role="treeitem"
        aria-selected="${selected}"
        data-ai-structure-kind="${kind}"
        data-ai-structure-id="${item.id}"
      >
        <span class="ai-tree-node-icon ${kind}" aria-hidden="true"></span>
        <span class="ai-tree-node-copy">
          <strong>${escapeHTML(item.name)}</strong>
          <small>${escapeHTML(meta)}</small>
        </span>
      </button>
    `;
  };
  const renderBranch = (name, title, items, kind, selectedID, emptyText) => `
    <div class="ai-tree-branch-wrap">
      <button
        class="ai-tree-branch"
        type="button"
        role="treeitem"
        aria-expanded="true"
        data-ai-tree-toggle="${name}"
      >
        <span class="ai-tree-chevron" aria-hidden="true"></span>
        <strong>${title}</strong>
        <small>${items.length}</small>
      </button>
      <div class="ai-tree-children" role="group" data-ai-tree-children="${name}">
        ${items.length
          ? items.map((item) => renderLeaf(item, kind, selectedID)).join("")
          : `<p class="ai-tree-empty">${emptyText}</p>`}
      </div>
    </div>
  `;

  tree.innerHTML = `
    <div class="ai-tree-project" role="treeitem" aria-expanded="true">
      <span class="ai-tree-project-icon" aria-hidden="true"></span>
      <span>
        <strong>${escapeHTML(project.name)}</strong>
        <small>${escapeHTML(project.code || `#${project.id}`)}</small>
      </span>
    </div>
    <div class="ai-tree-project-children" role="group">
      ${renderBranch("modules", "模块", state.modules, "module", selectedModuleID, "暂无模块")}
      ${renderBranch("versions", "版本", state.versions, "version", selectedVersionID, "暂无版本")}
    </div>
  `;

  $$('[data-ai-tree-toggle]', tree).forEach((button) => {
    button.addEventListener("click", () => {
      const name = button.dataset.aiTreeToggle;
      const children = tree.querySelector(`[data-ai-tree-children="${name}"]`);
      const expanded = button.getAttribute("aria-expanded") === "true";
      button.setAttribute("aria-expanded", String(!expanded));
      if (children) {
        children.hidden = expanded;
      }
    });
  });

  $$('[data-ai-structure-kind]', tree).forEach((button) => {
    button.addEventListener("click", () => {
      const fieldName = button.dataset.aiStructureKind === "module"
        ? "module_id"
        : "version_id";
      form.elements[fieldName].value = button.dataset.aiStructureId;
      renderAIStructureTree();
    });
  });
}

function bindAIStructureInputs() {
  const form = elements.aiGenerateForm;
  if (!form) {
    return;
  }
  for (const fieldName of ["module_id", "version_id"]) {
    form.elements[fieldName]?.addEventListener("input", renderAIStructureTree);
  }
}
```

- [ ] **Step 3: Bind manual-input synchronization during initialization**

In `init()`, immediately after `bindProjectPickers();`, add:

```js
bindAIStructureInputs();
```

- [ ] **Step 4: Run the focused test**

Run:

```powershell
node --test frontend/tests/ui-design-system.test.mjs
```

Expected: renderer-related issues disappear; the new test remains RED only because project-change clearing and module/version load refresh calls are not implemented.

### Task 4: Synchronize project changes and data loading

**Files:**
- Modify: `frontend/app.js:1853-1888`
- Modify: `frontend/app.js:4049-4060`
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Add project-context synchronization**

Insert this function immediately before `setProjectIDDefaults()`:

```js
function syncAIGenerationProjectContext(projectID) {
  const form = elements.aiGenerateForm;
  if (!form) {
    return;
  }
  const nextProjectID = String(projectID || "");
  const previousProjectID = form.dataset.projectContext || "";
  if (previousProjectID && previousProjectID !== nextProjectID) {
    form.elements["module_id"].value = "";
    form.elements["version_id"].value = "";
    state.modules = [];
    state.versions = [];
  }
  form.dataset.projectContext = nextProjectID;
  renderAIStructureTree();
}
```

Call it at the end of `setProjectIDDefaults()` before `renderActiveProjectName()`:

```js
syncAIGenerationProjectContext(projectID);
renderActiveProjectName();
```

- [ ] **Step 2: Refresh the tree after every module load outcome**

Update `loadModules()` so every return path renders the AI tree:

```js
async function loadModules(options = {}) {
  if (!state.activeProjectId) {
    state.modules = [];
    renderModules([]);
    renderAIStructureTree();
    return;
  }
  try {
    const result = await api(`/api/v1/projects/${state.activeProjectId}/modules`);
    state.modules = result.modules || [];
    renderModules(state.modules);
  } catch (error) {
    state.modules = [];
    renderModules([]);
    if (!options.quiet) {
      throw error;
    }
  } finally {
    renderAIStructureTree();
  }
}
```

- [ ] **Step 3: Refresh the tree after every version load outcome**

Update `loadVersions()` with the same final refresh:

```js
async function loadVersions(options = {}) {
  if (!state.activeProjectId) {
    state.versions = [];
    renderVersions([]);
    renderAIStructureTree();
    return;
  }
  try {
    const result = await api(`/api/v1/projects/${state.activeProjectId}/versions`);
    state.versions = result.versions || [];
    renderVersions(state.versions);
  } catch (error) {
    state.versions = [];
    renderVersions([]);
    if (!options.quiet) {
      throw error;
    }
  } finally {
    renderAIStructureTree();
  }
}
```

- [ ] **Step 4: Run the focused test and verify GREEN**

Run:

```powershell
node --test frontend/tests/ui-design-system.test.mjs
```

Expected: 10/10 pass.

### Task 5: Style the A-theme tree

**Files:**
- Modify: `frontend/styles-ui-system.css`
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Add AI-only tree visibility and component styles**

Append these rules after the current side-panel item styles:

```css
body.ui-a-theme .ai-structure-section {
  display: none;
}

body.ui-a-theme.is-ai .side-panel .ai-structure-section {
  display: flex !important;
  flex: 1;
  min-height: 0;
  flex-direction: column;
  gap: 12px;
  padding: 16px 12px;
  overflow: hidden;
}

body.ui-a-theme .ai-structure-heading {
  display: grid;
  gap: 4px;
  padding: 0 8px;
}

body.ui-a-theme .ai-structure-heading strong {
  color: var(--ui-text);
  font-size: 14px;
}

body.ui-a-theme .ai-structure-heading span,
body.ui-a-theme .ai-tree-empty {
  color: var(--ui-text-muted);
  font-size: 12px;
}

body.ui-a-theme .ai-structure-tree {
  min-height: 0;
  overflow-y: auto;
  padding: 4px;
}

body.ui-a-theme .ai-tree-project {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 48px;
  padding: 8px 10px;
  color: var(--ui-text);
  background: #F0F6FF;
  border: 1px solid #D6E6FA;
  border-radius: 10px;
}

body.ui-a-theme .ai-tree-project > span:last-child,
body.ui-a-theme .ai-tree-node-copy {
  display: grid;
  min-width: 0;
  gap: 2px;
}

body.ui-a-theme .ai-tree-project strong,
body.ui-a-theme .ai-tree-node-copy strong {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

body.ui-a-theme .ai-tree-project small,
body.ui-a-theme .ai-tree-node-copy small {
  color: var(--ui-text-muted);
  font-size: 11px;
}

body.ui-a-theme .ai-tree-project-icon {
  width: 18px;
  height: 18px;
  flex: 0 0 18px;
  border: 2px solid var(--ui-brand);
  border-radius: 5px;
  box-shadow: 5px 5px 0 -3px var(--ui-accent);
}

body.ui-a-theme .ai-tree-project-children {
  display: grid;
  gap: 8px;
  padding: 10px 0 0 12px;
}

body.ui-a-theme .ai-tree-branch {
  display: flex;
  align-items: center;
  width: 100%;
  min-height: 38px;
  gap: 8px;
  padding: 0 10px;
  color: var(--ui-text-secondary);
  background: transparent;
  border: 0;
  border-radius: 8px;
  text-align: left;
}

body.ui-a-theme .ai-tree-branch:hover {
  color: var(--ui-brand-hover);
  background: #F2F7FF;
}

body.ui-a-theme .ai-tree-branch small {
  margin-left: auto;
  color: var(--ui-text-muted);
}

body.ui-a-theme .ai-tree-chevron {
  width: 7px;
  height: 7px;
  border-right: 1.5px solid currentColor;
  border-bottom: 1.5px solid currentColor;
  transform: rotate(45deg) translateY(-1px);
  transition: transform .18s ease-out;
}

body.ui-a-theme .ai-tree-branch[aria-expanded="false"] .ai-tree-chevron {
  transform: rotate(-45deg);
}

body.ui-a-theme .ai-tree-children {
  display: grid;
  gap: 3px;
  padding-left: 15px;
}

body.ui-a-theme .ai-tree-children[hidden] {
  display: none !important;
}

body.ui-a-theme .ai-tree-node {
  display: flex;
  align-items: center;
  width: 100%;
  min-height: 42px;
  gap: 9px;
  padding: 6px 10px;
  color: var(--ui-text-secondary);
  background: transparent;
  border: 1px solid transparent;
  border-radius: 8px;
  text-align: left;
}

body.ui-a-theme .ai-tree-node:hover {
  color: var(--ui-text);
  background: #F2F7FF;
}

body.ui-a-theme .ai-tree-node.active,
body.ui-a-theme .ai-tree-node[aria-selected="true"] {
  color: var(--ui-brand-hover);
  background: #E8F2FF;
  border-color: #C9DFFA;
}

body.ui-a-theme .ai-tree-node-icon {
  width: 10px;
  height: 10px;
  flex: 0 0 10px;
  border: 2px solid var(--ui-brand);
  border-radius: 3px;
}

body.ui-a-theme .ai-tree-node-icon.version {
  border-color: var(--ui-accent);
  border-radius: 50%;
}

body.ui-a-theme .ai-tree-empty {
  margin: 0;
  padding: 10px;
}
```

- [ ] **Step 2: Run all frontend tests and syntax validation**

Run:

```powershell
node --test frontend/tests/*.test.mjs
node --check frontend/app.js
```

Expected: 17/17 tests pass and `node --check` exits with code 0.

### Task 6: Verify the real AI generation page

**Files:**
- Verify: `frontend/index.html`
- Verify: `frontend/app.js`
- Verify: `frontend/styles-ui-system.css`

- [ ] **Step 1: Reload and open 生成用例**

Open `http://localhost:8080/`, select 生成用例, and reload so the new middle panel and bindings initialize.

- [ ] **Step 2: Verify desktop geometry and tree states**

At a 1280px or wider viewport, confirm:

- The application grid is `232px 240px minmax(0, 1fr)` when navigation is expanded.
- The middle panel is visible and ordinary project-navigation sections remain hidden.
- The tree root shows the current project name and code.
- Module and version branches are expanded and show API data or their specific empty states.

- [ ] **Step 3: Verify form synchronization**

- Click one module node and confirm `aiGenerateForm.elements.module_id.value` equals its ID and only that module node has `aria-selected="true"`.
- Click one version node and confirm `aiGenerateForm.elements.version_id.value` equals its ID while the module selection remains.
- Collapse and expand both branches and confirm `aria-expanded` and the child `hidden` state agree.
- Manually change either ID input and confirm the matching highlight updates or clears.

- [ ] **Step 4: Verify project switching and responsive behavior**

- If multiple projects exist, change the project picker and confirm old module/version IDs clear before new tree data renders.
- At 1023px, confirm the middle panel hides and the main content remains usable.
- Inspect the page console and require zero new warnings or errors.

## Repository handling

Do not run `git add`, `git commit`, create branches, or push. The user explicitly requires keeping this as a desktop folder outside the repository workflow.
