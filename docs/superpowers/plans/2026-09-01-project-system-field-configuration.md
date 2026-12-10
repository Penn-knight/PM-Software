# Project System Field Configuration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add project-scoped, permission-controlled task and defect system-field option configuration, including the requested eye/settings row layout and adjacent option editor.

**Architecture:** Add a versioned backend configuration document keyed by project, target, and field key, with built-in defaults and stable option IDs. Keep persistence and validation in the store layer, expose GET/PATCH project endpoints, and normalize the response into one frontend registry consumed by all task and defect option surfaces. Render one shared secondary editor from the existing field-configuration menus and preserve the current custom-field API by delegating custom-field saves to its existing mutation path.

**Tech Stack:** Go 1.26 standard library HTTP service, in-memory and MySQL CLI stores, MySQL JSON columns, vanilla JavaScript ES modules, HTML/CSS, Node test runner.

---

Run every `go test` command with working directory `backend/`. Run every `node --test` and `git` command from the repository root.

## File Map

- Create `backend/internal/domain/project_field_configuration.go`: canonical configuration and option domain types.
- Create `backend/internal/store/project_field_configuration.go`: defaults, normalization, permission-independent validation, and store input types.
- Create `backend/internal/store/project_field_configuration_memory.go`: in-memory list/update/usage behavior.
- Create `backend/internal/store/project_field_configuration_test.go`: memory store, permission, deletion, semantics, and dynamic-value tests.
- Create `backend/internal/store/project_field_configuration_mysql.go`: MySQL list/update SQL and row decoding.
- Create `backend/internal/store/project_field_configuration_mysql_test.go`: SQL ordering, permission, version, and usage guards.
- Modify `backend/internal/domain/models.go`: no field-config types; keep this file unchanged unless gofmt requires an import adjustment.
- Modify `backend/internal/store/interface.go`: add field-configuration methods.
- Modify `backend/internal/store/memory.go`: add the configuration map, initialize it, and call dynamic validation from task/bug mutations.
- Modify `backend/internal/store/mysql_cli.go`: call dynamic validation from task/bug mutations; keep configuration SQL in the new focused file.
- Modify `backend/migrations/001_initial_schema.sql`: create `project_field_configurations`.
- Modify `backend/internal/database/mysql_cli_test.go`: require the new table in migration verification.
- Modify `backend/internal/app/app.go`: route and handle field-configuration GET/PATCH.
- Modify `backend/internal/app/app_test.go`: HTTP permission, validation, conflict, isolation, and dynamic-value coverage.
- Modify `backend/internal/docs/openapi.go`: document routes and schemas.
- Modify `backend/internal/docs/openapi_test.go`: lock the published contract.
- Create `frontend/project-field-configuration.js`: defaults, normalization, permission helper, option lookup, active/historical resolution, and draft helpers.
- Create `frontend/tests/project-field-configuration.test.mjs`: pure module tests.
- Modify `frontend/index.html`: shared editor markup, role label, and cache tokens.
- Modify `frontend/app.js`: project-owned loading/saving, row settings buttons, editor controller, task/bug registry consumers, and role label.
- Modify `frontend/styles-ui-system.css`: trailing eye/settings group and responsive secondary panel.
- Modify `frontend/tests/ui-design-system.test.mjs`: integration, markup, CSS, lifecycle, consumer, and cache assertions.

## Task 1: Domain Contract and Default Registry

**Files:**
- Create: `backend/internal/domain/project_field_configuration.go`
- Create: `backend/internal/store/project_field_configuration.go`
- Test: `backend/internal/store/project_field_configuration_test.go`

- [ ] **Step 1: Write the failing default-registry and normalization tests**

```go
func TestProjectFieldConfigurationDefaultsAreTargetScopedAndStable(t *testing.T) {
	configs := store.DefaultProjectFieldConfigurations(7)
	want := map[string][]string{
		"task/status":   {"new", "in_progress", "fixed", "verified", "done", "reopened", "rejected", "deferred"},
		"task/priority": {"P0", "P1", "P2", "P3", "P4"},
		"bug/type":      {"功能", "界面", "性能", "安全", "兼容", "协议", "弱网", "接口", "SDK"},
		"bug/severity":  {"blocker", "critical", "major", "minor", "suggestion"},
		"bug/reproducible": {"true", "false"},
		"bug/priority":  {"P0", "P1", "P2", "P3"},
		"bug/platforms": {"iOS", "Android", "PC"},
		"bug/status":    {"new", "assigned", "in_progress", "fixed", "ready_for_test", "verified", "closed", "reopened", "rejected", "deferred"},
	}
	for key, ids := range want {
		parts := strings.Split(key, "/")
		configuration := mustProjectFieldConfiguration(t, configs, parts[0], parts[1])
		if got := projectFieldOptionIDs(configuration.Options); !reflect.DeepEqual(got, ids) {
			t.Fatalf("%s option ids = %v, want %v", key, got, ids)
		}
	}
}

func TestNormalizeProjectFieldConfigurationRejectsDuplicateLabelsAndUnsafeColors(t *testing.T) {
	input := store.UpdateProjectFieldConfigurationInput{ExpectedVersion: 1, Options: []domain.ProjectFieldOption{
		{ID: "P0", Label: "High", Color: "red", Position: 0, Active: true, BuiltIn: true},
		{ID: "custom-1", Label: " High ", Color: "url(javascript:1)", Position: 1, Active: true},
	}}
	if _, err := store.NormalizeProjectFieldConfigurationUpdate("task", "priority", input); !errors.Is(err, store.ErrInvalidState) {
		t.Fatalf("error = %v, want invalid state", err)
	}
}

func mustProjectFieldConfiguration(t *testing.T, configurations []domain.ProjectFieldConfiguration, target, fieldKey string) domain.ProjectFieldConfiguration {
	t.Helper()
	for _, configuration := range configurations {
		if configuration.Target == target && configuration.FieldKey == fieldKey { return configuration }
	}
	t.Fatalf("missing configuration %s/%s", target, fieldKey)
	return domain.ProjectFieldConfiguration{}
}

func mustProjectFieldOption(t *testing.T, options []domain.ProjectFieldOption, optionID string) domain.ProjectFieldOption {
	t.Helper()
	for _, option := range options { if option.ID == optionID { return option } }
	t.Fatalf("missing option %s", optionID)
	return domain.ProjectFieldOption{}
}

func projectFieldOptionIDs(options []domain.ProjectFieldOption) []string {
	ids := make([]string, 0, len(options))
	for _, option := range options { ids = append(ids, option.ID) }
	return ids
}

func containsProjectFieldOption(configuration domain.ProjectFieldConfiguration, optionID string) bool {
	for _, option := range configuration.Options { if option.ID == optionID { return true } }
	return false
}
```

- [ ] **Step 2: Run the tests and verify RED**

Run: `go test ./internal/store -run 'TestProjectFieldConfigurationDefaults|TestNormalizeProjectFieldConfiguration' -count=1`

Expected: compilation fails because the project field configuration types and functions do not exist.

- [ ] **Step 3: Add the domain types**

```go
package domain

import "time"

type ProjectFieldOption struct {
	ID       string `json:"id"`
	Label    string `json:"label"`
	Color    string `json:"color"`
	Position int    `json:"position"`
	Active   bool   `json:"active"`
	Semantic string `json:"semantic,omitempty"`
	BuiltIn  bool   `json:"built_in"`
}

type ProjectFieldConfiguration struct {
	ProjectID int64                `json:"project_id"`
	Target    string               `json:"target"`
	FieldKey  string               `json:"field_key"`
	FieldType string               `json:"field_type"`
	Version   int64                `json:"version"`
	Options   []ProjectFieldOption `json:"options"`
	UpdatedBy int64                `json:"updated_by,omitempty"`
	CreatedAt time.Time            `json:"created_at,omitempty"`
	UpdatedAt time.Time            `json:"updated_at,omitempty"`
}
```

