# Project List Membership and Delete Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add project covers, member avatar summaries, participating-project navigation, and administrator-only soft deletion to the main project list.

**Architecture:** Enrich the existing projects response in the HTTP layer by combining projects, project members, and users through the current store interface. Add one store deletion operation implemented as in-memory removal and MySQL soft deletion, while the frontend renders the new five-column list and uses a confirmation modal for administrator deletion.

**Tech Stack:** Go `net/http`, memory/MySQL CLI stores, static HTML, CSS, browser JavaScript, Go tests, Node.js built-in test runner.

---

## File Structure

- `backend/internal/app/app.go`: validates scope, builds member summaries, and routes deletion.
- `backend/internal/app/app_test.go`: tests list summaries, participating scope, and delete permissions.
- `backend/internal/store/interface.go`: adds the project deletion contract.
- `backend/internal/store/memory.go`: removes projects, memberships, and project-group links in memory.
- `backend/internal/store/mysql_cli.go`: soft-deletes projects through `deleted_at`.
- `backend/internal/store/mysql_cli_test.go`: tests the soft-delete SQL contract.
- `frontend/index.html`: defines navigation, five headers, and the confirmation modal.
- `frontend/app.js`: manages scope, rendering, permission visibility, and deletion refresh.
- `frontend/styles-ui-system.css`: styles covers, avatar stacks, and danger actions.
- `frontend/tests/ui-design-system.test.mjs`: guards the complete frontend contract.

### Task 1: Return member summaries and participating scope

**Files:**
- Modify: `backend/internal/app/app_test.go`
- Modify: `backend/internal/app/app.go`

- [ ] **Step 1: Write the failing API test**

Add `TestProjectListIncludesMemberSummariesAndParticipatingScope`:

```go
func TestProjectListIncludesMemberSummariesAndParticipatingScope(t *testing.T) {
	server := app.NewTestServer()
	adminToken := login(t, server, "admin", "admin123")
	aliceToken := login(t, server, "alice", "alice123")
	all := getJSON(t, server, "/api/v1/projects", adminToken)
	project := all["projects"].([]any)[0].(map[string]any)
	if project["member_count"] != float64(1) {
		t.Fatalf("member_count = %v, want 1", project["member_count"])
	}
	members := project["members"].([]any)
	if members[0].(map[string]any)["display_name"] != "项目负责人 Alice" {
		t.Fatalf("members = %v", members)
	}
	adminParticipating := getJSON(t, server, "/api/v1/projects?scope=participating", adminToken)
	if len(adminParticipating["projects"].([]any)) != 0 {
		t.Fatalf("admin participating projects = %v, want empty", adminParticipating["projects"])
	}
	aliceParticipating := getJSON(t, server, "/api/v1/projects?scope=participating", aliceToken)
	if len(aliceParticipating["projects"].([]any)) != 1 {
		t.Fatalf("alice participating projects = %v, want one", aliceParticipating["projects"])
	}
	invalid := request(t, server, http.MethodGet, "/api/v1/projects?scope=invalid", nil, adminToken)
	if invalid.Code != http.StatusBadRequest {
		t.Fatalf("invalid scope status = %d, want 400", invalid.Code)
	}
}
```

- [ ] **Step 2: Run the focused test and verify RED**

From `backend`, run:

```powershell
$env:GOCACHE = "$PWD\.gocache"
go test ./internal/app -run TestProjectListIncludesMemberSummariesAndParticipatingScope -count=1
```

Expected: FAIL because member summaries and participating scope do not exist.

- [ ] **Step 3: Add list response types and helpers**

In `backend/internal/app/app.go`:

```go
type projectListMember struct {
	UserID      int64  `json:"user_id"`
	DisplayName string `json:"display_name"`
}

type projectListItem struct {
	domain.Project
	Members     []projectListMember `json:"members"`
	MemberCount int                 `json:"member_count"`
}

func (app *App) projectListItems(projects []domain.Project) []projectListItem {
	items := make([]projectListItem, 0, len(projects))
	for _, project := range projects {
		members := app.store.ListProjectMembers(project.ID)
		summaries := make([]projectListMember, 0, len(members))
		for _, member := range members {
			user, ok := app.store.UserByID(member.UserID)
			if ok {
				summaries = append(summaries, projectListMember{UserID: member.UserID, DisplayName: user.DisplayName})
			}
		}
		items = append(items, projectListItem{Project: project, Members: summaries, MemberCount: len(members)})
	}
	return items
}

func (app *App) participatingProjects(projects []domain.Project, userID int64) []domain.Project {
	filtered := make([]domain.Project, 0, len(projects))
	for _, project := range projects {
		for _, member := range app.store.ListProjectMembers(project.ID) {
			if member.UserID == userID {
				filtered = append(filtered, project)
				break
			}
		}
	}
	return filtered
}
```

- [ ] **Step 4: Update GET `/api/v1/projects`**

```go
scope := strings.TrimSpace(r.URL.Query().Get("scope"))
if scope != "" && scope != "participating" {
	writeError(w, http.StatusBadRequest, "invalid project scope")
	return
}
projects := app.store.ListVisibleProjects(user)
if scope == "participating" {
	projects = app.participatingProjects(projects, user.ID)
}
writeJSON(w, http.StatusOK, map[string]any{"projects": app.projectListItems(projects)})
```

- [ ] **Step 5: Run the focused test and verify GREEN**

```powershell
go test ./internal/app -run TestProjectListIncludesMemberSummariesAndParticipatingScope -count=1
```

Expected: PASS.

### Task 2: Add administrator-only project deletion

**Files:**
- Modify: `backend/internal/app/app_test.go`
- Modify: `backend/internal/app/app.go`
- Modify: `backend/internal/store/interface.go`
- Modify: `backend/internal/store/memory.go`
- Modify: `backend/internal/store/mysql_cli.go`
- Modify: `backend/internal/store/mysql_cli_test.go`

- [ ] **Step 1: Write the failing deletion test**

```go
func TestOnlyAdminCanDeleteProject(t *testing.T) {
	server := app.NewTestServer()
	adminToken := login(t, server, "admin", "admin123")
	bobToken := login(t, server, "bob", "bob123")
	created := postJSON(t, server, "/api/v1/projects", map[string]any{"name": "待删除测试项目", "code": "DELETE-ME"}, adminToken)
	projectID := int(created["project"].(map[string]any)["id"].(float64))
	path := "/api/v1/projects/" + itoa(projectID)
	if resp := request(t, server, http.MethodDelete, path, nil, bobToken); resp.Code != http.StatusForbidden {
		t.Fatalf("member delete status = %d, want 403", resp.Code)
	}
	if resp := request(t, server, http.MethodDelete, path, nil, adminToken); resp.Code != http.StatusOK {
		t.Fatalf("admin delete status = %d, want 200", resp.Code)
	}
	if resp := request(t, server, http.MethodGet, path, nil, adminToken); resp.Code != http.StatusNotFound {
		t.Fatalf("deleted detail status = %d, want 404", resp.Code)
	}
	projects := getJSON(t, server, "/api/v1/projects", adminToken)["projects"].([]any)
	for _, item := range projects {
		if item.(map[string]any)["code"] == "DELETE-ME" {
			t.Fatal("deleted project remained visible")
		}
	}
	if resp := request(t, server, http.MethodDelete, path, nil, adminToken); resp.Code != http.StatusNotFound {
		t.Fatalf("repeated delete status = %d, want 404", resp.Code)
	}
}
```

- [ ] **Step 2: Run the deletion test and verify RED**

```powershell
go test ./internal/app -run TestOnlyAdminCanDeleteProject -count=1
```

Expected: FAIL because DELETE is not routed.

- [ ] **Step 3: Add the store contract and memory implementation**

Add to `Store`:

```go
DeleteProject(projectID int64, actor domain.User) (domain.Project, error)
```

Implement in memory:

```go
func (store *MemoryStore) DeleteProject(projectID int64, actor domain.User) (domain.Project, error) {
	if actor.CompanyRole != domain.CompanyRoleAdmin {
		return domain.Project{}, ErrUnauthorized
	}
	store.mu.Lock()
	defer store.mu.Unlock()
	project, ok := store.projects[projectID]
	if !ok {
		return domain.Project{}, ErrNotFound
	}
	delete(store.projects, projectID)
	for id, member := range store.members {
		if member.ProjectID == projectID { delete(store.members, id) }
	}
	for id, link := range store.projectGroupProjects {
		if link.ProjectID == projectID { delete(store.projectGroupProjects, id) }
	}
	return project, nil
}
```