- [ ] **Step 4: Add exact defaults and normalization**

In `backend/internal/store/project_field_configuration.go`, define:

```go
var ErrVersionConflict = errors.New("version conflict")

type ProjectFieldVersionConflict struct {
	Current domain.ProjectFieldConfiguration
}

func (conflict ProjectFieldVersionConflict) Error() string { return ErrVersionConflict.Error() }
func (conflict ProjectFieldVersionConflict) Unwrap() error { return ErrVersionConflict }

type UpdateProjectFieldConfigurationInput struct {
	ExpectedVersion int64                       `json:"expected_version"`
	Options         []domain.ProjectFieldOption `json:"options"`
}

var projectFieldColorTokens = map[string]bool{
	"red": true, "orange": true, "yellow": true, "green": true,
	"teal": true, "blue": true, "indigo": true, "purple": true,
	"pink": true, "gray": true,
}

func ProjectFieldConfigurationKey(target, fieldKey string) string {
	return target + "/" + fieldKey
}

func DefaultProjectFieldConfigurations(projectID int64) []domain.ProjectFieldConfiguration {
	return cloneProjectFieldConfigurations([]domain.ProjectFieldConfiguration{
		defaultTaskStatusConfiguration(projectID),
		defaultTaskPriorityConfiguration(projectID),
		defaultBugTypeConfiguration(projectID),
		defaultBugSeverityConfiguration(projectID),
		defaultBugReproducibleConfiguration(projectID),
		defaultBugPriorityConfiguration(projectID),
		defaultBugPlatformsConfiguration(projectID),
		defaultBugStatusConfiguration(projectID),
	})
}
```

Each default constructor must reproduce the current frontend IDs, Chinese labels, tones, order, and status semantics. `NormalizeProjectFieldConfigurationUpdate` must trim labels, enforce 1–100 options, unique IDs and case-folded labels, 128-rune limits, known colors, consecutive positions, at least one active option, immutable built-in IDs, and required status semantics. Reproducible options remain the two protected boolean IDs and support rename/recolor/reorder but not additional IDs.

New option drafts may send an empty ID. Before normalization, the store assigns `custom-` plus 16 cryptographically random bytes encoded as lowercase hex. Client-supplied non-empty IDs must already exist in the canonical document, preventing collisions with built-ins or another administrator's addition.

- [ ] **Step 5: Run tests and commit**

Run: `go test ./internal/store -run 'TestProjectFieldConfigurationDefaults|TestNormalizeProjectFieldConfiguration' -count=1`

Expected: PASS.

```bash
git add backend/internal/domain/project_field_configuration.go backend/internal/store/project_field_configuration.go backend/internal/store/project_field_configuration_test.go
git commit -m "feat: define project field configurations"
```

## Task 2: Memory Store, Permissions, Versioning, and Safe Deletion

**Files:**
- Modify: `backend/internal/store/interface.go`
- Modify: `backend/internal/store/memory.go`
- Create: `backend/internal/store/project_field_configuration_memory.go`
- Modify: `backend/internal/store/project_field_configuration_test.go`

- [ ] **Step 1: Write failing memory-store behavior tests**

```go
func TestMemoryProjectFieldConfigurationPermissionVersionAndIsolation(t *testing.T) {
	subject := store.NewMemoryStore()
	admin := mustAuthenticate(t, subject, "admin", "admin123")
	owner := mustAuthenticate(t, subject, "alice", "alice123")
	projectAdmin := mustAuthenticate(t, subject, "bob", "bob123")
	if _, err := subject.AddProjectMember(store.AddProjectMemberInput{ProjectID: 1, UserID: projectAdmin.ID, Role: domain.ProjectRoleProduct}); err != nil {
		t.Fatal(err)
	}

	defaults, err := subject.ListProjectFieldConfigurations(1, owner)
	if err != nil || len(defaults) != 8 {
		t.Fatalf("defaults = (%v, %v)", defaults, err)
	}
	priority := mustProjectFieldConfiguration(t, defaults, "task", "priority")
	priority.Options = append(priority.Options, domain.ProjectFieldOption{ID: "", Label: "马上处理", Color: "pink", Position: len(priority.Options), Active: true})

	updated, err := subject.UpdateProjectFieldConfiguration(1, "task", "priority", store.UpdateProjectFieldConfigurationInput{ExpectedVersion: priority.Version, Options: priority.Options}, projectAdmin)
	if err != nil || updated.Version != priority.Version+1 {
		t.Fatalf("project-admin update = (%+v, %v)", updated, err)
	}
	createdID := updated.Options[len(updated.Options)-1].ID
	if !strings.HasPrefix(createdID, "custom-") { t.Fatalf("server-generated id = %q", createdID) }
	if _, err := subject.UpdateProjectFieldConfiguration(1, "task", "priority", store.UpdateProjectFieldConfigurationInput{ExpectedVersion: priority.Version, Options: priority.Options}, admin); !errors.Is(err, store.ErrVersionConflict) {
		t.Fatalf("stale update error = %v", err)
	}
	projectTwo, _ := subject.ListProjectFieldConfigurations(2, admin)
	if containsProjectFieldOption(mustProjectFieldConfiguration(t, projectTwo, "task", "priority"), createdID) {
		t.Fatal("project two inherited project one's custom option")
	}
}

func TestMemoryReferencedOptionDeactivationAndLastActiveGuard(t *testing.T) {
	subject := store.NewMemoryStore()
	owner := mustAuthenticate(t, subject, "alice", "alice123")
	listed, err := subject.ListProjectFieldConfigurations(1, owner)
	if err != nil { t.Fatal(err) }
	priority := mustProjectFieldConfiguration(t, listed, "task", "priority")
	priority.Options = append(priority.Options, domain.ProjectFieldOption{ID: "", Label: "马上处理", Color: "pink", Position: len(priority.Options), Active: true})
	saved, err := subject.UpdateProjectFieldConfiguration(1, "task", "priority", store.UpdateProjectFieldConfigurationInput{ExpectedVersion: priority.Version, Options: priority.Options}, owner)
	if err != nil { t.Fatal(err) }
	customID := saved.Options[len(saved.Options)-1].ID
	if _, err := subject.CreateTask(store.CreateTaskInput{ProjectID: 1, Title: "uses custom priority", Priority: customID}, owner); err != nil { t.Fatal(err) }
	withoutCustom := append([]domain.ProjectFieldOption(nil), saved.Options[:len(saved.Options)-1]...)
	canonical, err := subject.UpdateProjectFieldConfiguration(1, "task", "priority", store.UpdateProjectFieldConfigurationInput{ExpectedVersion: saved.Version, Options: withoutCustom}, owner)
	if err != nil { t.Fatal(err) }
	removed := mustProjectFieldOption(t, canonical.Options, customID)
	if removed.Active { t.Fatal("referenced option remained active") }
	allInactive := append([]domain.ProjectFieldOption(nil), canonical.Options...)
	for index := range allInactive { allInactive[index].Active = false }
	if _, err := subject.UpdateProjectFieldConfiguration(1, "task", "priority", store.UpdateProjectFieldConfigurationInput{ExpectedVersion: canonical.Version, Options: allInactive}, owner); !errors.Is(err, store.ErrInvalidState) {
		t.Fatalf("all-inactive error = %v, want invalid state", err)
	}
}
```

Also add a table test proving admin, owner, and product can update while developer, tester, observer, guest, and outsider receive `ErrUnauthorized`; all ordinary project members may list.

- [ ] **Step 2: Run the tests and verify RED**

Run: `go test ./internal/store -run 'TestMemoryProjectFieldConfiguration' -count=1`

Expected: compilation fails because the Store methods and MemoryStore state do not exist.

- [ ] **Step 3: Extend the Store interface and MemoryStore state**

Add to `Store`:

```go
ListProjectFieldConfigurations(projectID int64, actor domain.User) ([]domain.ProjectFieldConfiguration, error)
UpdateProjectFieldConfiguration(projectID int64, target, fieldKey string, input UpdateProjectFieldConfigurationInput, actor domain.User) (domain.ProjectFieldConfiguration, error)
```

Add to `MemoryStore` and its constructor:

```go
projectFieldConfigurations map[string]domain.ProjectFieldConfiguration

projectFieldConfigurations: make(map[string]domain.ProjectFieldConfiguration),
```

Use a storage key containing project ID, target, and field key so different projects and targets cannot collide.

- [ ] **Step 4: Implement memory list/update and usage protection**

`project_field_configuration_memory.go` must:

```go
func canManageProjectFieldConfigurationLocked(store *MemoryStore, actor domain.User, projectID int64) bool {
	if actor.CompanyRole == domain.CompanyRoleAdmin { return true }
	role := store.projectRoleLocked(projectID, actor.ID)
	return role == domain.ProjectRoleOwner || role == domain.ProjectRoleProduct
}
```

`ListProjectFieldConfigurations` verifies project visibility, merges saved documents over defaults, and returns deep copies. `UpdateProjectFieldConfiguration` locks the store, checks the permission predicate, normalizes the full option list, compares `ExpectedVersion`, converts removed referenced options to inactive options, rejects removal of the last active option, increments the version, stamps the actor/time, and returns a deep copy.

On a stale version, return `ProjectFieldVersionConflict{Current: canonical}` so the HTTP layer can return the latest document without a second unlocked read.

Usage detection must inspect:

- `Task.Status` and `Task.Priority` for target `task`;
- `Bug.Type`, `Bug.Severity`, `Bug.Priority`, `Bug.Status`, `Bug.Platforms`, and `Bug.IsReproducible` for target `bug`.

- [ ] **Step 5: Run tests and commit**

Run: `go test ./internal/store -run 'TestMemoryProjectFieldConfiguration' -count=1`

Expected: PASS.

```bash
git add backend/internal/store/interface.go backend/internal/store/memory.go backend/internal/store/project_field_configuration_memory.go backend/internal/store/project_field_configuration_test.go
git commit -m "feat: persist project field settings in memory"
```

## Task 3: MySQL Schema and Store Parity

**Files:**
- Modify: `backend/migrations/001_initial_schema.sql`
- Modify: `backend/internal/database/mysql_cli_test.go`
- Create: `backend/internal/store/project_field_configuration_mysql.go`
- Create: `backend/internal/store/project_field_configuration_mysql_test.go`

- [ ] **Step 1: Write failing migration and SQL-builder tests**

```go
func TestInitialSchemaCreatesProjectFieldConfigurations(t *testing.T) {
	schema := readInitialSchema(t)
	for _, fragment := range []string{
		"CREATE TABLE IF NOT EXISTS project_field_configurations",
		"UNIQUE KEY uniq_project_field_configuration",
		"options JSON NOT NULL",
		"version BIGINT NOT NULL DEFAULT 1",
	} {
		if !strings.Contains(schema, fragment) { t.Fatalf("schema missing %q", fragment) }
	}
}

func TestBuildUpdateProjectFieldConfigurationSQLLocksPermissionVersionAndUsage(t *testing.T) {
	input := validTaskPriorityConfigurationUpdate()
	sql, err := buildUpdateProjectFieldConfigurationSQL(3, "task", "priority", input, domain.User{ID: 9})
	if err != nil { t.Fatal(err) }
	assertSQLOrdered(t, sql,
		"START TRANSACTION",
		"FROM projects",
		"FROM project_members",
		"FOR UPDATE",
		"expected_version",
		"FROM tasks",
		"INSERT INTO project_field_configurations",
		"ON DUPLICATE KEY UPDATE",
		"COMMIT",
	)
}
```

- [ ] **Step 2: Run tests and verify RED**

Run: `go test ./internal/database ./internal/store -run 'ProjectFieldConfiguration' -count=1`

Expected: tests fail because the table and MySQL methods are absent.

- [ ] **Step 3: Add the migration table**

```sql
CREATE TABLE IF NOT EXISTS project_field_configurations (
  id BIGINT PRIMARY KEY AUTO_INCREMENT,
  project_id BIGINT NOT NULL,
  target VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  field_key VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  field_type VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  options JSON NOT NULL,
  version BIGINT NOT NULL DEFAULT 1,
  updated_by BIGINT NOT NULL DEFAULT 0,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uniq_project_field_configuration (project_id, target, field_key),
  INDEX idx_project_field_configurations_project (project_id),
  CONSTRAINT chk_project_field_configuration_target CHECK (target IN ('task', 'bug'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
```

- [ ] **Step 4: Implement MySQL list/update parity**

The new MySQL file must define:

```go
func (store *MySQLCLIStore) ListProjectFieldConfigurations(projectID int64, actor domain.User) ([]domain.ProjectFieldConfiguration, error)
func (store *MySQLCLIStore) UpdateProjectFieldConfiguration(projectID int64, target, fieldKey string, input UpdateProjectFieldConfigurationInput, actor domain.User) (domain.ProjectFieldConfiguration, error)
func buildListProjectFieldConfigurationsSQL(projectID int64, actor domain.User) string
func buildUpdateProjectFieldConfigurationSQL(projectID int64, target, fieldKey string, input UpdateProjectFieldConfigurationInput, actor domain.User) (string, error)
func projectFieldConfigurationFromRow(row map[string]string) (domain.ProjectFieldConfiguration, error)
```

The update transaction must lock the project, membership, existing configuration, and relevant task/bug rows before deciding whether removed options are unused or must be retained inactive. Its permission SQL accepts company admin, `owner`, or `product`. The final guard must compare the existing/default version to `expected_version`; a mismatch maps to `ErrVersionConflict`. Decode the JSON options with strict normalization and merge absent database rows with defaults on list.

- [ ] **Step 5: Run tests and commit**

Run: `go test ./internal/database ./internal/store -run 'ProjectFieldConfiguration' -count=1`

Expected: PASS.

```bash
git add backend/migrations/001_initial_schema.sql backend/internal/database/mysql_cli_test.go backend/internal/store/project_field_configuration_mysql.go backend/internal/store/project_field_configuration_mysql_test.go
git commit -m "feat: persist project field settings in mysql"
```

## Task 4: HTTP API, Strict JSON, OpenAPI, and Role Permission

**Files:**
- Modify: `backend/internal/app/app.go`
- Modify: `backend/internal/app/app_test.go`
- Modify: `backend/internal/docs/openapi.go`
- Modify: `backend/internal/docs/openapi_test.go`

- [ ] **Step 1: Write failing HTTP contract tests**