- [ ] **Step 4: Write the failing MySQL SQL test**

```go
func TestSoftDeleteProjectSQL(t *testing.T) {
	sql := softDeleteProjectSQL(42)
	if !strings.Contains(sql, "UPDATE projects SET deleted_at = NOW()") ||
		!strings.Contains(sql, "id = 42") || !strings.Contains(sql, "deleted_at IS NULL") {
		t.Fatalf("softDeleteProjectSQL() = %q", sql)
	}
}
```

Run `go test ./internal/store -run TestSoftDeleteProjectSQL -count=1`; expect compilation failure because the helper is missing.

- [ ] **Step 5: Implement MySQL soft deletion**

```go
func softDeleteProjectSQL(projectID int64) string {
	return fmt.Sprintf("UPDATE projects SET deleted_at = NOW() WHERE id = %d AND deleted_at IS NULL", projectID)
}

func (store *MySQLCLIStore) DeleteProject(projectID int64, actor domain.User) (domain.Project, error) {
	if actor.CompanyRole != domain.CompanyRoleAdmin { return domain.Project{}, ErrUnauthorized }
	project, ok := store.ProjectByID(projectID)
	if !ok { return domain.Project{}, ErrNotFound }
	if err := store.execOnly(softDeleteProjectSQL(projectID)); err != nil { return domain.Project{}, err }
	return project, nil
}
```

- [ ] **Step 6: Route DELETE**

In `projectResource`:

```go
if len(parts) == 1 && r.Method == http.MethodDelete {
	user, ok := app.currentUser(w, r)
	if !ok { return }
	project, err := app.store.DeleteProject(projectID, user)
	if err != nil { writeStoreError(w, err); return }
	writeJSON(w, http.StatusOK, map[string]any{"project": project})
	return
}
```

- [ ] **Step 7: Run focused backend tests**

```powershell
go test ./internal/app -run 'Test(ProjectListIncludesMemberSummariesAndParticipatingScope|OnlyAdminCanDeleteProject)' -count=1
go test ./internal/store -run TestSoftDeleteProjectSQL -count=1
```

Expected: PASS.

### Task 3: Add failing frontend contracts

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Update the table contract and add navigation/delete assertions**

```js
assert.deepEqual(projectHeaders, ["封面", "编号", "名称", "成员", "操作"]);
assert.match(mainProjectRowsSource, /renderProjectCover\s*\(\s*project\s*\)/);
assert.match(mainProjectRowsSource, /renderProjectMembers\s*\(\s*project\.members/);
assert.match(mainProjectRowsSource, /state\.user\?\.company_role\s*===\s*["']admin["']/);
assert.match(mainProjectRowsSource, /data-delete-project="\$\{project\.id\}"/);
assert.match(mainProjectRowsSource, /emptyRow\(5,/);
assert.doesNotMatch(html, />\s*报表\s*<\/button>/);
assert.match(html, /data-project-scope=["']all["'][^>]*>[\s\S]*?全部项目/);
assert.match(html, /data-project-scope=["']participating["'][^>]*>[\s\S]*?我参与的/);
assert.match(html, /id=["']projectDeleteModal["']/);
assert.match(appJs, /scope=participating/);
assert.match(appJs, /method:\s*["']DELETE["']/);
```

- [ ] **Step 2: Run the frontend test and verify RED**

```powershell
node --test frontend\tests\ui-design-system.test.mjs
```

Expected: FAIL on the report item, old headers, missing render helpers, and missing delete modal.

### Task 4: Implement navigation and the five-column project list

**Files:**
- Modify: `frontend/index.html`
- Modify: `frontend/app.js`
- Modify: `frontend/styles-ui-system.css`
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Replace report navigation with scope buttons**

```html
<button class="menu-item active" data-project-scope="all" type="button">
  <span class="menu-icon blue"></span>全部项目
</button>
<button class="menu-item" data-project-scope="participating" type="button">
  <span class="menu-icon cyan"></span>我参与的
</button>
```

Remove the project-side `data-view="reports"` button.

- [ ] **Step 2: Change the project table headers**