```go
func TestProjectFieldConfigurationHTTPPermissionsAndConflicts(t *testing.T) {
	server := app.NewTestServer()
	owner := login(t, server, "alice", "alice123")
	admin := login(t, server, "admin", "admin123")
	projectAdmin := login(t, server, "bob", "bob123")
	postJSON(t, server, "/api/v1/projects/1/members", map[string]any{"user_id": 3, "role": domain.ProjectRoleProduct}, owner)

	listed := getJSON(t, server, "/api/v1/projects/1/field-configurations", projectAdmin)
	priority := findHTTPFieldConfiguration(t, listed, "task", "priority")
	options := priority["options"].([]any)
	options = append(options, map[string]any{"id": "", "label": "马上处理", "color": "pink", "position": len(options), "active": true})

	updated := patchJSON(t, server, "/api/v1/projects/1/field-configurations/task/priority", map[string]any{"expected_version": priority["version"], "options": options}, projectAdmin)
	canonical := updated["field_configuration"].(map[string]any)
	if canonical["version"] == priority["version"] { t.Fatal("version did not advance") }
	createdOptions := canonical["options"].([]any)
	if id := createdOptions[len(createdOptions)-1].(map[string]any)["id"].(string); !strings.HasPrefix(id, "custom-") { t.Fatalf("generated option id = %q", id) }

	stale := request(t, server, http.MethodPatch, "/api/v1/projects/1/field-configurations/task/priority", map[string]any{"expected_version": priority["version"], "options": options}, admin)
	if stale.Code != http.StatusConflict { t.Fatalf("stale status = %d", stale.Code) }
}
```

Add table cases for company admin, owner, product success; developer/tester/observer/guest/outsider 403; malformed target/key and unknown JSON 400; unsupported method 405; missing project 404; ordinary member GET success.

- [ ] **Step 2: Run tests and verify RED**

Run: `go test ./internal/app ./internal/docs -run 'ProjectFieldConfiguration' -count=1`

Expected: 404 and missing OpenAPI schemas.

- [ ] **Step 3: Add routes and handlers**

In `projectResource`, add exact routes before generic project children:

```go
if len(parts) == 2 && parts[1] == "field-configurations" {
	app.projectFieldConfigurations(w, r, projectID)
	return
}
if len(parts) == 4 && parts[1] == "field-configurations" {
	app.projectFieldConfigurationResource(w, r, projectID, parts[2], parts[3])
	return
}
```

The collection handler supports GET only. The item handler supports PATCH only, calls `decodeJSON` with unknown-field/trailing-data rejection, calls the store method, and returns `{"field_configuration": canonical}`. When `errors.As` extracts `ProjectFieldVersionConflict`, return HTTP 409 with `{"error":"version conflict","field_configuration": conflict.Current}`. Extend `writeStoreError` with a fallback conflict mapping while retaining current 400/403/404 behavior.

- [ ] **Step 4: Publish OpenAPI schemas**

Add `ProjectFieldOption`, `ProjectFieldConfiguration`, `ProjectFieldConfigurationListEnvelope`, and `UpdateProjectFieldConfigurationRequest` schemas. Publish the collection GET and item PATCH paths with 200/400/401/403/404/409 responses and exact path parameters.

- [ ] **Step 5: Run tests and commit**

Run: `go test ./internal/app ./internal/docs -run 'ProjectFieldConfiguration' -count=1`

Expected: PASS.

```bash
git add backend/internal/app/app.go backend/internal/app/app_test.go backend/internal/docs/openapi.go backend/internal/docs/openapi_test.go
git commit -m "feat: expose project field settings api"
```

## Task 5: Enforce Dynamic Values in Task and Bug Mutations

**Files:**
- Modify: `backend/internal/store/project_field_configuration.go`
- Modify: `backend/internal/store/project_field_configuration_memory.go`
- Modify: `backend/internal/store/project_field_configuration_mysql.go`
- Modify: `backend/internal/store/memory.go`
- Modify: `backend/internal/store/mysql_cli.go`
- Modify: `backend/internal/store/project_field_configuration_test.go`
- Modify: `backend/internal/store/project_field_configuration_mysql_test.go`
- Modify: `backend/internal/app/app_test.go`

- [ ] **Step 1: Write failing dynamic-value and workflow tests**

```go
func TestConfiguredValuesDriveTaskAndBugMutations(t *testing.T) {
	subject := store.NewMemoryStore()
	owner := mustAuthenticate(t, subject, "alice", "alice123")
	taskConfiguration := addProjectFieldOption(t, subject, owner, 1, "task", "priority", domain.ProjectFieldOption{Label: "马上处理", Color: "pink", Active: true})
	bugConfiguration := addProjectFieldOption(t, subject, owner, 1, "bug", "severity", domain.ProjectFieldOption{Label: "外观", Color: "purple", Active: true})
	taskOptionID := taskConfiguration.Options[len(taskConfiguration.Options)-1].ID
	bugOptionID := bugConfiguration.Options[len(bugConfiguration.Options)-1].ID

	task, err := subject.CreateTask(store.CreateTaskInput{ProjectID: 1, Title: "dynamic task", Priority: taskOptionID}, owner)
	if err != nil || task.Priority != taskOptionID { t.Fatalf("task = (%+v, %v)", task, err) }
	bug, err := subject.CreateBug(store.CreateBugInput{ProjectID: 1, Title: "dynamic bug", Severity: bugOptionID}, owner)
	if err != nil || bug.Severity != bugOptionID { t.Fatalf("bug = (%+v, %v)", bug, err) }
}

func TestInactiveValuesRemainHistoricalButCannotBeNewSelections(t *testing.T) {
	subject := store.NewMemoryStore()
	owner := mustAuthenticate(t, subject, "alice", "alice123")
	configuration := addProjectFieldOption(t, subject, owner, 1, "task", "priority", domain.ProjectFieldOption{Label: "Legacy", Color: "gray", Active: true})
	legacyID := configuration.Options[len(configuration.Options)-1].ID
	existing, err := subject.CreateTask(store.CreateTaskInput{ProjectID: 1, Title: "historical", Priority: legacyID}, owner)
	if err != nil { t.Fatal(err) }
	setProjectFieldOptionActive(t, subject, owner, 1, "task", "priority", legacyID, false)
	if listed := subject.ListTasks(1); listed[0].Priority != existing.Priority { t.Fatalf("historical priority = %q", listed[0].Priority) }
	if _, err := subject.CreateTask(store.CreateTaskInput{ProjectID: 1, Title: "new", Priority: legacyID}, owner); !errors.Is(err, store.ErrInvalidState) {
		t.Fatalf("inactive create error = %v", err)
	}
}

func TestCustomStatusDefaultsToInProgressSemantics(t *testing.T) {
	subject := store.NewMemoryStore()
	owner := mustAuthenticate(t, subject, "alice", "alice123")
	configuration := addProjectFieldOption(t, subject, owner, 1, "task", "status", domain.ProjectFieldOption{Label: "等待供应商", Color: "purple", Semantic: "in_progress", Active: true})
	statusID := configuration.Options[len(configuration.Options)-1].ID
	task, err := subject.CreateTask(store.CreateTaskInput{ProjectID: 1, Title: "workflow"}, owner)
	if err != nil { t.Fatal(err) }
	updated, err := subject.UpdateTaskStatus(task.ID, statusID, owner)
	if err != nil { t.Fatal(err) }
	if updated.CompletedAt != nil || updated.ClosedAt != nil { t.Fatalf("custom in-progress status became terminal: %+v", updated) }
}

func addProjectFieldOption(t *testing.T, subject store.Store, actor domain.User, projectID int64, target, fieldKey string, option domain.ProjectFieldOption) domain.ProjectFieldConfiguration {
	t.Helper()
	listed, err := subject.ListProjectFieldConfigurations(projectID, actor)
	if err != nil { t.Fatal(err) }
	configuration := mustProjectFieldConfiguration(t, listed, target, fieldKey)
	option.Position = len(configuration.Options)
	configuration.Options = append(configuration.Options, option)
	updated, err := subject.UpdateProjectFieldConfiguration(projectID, target, fieldKey, store.UpdateProjectFieldConfigurationInput{ExpectedVersion: configuration.Version, Options: configuration.Options}, actor)
	if err != nil { t.Fatal(err) }
	return updated
}

func setProjectFieldOptionActive(t *testing.T, subject store.Store, actor domain.User, projectID int64, target, fieldKey, optionID string, active bool) domain.ProjectFieldConfiguration {
	t.Helper()
	listed, err := subject.ListProjectFieldConfigurations(projectID, actor)
	if err != nil { t.Fatal(err) }
	configuration := mustProjectFieldConfiguration(t, listed, target, fieldKey)
	for index := range configuration.Options {
		if configuration.Options[index].ID == optionID { configuration.Options[index].Active = active }
	}
	updated, err := subject.UpdateProjectFieldConfiguration(projectID, target, fieldKey, store.UpdateProjectFieldConfigurationInput{ExpectedVersion: configuration.Version, Options: configuration.Options}, actor)
	if err != nil { t.Fatal(err) }
	return updated
}
```

- [ ] **Step 2: Run tests and verify RED**

Run: `go test ./internal/store ./internal/app -run 'ConfiguredValues|InactiveValues|CustomStatus' -count=1`

Expected: existing fixed-enum validators reject the configured IDs.

- [ ] **Step 3: Add shared active-option and semantic resolution**

Define store helpers:

```go
func ResolveProjectFieldOption(configs []domain.ProjectFieldConfiguration, target, fieldKey, optionID string, allowInactive bool) (domain.ProjectFieldOption, bool)
func ValidateProjectFieldValue(configs []domain.ProjectFieldConfiguration, target, fieldKey, optionID string) error
func ProjectFieldStatusSemantic(configs []domain.ProjectFieldConfiguration, target, status string) string
```

Empty values continue to use the current defaults. Existing historical inactive values are accepted only when unchanged on an existing record; new or changed values must be active.

- [ ] **Step 4: Replace fixed validation at every write boundary**

Memory and MySQL code must resolve project configuration before validating:

- task create/update/field update/status update: `task/status`, `task/priority`;
- bug create/update/status update: `bug/type`, `bug/severity`, `bug/priority`, `bug/status`, every `bug/platforms` item;
- `bug/reproducible` remains boolean and validates through its protected true/false options only for label/color display.

Transition and timestamp code must derive terminal behavior from the resolved `semantic` field. Built-in transitions retain their current table. A custom status with `semantic == "in_progress"` may transition from or to any non-terminal active status, but may not bypass the existing verification requirements of protected terminal built-ins.

MySQL builders must query the canonical configuration before constructing mutation SQL and include the active IDs in guarded SQL predicates. Do not trust a frontend label or color in record writes.

- [ ] **Step 5: Run focused and backend-wide tests, then commit**

Run: `go test ./internal/store ./internal/app -run 'ConfiguredValues|InactiveValues|CustomStatus|Priority|BugStatus|TaskStatus' -count=1`

Run: `go test ./...`

Expected: focused tests pass and the backend suite has no new failures.

```bash
git add backend/internal/store/project_field_configuration.go backend/internal/store/project_field_configuration_memory.go backend/internal/store/project_field_configuration_mysql.go backend/internal/store/memory.go backend/internal/store/mysql_cli.go backend/internal/store/project_field_configuration_test.go backend/internal/store/project_field_configuration_mysql_test.go backend/internal/app/app_test.go
git commit -m "feat: validate configured work item values"
```

## Task 6: Frontend Registry, Permission Helper, and Project-owned Loading

**Files:**
- Create: `frontend/project-field-configuration.js`
- Create: `frontend/tests/project-field-configuration.test.mjs`
- Modify: `frontend/app.js`
- Modify: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Write failing pure registry tests**

```js
import test from "node:test";
import assert from "node:assert/strict";
import {
  createProjectFieldConfigurationRegistry,
  canManageProjectFieldConfigurations,
} from "../project-field-configuration.js";

test("registry exposes active choices and resolves inactive historical values", () => {
  const registry = createProjectFieldConfigurationRegistry([{ project_id: 1, target: "task", field_key: "priority", field_type: "single-select", version: 2, options: [
    { id: "P1", label: "High", color: "red", position: 0, active: true, built_in: true },
    { id: "old", label: "Legacy", color: "gray", position: 1, active: false, built_in: false },
  ] }]);
  assert.deepEqual(registry.activeOptions("task", "priority").map(option => option.id), ["P1"]);
  assert.equal(registry.option("task", "priority", "old").label, "Legacy");
});

test("only company admin owner and product can manage field configurations", () => {
  assert.equal(canManageProjectFieldConfigurations({ id: 9, company_role: "admin" }, [], 1), true);
  assert.equal(canManageProjectFieldConfigurations({ id: 2 }, [{ project_id: 1, user_id: 2, role: "owner" }], 1), true);
  assert.equal(canManageProjectFieldConfigurations({ id: 3 }, [{ project_id: 1, user_id: 3, role: "product" }], 1), true);
  assert.equal(canManageProjectFieldConfigurations({ id: 4 }, [{ project_id: 1, user_id: 4, role: "developer" }], 1), false);
});
```

- [ ] **Step 2: Run tests and verify RED**

Run: `node --test frontend/tests/project-field-configuration.test.mjs`

Expected: module-not-found failure.

- [ ] **Step 3: Implement the pure module**

Export:

```js
const keyOf = (target, fieldKey) => `${target}/${fieldKey}`;

export function normalizeProjectFieldConfigurations(input) {
  if (!Array.isArray(input)) return [];
  return input.flatMap((configuration) => {
    if (!configuration || !["task", "bug"].includes(configuration.target) || !configuration.field_key || !Array.isArray(configuration.options)) return [];
    const options = configuration.options
      .filter((option) => option && typeof option.id === "string" && typeof option.label === "string")
      .map((option, position) => ({
        id: option.id,
        label: option.label.trim(),
        color: option.color || "gray",
        position,
        active: option.active !== false,
        semantic: option.semantic || "",
        built_in: option.built_in === true,
      }));
    if (!options.length || new Set(options.map((option) => option.id)).size !== options.length) return [];
    return [{ ...configuration, version: Number(configuration.version) || 1, options }];
  });
}

export function createProjectFieldConfigurationRegistry(configurations) {
  const byKey = new Map(normalizeProjectFieldConfigurations(configurations).map((item) => [keyOf(item.target, item.field_key), item]));
  return {
    configuration: (target, fieldKey) => byKey.get(keyOf(target, fieldKey)) || null,
    option: (target, fieldKey, id) => byKey.get(keyOf(target, fieldKey))?.options.find((option) => option.id === String(id)) || null,
    activeOptions: (target, fieldKey) => (byKey.get(keyOf(target, fieldKey))?.options || []).filter((option) => option.active),
    selectionOptions(target, fieldKey, includeValue = "") {
      const options = byKey.get(keyOf(target, fieldKey))?.options || [];
      return options.filter((option) => option.active || option.id === String(includeValue));
    },
    replace(configuration) {
      const normalized = normalizeProjectFieldConfigurations([configuration])[0];
      if (!normalized) throw new TypeError("无效的字段配置响应");
      byKey.set(keyOf(normalized.target, normalized.field_key), normalized);
      return normalized;
    },
  };
}

export function canManageProjectFieldConfigurations(user, members, projectID) {
  if (user?.company_role === "admin") return true;
  const member = (Array.isArray(members) ? members : []).find((candidate) => Number(candidate.project_id) === Number(projectID) && Number(candidate.user_id) === Number(user?.id));
  return member?.role === "owner" || member?.role === "product";
}

export function createProjectFieldConfigurationDraft(configuration) {
  return configuration ? { ...configuration, options: configuration.options.map((option) => ({ ...option })) } : null;
}

export function normalizeProjectFieldConfigurationDraft(draft) {
  const normalized = normalizeProjectFieldConfigurations([draft])[0];
  if (!normalized || !normalized.options.some((option) => option.active)) throw new TypeError("至少保留一个可用选项");
  const labels = normalized.options.map((option) => option.label.toLocaleLowerCase());
  if (new Set(labels).size !== labels.length) throw new TypeError("选项名称不能重复");
  return normalized;
}
```