```html
<th class="project-cover-column">封面</th>
<th>编号</th>
<th>名称</th>
<th>成员</th>
<th>操作</th>
```

- [ ] **Step 3: Add scope state, events, and request query**

Add state:

```js
projectScope: "all",
projectPendingDeleteID: 0,
```

Add navigation behavior:

```js
$$('[data-project-scope]').forEach((button) => {
  button.addEventListener('click', async () => {
    state.projectScope = button.dataset.projectScope;
    setView('projects');
    renderProjectScopeNavigation();
    await loadProjects();
  });
});

function renderProjectScopeNavigation() {
  $$('[data-project-scope]').forEach((button) => {
    button.classList.toggle('active', button.dataset.projectScope === state.projectScope);
  });
}
```

Change `loadProjects`:

```js
const query = state.projectScope === "participating" ? "?scope=participating" : "";
const result = await api(`/api/v1/projects${query}`);
```

- [ ] **Step 4: Add cover and member helpers**

```js
function memberInitial(name) {
  const normalized = String(name || "成员").trim();
  return escapeHTML(normalized.slice(0, 1).toUpperCase());
}

function renderProjectCover(project) {
  if (project.image_data) {
    return `<img class="project-cover-image" src="${escapeHTML(project.image_data)}" alt="${escapeHTML(project.name)}封面" />`;
  }
  return `<span class="project-cover-placeholder" aria-label="${escapeHTML(project.name)}默认封面">项</span>`;
}

function renderProjectMembers(members = [], memberCount = members.length) {
  const visible = members.slice(0, 2).map((member) => `
    <span class="project-member-avatar" title="${escapeHTML(member.display_name)}"
      aria-label="${escapeHTML(member.display_name)}">${memberInitial(member.display_name)}</span>
  `).join("");
  return `<div class="project-member-stack">${visible}<span class="project-member-total">共${memberCount}</span></div>`;
}
```

- [ ] **Step 5: Render the five cells and administrator action**

```js
<tr>
  <td>${renderProjectCover(project)}</td>
  <td>${escapeHTML(project.code)}</td>
  <td>${escapeHTML(project.name)}</td>
  <td>${renderProjectMembers(project.members, project.member_count)}</td>
  <td>
    <div class="table-actions">
      <button class="link-button" type="button" data-edit-project="${project.id}">编辑</button>
      ${state.user?.company_role === "admin" ? `<button class="link-button danger-link" type="button" data-delete-project="${project.id}">删除</button>` : ""}
    </div>
  </td>
</tr>
```

Use `emptyRow(5, "暂无项目")`.

- [ ] **Step 6: Add visual styles**

```css
body.ui-a-theme .project-cover-column { width: 76px; }
body.ui-a-theme .project-cover-image,
body.ui-a-theme .project-cover-placeholder {
  width: 40px;
  height: 40px;
  border-radius: 10px;
  object-fit: cover;
}
body.ui-a-theme .project-member-stack { display: flex; align-items: center; min-width: 112px; }
body.ui-a-theme .project-member-avatar {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  margin-left: -7px;
  border: 2px solid #fff;
  border-radius: 50%;
}
body.ui-a-theme .project-member-avatar:first-child { margin-left: 0; }
body.ui-a-theme .project-member-total { margin-left: 8px; color: var(--app-text-muted); }
body.ui-a-theme .danger-link { color: #dc2626; }
```

Use existing A-theme tokens for backgrounds and borders.

### Task 5: Implement the project deletion confirmation flow

**Files:**
- Modify: `frontend/index.html`
- Modify: `frontend/app.js`
- Modify: `frontend/styles-ui-system.css`
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Add the confirmation modal**

```html
<div id="projectDeleteModal" class="modal-overlay" hidden>
  <div class="modal-box project-delete-modal-box" role="dialog" aria-modal="true" aria-labelledby="projectDeleteModalTitle">
    <div class="modal-head project-delete-modal-head">
      <div>
        <h3 id="projectDeleteModalTitle">删除项目</h3>
        <p>删除后项目将从所有列表中移除。</p>
      </div>
      <button type="button" class="modal-close" data-modal-close="projectDeleteModal" aria-label="关闭删除项目弹窗">×</button>
    </div>
    <div class="modal-body project-delete-modal-body">
      <p>确认删除项目“<strong id="projectDeleteName"></strong>”吗？关联数据将保留，但无法在页面直接恢复。</p>
    </div>
    <div class="modal-foot project-delete-modal-foot">
      <button type="button" class="modal-btn-cancel" data-modal-close="projectDeleteModal">取消</button>
      <button id="projectDeleteConfirmButton" type="button" class="modal-btn-danger">确认删除</button>
    </div>
  </div>
</div>
```