Define `DEFAULT_PROJECT_FIELD_CONFIGURATIONS` in the module with the same eight target/key documents and exact option IDs as the backend default registry. The registry merges normalized server documents over those defaults, sorts by `position`, resolves inactive options, excludes inactive values from new choices, and falls back to the defaults when the response is missing or invalid.

- [ ] **Step 4: Load with project-context ownership**

Import the module in `app.js`. Add `projectFieldConfigurationRegistry`, a request sequence, and:

```js
async function loadProjectFieldConfigurations(context = createProjectRequestContext()) {
  const token = ++projectFieldConfigurationRequestSequence;
  const result = await api(`/api/v1/projects/${context.projectID}/field-configurations`);
  if (token !== projectFieldConfigurationRequestSequence || !context.isCurrent()) return false;
  projectFieldConfigurationRegistry = createProjectFieldConfigurationRegistry(result.field_configurations);
  renderTaskFieldConfiguration();
  syncBugColumnMenuFromHeaders();
  renderTasks(state.tasks);
  renderBugs(state.bugs);
  return true;
}
```

Call it during project switching after members are current and before option-dependent renders. Clear it in `clearProjectScopedData`. On failure, retain default registry, disable mutations, and log once without blocking project content.

- [ ] **Step 5: Run tests and commit**

Run: `node --test frontend/tests/project-field-configuration.test.mjs`

Run: `node --test --test-name-pattern='field configuration.*project|project.*field configuration' frontend/tests/ui-design-system.test.mjs`

Expected: PASS.

```bash
git add frontend/project-field-configuration.js frontend/tests/project-field-configuration.test.mjs frontend/app.js frontend/tests/ui-design-system.test.mjs
git commit -m "feat: load project field configuration registry"
```

## Task 7: Field Row Actions and Shared Secondary Editor

**Files:**
- Modify: `frontend/index.html`
- Modify: `frontend/app.js`
- Modify: `frontend/styles-ui-system.css`
- Modify: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Write failing row-order, permission, panel, and focus tests**

Add an integration test asserting generated task and bug rows contain, in order:

```html
<span class="task-field-config-label">...</span>
<span class="task-field-config-actions">
  <button class="task-field-config-visibility" ...></button>
  <button class="task-field-config-settings" data-project-field-settings ...></button>
</span>
```

Assert every settings button has `data-field-target`, `data-field-key`, `aria-label`, and the reference hexagonal SVG. Assert unauthorized markup is disabled with the exact permission title. Assert the shared panel starts hidden, uses dialog semantics, restores focus, supports Escape/outside close, prompts on dirty outside close, and owns a versioned PATCH save. Add keyboard tests proving option rows expose move-up/move-down controls, narrow-screen focus stays inside the dialog, and color changes remain labelled independently of the swatch.

- [ ] **Step 2: Run tests and verify RED**

Run: `node --test --test-name-pattern='field configuration rows place|system field settings panel' frontend/tests/ui-design-system.test.mjs`

Expected: failures because the settings action group and panel do not exist.

- [ ] **Step 3: Add shared panel markup**

Place one `#projectFieldSettingsPanel` after the field-configuration menu markup and before the existing custom-field modal. Include labelled readonly name/type controls, note, sortable options list, add/cancel/save controls, a conflict reload control, close control, `aria-busy`, and alert region. Keep the panel hidden initially.

- [ ] **Step 4: Render both trailing actions on every field row**

Replace the custom-only pencil branch in `createTaskFieldConfigItem` and `syncBugColumnMenuFromHeaders` with a settings button for every row. Wrap visibility and settings in `.task-field-config-actions`. Custom fields pass their existing custom-field ID; system rows pass target/key. Update the static task field rows in `index.html` to the same action order so pre-script markup and accessibility tests match the rendered state.

- [ ] **Step 5: Implement panel controller and positioning**

Add explicit state:

```js
let projectFieldSettingsSession = null;

function openProjectFieldSettings(target, fieldKey, trigger) {
  const configuration = projectFieldConfigurationRegistry.configuration(target, fieldKey)
    || readOnlyProjectFieldDescriptor(target, fieldKey);
  if (!configuration || trigger.disabled) return;
  projectFieldSettingsSession = { target, fieldKey, trigger, configuration, draft: createProjectFieldConfigurationDraft(configuration), dirty: false, saving: false };
  renderProjectFieldSettingsPanel();
  elements.projectFieldSettingsPanel.hidden = false;
  positionProjectFieldSettingsPanel();
  elements.projectFieldSettingsCloseButton.focus();
}

function closeProjectFieldSettingsPanel({ restoreFocus = true, force = false } = {}) {
  const session = projectFieldSettingsSession;
  if (!session) return true;
  if (!force && session.dirty && !window.confirm("放弃未保存的字段配置？")) return false;
  elements.projectFieldSettingsPanel.hidden = true;
  projectFieldSettingsSession = null;
  if (restoreFocus && session.trigger?.isConnected) session.trigger.focus();
  return true;
}

function positionProjectFieldSettingsPanel() {
  const session = projectFieldSettingsSession;
  if (!session) return;
  const anchor = session.trigger.closest(".task-field-config-menu").getBoundingClientRect();
  const panel = elements.projectFieldSettingsPanel;
  const width = Math.min(360, window.innerWidth - 16);
  panel.style.width = `${width}px`;
  panel.style.top = `${Math.max(8, Math.min(anchor.top, window.innerHeight - panel.offsetHeight - 8))}px`;
  panel.style.left = `${Math.max(8, anchor.left - width - 4)}px`;
}

function renderProjectFieldSettingsPanel() {
  const session = projectFieldSettingsSession;
  if (!session) return;
  elements.projectFieldSettingsName.value = projectFieldLabel(session.target, session.fieldKey);
  elements.projectFieldSettingsType.value = projectFieldTypeLabel(session.configuration.field_type);
  elements.projectFieldSettingsOptions.replaceChildren(...session.draft.options.map(renderProjectFieldSettingsOptionRow));
  elements.projectFieldSettingsPanel.setAttribute("aria-busy", String(session.saving));
  elements.projectFieldSettingsSaveButton.disabled = session.saving || !session.dirty;
}

async function saveProjectFieldSettings() {
  const session = projectFieldSettingsSession;
  if (!session || session.saving) return;
  const draft = normalizeProjectFieldConfigurationDraft(session.draft);
  session.saving = true;
  renderProjectFieldSettingsPanel();
  try {
    const result = await api(`/api/v1/projects/${state.activeProjectId}/field-configurations/${session.target}/${session.fieldKey}`, {
      method: "PATCH",
      body: { expected_version: session.configuration.version, options: draft.options },
    });
    if (projectFieldSettingsSession !== session) return;
    projectFieldConfigurationRegistry.replace(result.field_configuration);
    rerenderProjectFieldConfigurationConsumers();
    closeProjectFieldSettingsPanel({ force: true });
  } catch (error) {
    if (projectFieldSettingsSession === session && error.data?.field_configuration) {
      session.conflict = error.data.field_configuration;
      elements.projectFieldSettingsError.textContent = "字段配置已被其他管理员更新，请重新加载后再保存";
      elements.projectFieldSettingsReloadButton.hidden = false;
    } else if (projectFieldSettingsSession === session) {
      elements.projectFieldSettingsError.textContent = error.message;
    }
  } finally {
    if (projectFieldSettingsSession === session) {
      session.saving = false;
      renderProjectFieldSettingsPanel();
    }
  }
}

function projectFieldLabel(target, fieldKey) {
  return target === "task"
    ? taskFieldDefinitions[fieldKey]?.label || fieldKey
    : bugColumnDefinitions[fieldKey]?.label || fieldKey;
}

function projectFieldTypeLabel(fieldType) {
  return ({ "single-select": "单选下拉", "multi-select": "多选下拉", text: "文本", date: "日期", person: "人员", number: "数值", boolean: "布尔" })[fieldType] || fieldType;
}

function readOnlyProjectFieldDescriptor(target, fieldKey) {
  const definition = target === "task" ? taskFieldDefinitions[fieldKey] : bugColumnDefinitions[fieldKey];
  if (!definition) return null;
  return { target, field_key: fieldKey, field_type: definition.fieldType || "text", version: 0, options: [], read_only: true };
}

function renderProjectFieldSettingsOptionRow(option, index) {
  const row = document.createElement("div");
  row.className = "project-field-settings-option";
  row.dataset.optionId = option.id;
  row.innerHTML = `<button type="button" data-project-field-option-drag aria-label="拖动排序${escapeHTML(option.label)}">⠿</button><button type="button" data-project-field-option-up="${index}" aria-label="上移${escapeAttribute(option.label)}">↑</button><button type="button" data-project-field-option-down="${index}" aria-label="下移${escapeAttribute(option.label)}">↓</button><button type="button" class="project-field-settings-color color-${escapeAttribute(option.color)}" data-project-field-option-color aria-label="设置${escapeAttribute(option.label)}颜色"></button><input value="${escapeAttribute(option.label)}" data-project-field-option-label="${index}" aria-label="选项名称 ${index + 1}" /><button type="button" data-project-field-option-delete="${index}" aria-label="删除${escapeAttribute(option.label)}">×</button>`;
  return row;
}

function rerenderProjectFieldConfigurationConsumers() {
  renderTaskFieldConfiguration();
  syncBugColumnMenuFromHeaders();
  renderTasks(state.tasks);
  renderBugs(state.bugs);
  renderTaskFilterPanel();
  renderBugFilterPanel();
  if (state.taskDetail?.task) renderTaskDetailDrawer(state.taskDetail);
  if (state.bugDetail?.bug) renderBugDetailDrawer(state.bugDetail);
}
```

Use delegated click handlers before visibility handling so a settings click never toggles the eye. Preserve existing custom-field server updates by routing custom keys to `openTaskCustomFieldEditModal` or by adapting that mutation into the shared panel without changing the API.

Option rows must include drag plus explicit “上移” and “下移” buttons that call one shared reorder function. Pointer drag and keyboard buttons update the same draft order and positions. On narrow screens, Tab and Shift+Tab wrap between the first and last enabled control while the panel is open. The conflict reload button replaces the session configuration and draft with `session.conflict`, clears dirty/error state, and rerenders without closing the panel.

For a descriptor with `read_only: true`, render the field name/type and explanatory copy, hide the options/add/save controls, and leave cancel/close available. This ensures every scalar or linked system-field gear opens a meaningful panel even though it has no mutable option document.

- [ ] **Step 6: Add exact layout and responsive CSS**

```css
body.ui-a-theme .task-field-config-label {
  min-width: 0;
  flex: 1 1 auto;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

body.ui-a-theme .task-field-config-actions {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 2px;
}

body.ui-a-theme :is(.task-field-config-visibility, .task-field-config-settings) {
  display: inline-flex;
  width: 24px;
  height: 24px;
  align-items: center;
  justify-content: center;
  padding: 0;
}
```

Remove `margin-left:auto` from the eye and put remaining-space ownership on the label. Add a 360px fixed/absolute secondary panel with the approved option-row layout, viewport clamping, 8px mobile safe-area inset, focus styles, disabled state, busy state, and error state.

- [ ] **Step 7: Run tests and commit**

Run: `node --test --test-name-pattern='field configuration rows place|system field settings panel|field configuration.*focus' frontend/tests/ui-design-system.test.mjs`

Expected: PASS.

```bash
git add frontend/index.html frontend/app.js frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs
git commit -m "feat: add field settings row actions"
```

## Task 8: Task Center Consumers and Custom-field Compatibility

**Files:**
- Modify: `frontend/app.js`
- Modify: `frontend/tests/ui-design-system.test.mjs`
- Modify: `frontend/tests/project-field-configuration.test.mjs`

- [ ] **Step 1: Write failing task-consumer tests**

Assert a configured task priority/status label, color, order, and active state are used by:

- task create form and quick-create controls;
- task table inline editors;
- task detail header status and priority picker;
- task detail compact fields and activity labels;
- filter/group option builders;
- task badges and list values.

Add a historical test where an inactive current value appears once in its editor but is absent for another record. Keep the existing attached-custom-field tests unchanged and add a test proving its settings button still saves through `/task-custom-fields/{fieldId}`.

- [ ] **Step 2: Run tests and verify RED**

Run: `node --test --test-name-pattern='configured task field options|inactive task option|custom field settings button' frontend/tests/ui-design-system.test.mjs frontend/tests/project-field-configuration.test.mjs`

Expected: failures identify direct `taskPriorityOptions` and `taskStatusOptions` consumers.

- [ ] **Step 3: Add registry-backed task helpers**

```js
function taskFieldOptions(fieldKey, { includeValue = "" } = {}) {
  return projectFieldConfigurationRegistry.selectionOptions("task", fieldKey, includeValue);
}

function taskPriorityOption(value) {
  return projectFieldConfigurationRegistry.option("task", "priority", value)
    || projectFieldConfigurationRegistry.option("task", "priority", "P2");
}

function taskStatusOption(value) {
  const normalized = retiredTaskStatusAliases[value] || value;
  return projectFieldConfigurationRegistry.option("task", "status", normalized)
    || projectFieldConfigurationRegistry.option("task", "status", "new");
}
```

Replace direct array iteration at every tested consumer with registry helpers. Render colors through validated color-token classes or CSS custom properties; never interpolate arbitrary CSS from server data.

- [ ] **Step 4: Preserve custom-field editing**

The shared gear opens the new panel presentation for custom fields, but save must still call `updateProjectTaskCustomFieldDefinition`, then `registerAttachedTaskCustomFields`, `registerAttachedBugCustomFields`, `saveTaskCustomFields`, and rerender both targets. System configurations use the new PATCH endpoint only.