- [ ] **Step 2: Register modal elements and bind delete buttons**

```js
$$('[data-delete-project]', elements.projectRows).forEach((button) => {
  button.addEventListener('click', () => openProjectDeleteModal(Number(button.dataset.deleteProject)));
});

function openProjectDeleteModal(projectID) {
  if (state.user?.company_role !== 'admin') return;
  const project = state.projects.find((item) => item.id === projectID);
  if (!project) return;
  state.projectPendingDeleteID = projectID;
  elements.projectDeleteName.textContent = project.name;
  elements.projectDeleteModal.hidden = false;
}
```

- [ ] **Step 3: Perform deletion and refresh**

```js
on(elements.projectDeleteConfirmButton, 'click', async () => {
  const projectID = state.projectPendingDeleteID;
  if (!projectID || state.user?.company_role !== 'admin') return;
  elements.projectDeleteConfirmButton.disabled = true;
  try {
    await api(`/api/v1/projects/${projectID}`, { method: 'DELETE' });
    elements.projectDeleteModal.hidden = true;
    state.projectPendingDeleteID = 0;
    await loadProjects();
    if (state.projects.length > 0) await refreshProjectWork();
    writeLog('项目已删除');
  } finally {
    elements.projectDeleteConfirmButton.disabled = false;
  }
});
```

- [ ] **Step 4: Style the danger action**

```css
body.ui-a-theme .modal-btn-danger {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 120px;
  height: 42px;
  border: 1px solid #dc2626;
  border-radius: 8px;
  background: #dc2626;
  color: #fff;
  font-weight: 700;
}
body.ui-a-theme .project-delete-modal-foot {
  align-items: center;
  justify-content: center;
}
```

- [ ] **Step 5: Run the focused frontend test and verify GREEN**

```powershell
node --test frontend\tests\ui-design-system.test.mjs
```

Expected: all tests in the file PASS.

### Task 6: Full verification and local preview acceptance

**Files:**
- Verify: `backend/...`
- Verify: `frontend/...`

- [ ] **Step 1: Format and syntax-check**

From `backend`:

```powershell
gofmt -w internal\app\app.go internal\app\app_test.go internal\store\interface.go internal\store\memory.go internal\store\mysql_cli.go internal\store\mysql_cli_test.go
node --check ..\frontend\app.js
```

Expected: exit code 0.

- [ ] **Step 2: Run full backend and frontend suites**

```powershell
go test ./...
node --test ..\frontend\tests\*.test.mjs
```

Expected: all packages and tests PASS with zero failures.

- [ ] **Step 3: Rebuild and restart the preview**

Build `backend/.cache/project-preview.exe`, stop only the process listening on port 8080, and start the new executable from `backend` in hidden mode. Confirm `GET http://localhost:8080/api/v1/health` returns HTTP 200.

- [ ] **Step 4: Verify the browser without deleting existing data**

1. Confirm “全部项目”“我参与的” appear and “报表” is absent.
2. Confirm headers are `封面｜编号｜名称｜成员｜操作`.
3. Confirm the seeded project shows a cover placeholder and a member stack ending in `共1`.
4. Confirm seeded administrator “我参与的” is empty.
5. Create temporary project `删除验收临时项目` / `DELETE-VERIFY`; confirm it appears under “我参与的”.
6. Open its delete modal, cancel once, reopen, then confirm deletion.
7. Confirm the temporary project disappears and the seeded project remains.
8. Log in as Alice and confirm no delete button; verify Alice's DELETE API call returns `403`.
9. Confirm editing the seeded project still opens the edit modal.

- [ ] **Step 5: Clean generated test cache only**

Resolve `backend/.gocache`, verify its absolute path is inside the workspace, then remove only that generated directory. Keep the running preview executable.

No Git staging, commit, branch, or worktree step is included because this desktop project is intentionally outside a code repository.