- [ ] **Step 5: Run tests and commit**

Run: `node --test --test-name-pattern='configured task field options|inactive task option|custom field settings button|task center edits attached custom fields' frontend/tests/ui-design-system.test.mjs frontend/tests/project-field-configuration.test.mjs`

Expected: PASS.

```bash
git add frontend/app.js frontend/tests/ui-design-system.test.mjs frontend/tests/project-field-configuration.test.mjs
git commit -m "feat: apply configured task field options"
```

## Task 9: Defect Management Consumers

**Files:**
- Modify: `frontend/app.js`
- Modify: `frontend/tests/ui-design-system.test.mjs`
- Modify: `frontend/tests/project-field-configuration.test.mjs`

- [ ] **Step 1: Write failing defect-consumer tests**

Assert registry options are used by:

- defect create and edit forms;
- defect table inline editors for type, severity, priority, status, and platforms;
- defect detail editors and semantic tags;
- filter value options and grouping labels;
- table/list/board labels and colors;
- inactive historical values.

Also assert `bug/reproducible` permits label/color/order changes for `true` and `false` but exposes no add/delete action.

- [ ] **Step 2: Run tests and verify RED**

Run: `node --test --test-name-pattern='configured defect field options|inactive defect option|reproducible field settings' frontend/tests/ui-design-system.test.mjs frontend/tests/project-field-configuration.test.mjs`

Expected: failures identify direct `bugTable*Options`, `taskPriorityOptions`, `statusText`, and platform list consumers.

- [ ] **Step 3: Add registry-backed defect helpers and replace consumers**

```js
function bugFieldOptions(fieldKey, { includeValue = "" } = {}) {
  return projectFieldConfigurationRegistry.selectionOptions("bug", fieldKey, includeValue);
}

function bugFieldOption(fieldKey, value) {
  return projectFieldConfigurationRegistry.option("bug", fieldKey, String(value));
}
```

Replace the fixed type/severity/priority/status/platform arrays at every tested surface. For `platforms`, union inactive values already present on the current defect into that editor only. For reproducible, resolve the boolean to ID `true` or `false` and use configured label/color without altering the boolean payload.

- [ ] **Step 4: Run tests and commit**

Run: `node --test --test-name-pattern='configured defect field options|inactive defect option|reproducible field settings|defect field configuration' frontend/tests/ui-design-system.test.mjs frontend/tests/project-field-configuration.test.mjs`

Expected: PASS.

```bash
git add frontend/app.js frontend/tests/ui-design-system.test.mjs frontend/tests/project-field-configuration.test.mjs
git commit -m "feat: apply configured defect field options"
```

## Task 10: Rename Product Role to Project Administrator

**Files:**
- Modify: `frontend/index.html`
- Modify: `frontend/app.js`
- Modify: `frontend/tests/ui-design-system.test.mjs`
- Modify: `backend/internal/app/app_test.go`

- [ ] **Step 1: Write failing role-label and permission regression tests**

```js
test("product role is presented as project administrator everywhere", () => {
  assert.doesNotMatch(uncommentedHtml, />\s*产品人员\s*</);
  assert.doesNotMatch(appJs, /product:\s*["']产品\/需求["']/);
  assert.match(uncommentedHtml, /<option value="product">项目管理员<\/option>/);
  assert.match(appJs, /product:\s*["']项目管理员["']/);
  assert.match(appJs, /\["product",\s*"项目管理员"\]/);
});
```

Add an HTTP regression test proving the stored/API role remains `product` and that a product member can PATCH field configuration but cannot gain unrelated company-admin permissions.

- [ ] **Step 2: Run tests and verify RED**

Run: `node --test --test-name-pattern='product role is presented' frontend/tests/ui-design-system.test.mjs`

Run: `go test ./internal/app -run 'ProjectAdministratorRole' -count=1`

Expected: frontend label assertions fail while the role code remains `product`.

- [ ] **Step 3: Replace visible labels only**

Change `statusText.product`, `projectRoleOptions`, and the member-role `<option>` text to “项目管理员”. Do not rename `domain.ProjectRoleProduct`, database values, request payloads, or authorization comparisons.

- [ ] **Step 4: Run tests and commit**

Run: `node --test --test-name-pattern='product role is presented' frontend/tests/ui-design-system.test.mjs`

Run: `go test ./internal/app -run 'ProjectAdministratorRole|ProjectFieldConfigurationHTTPPermissions' -count=1`

Expected: PASS.

```bash
git add frontend/index.html frontend/app.js frontend/tests/ui-design-system.test.mjs backend/internal/app/app_test.go
git commit -m "feat: present product role as project administrator"
```

## Task 11: Cache Publication, Full Verification, and Browser Acceptance

**Files:**
- Modify: `frontend/index.html`
- Modify: `frontend/app.js`
- Modify: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Write the failing cache-token assertions**

Change the exact expected active token in tests from `20260901-compact-text-actions-v16` to `20260901-project-field-settings-v17`. Require the same token on `/styles-ui-system.css`, `/app.js`, and the new `./project-field-configuration.js` import. Do not replace unrelated module tokens.

- [ ] **Step 2: Run cache tests and verify RED**

Run: `node --test --test-name-pattern='invalidates cached entry assets|field configuration.*cache' frontend/tests/ui-design-system.test.mjs`

Expected: failures show the active entry assets still use v16 and the new module import lacks v17.

- [ ] **Step 3: Publish the exact v17 tokens**

Update only:

```html
<link rel="stylesheet" href="/styles-ui-system.css?v=20260901-project-field-settings-v17" />
<script type="module" src="/app.js?v=20260901-project-field-settings-v17"></script>
```

and:

```js
import { ... } from "./project-field-configuration.js?v=20260901-project-field-settings-v17";
```

- [ ] **Step 4: Run focused, frontend-wide, and backend-wide verification**

Run: `node --test frontend/tests/project-field-configuration.test.mjs`

Run: `node --test --test-name-pattern='field configuration|configured task|configured defect|project administrator|invalidates cached entry assets' frontend/tests/ui-design-system.test.mjs`

Run: `node --test frontend/tests/ui-design-system.test.mjs`

Run: `go test ./...`

Expected: all new focused tests pass. Compare the UI suite with the shared-worktree baseline of 602 total, 595 passing, and the same 7 pre-existing failures; no new failure name is allowed. The Go suite must have no new failure.

- [ ] **Step 5: Perform browser acceptance**

With an authorized account, verify Task Center and Defect Management at desktop and narrow widths:

1. every row order is drag, label, eye, settings;
2. the eye still toggles visibility and the settings button never does;
3. the panel prefers the left side near the right viewport edge;
4. priority options add, rename, recolor, reorder, deactivate, and save;
5. saved values immediately update create, table, detail, filter, and grouping surfaces;
6. Escape/outside close/focus restoration and dirty confirmation work;
7. project switching cannot show the prior project's draft or response.

With an unauthorized account, verify the same settings icons are visible but disabled with the approved explanation.

- [ ] **Step 6: Review diffs, commit, and request final code review**

Run: `git diff --check`

Run: `git status --short`

Confirm that unrelated pre-existing dirty files remain untouched and unstaged.

```bash
git add frontend/index.html frontend/app.js frontend/tests/ui-design-system.test.mjs
git commit -m "chore: publish project field settings"
```

Then invoke `requesting-code-review` over the complete implementation range. Resolve every Critical or Important issue, rerun the affected focused tests, and repeat the full verification before claiming completion.
