# Task List Inline Group Creation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let each signed-in user create persistent personal task-list groups from the task-center sidebar by clicking `+`, typing a name, and saving on blur or `Enter`.

**Architecture:** Add a user-owned `TaskListGroup` domain model with matching memory and MySQL store implementations, expose it through one authenticated collection endpoint, then bind the existing sidebar `+` control to a small state-driven inline editor. Keep the feature independent of project context and use the backend unique constraint as the final duplicate-name authority.

**Tech Stack:** Go 1.26, `net/http`, in-memory store, MySQL CLI store, idempotent SQL migration, vanilla HTML/CSS/JavaScript, Node.js `node:test`

---

## File Structure

- Modify `backend/internal/domain/models.go`: define the API-facing task-list group model.
- Modify `backend/internal/store/interface.go`: add list/create operations to the shared store contract.
- Modify `backend/internal/store/memory.go`: validate, normalize, store, sort, and isolate personal groups in memory.
- Modify `backend/internal/store/store_test.go`: lock the store-level behavior for validation, user isolation, duplicate handling, and order.
- Modify `backend/migrations/001_initial_schema.sql`: add the persistent MySQL table and unique constraint.
- Modify `backend/internal/store/mysql_cli.go`: implement MySQL list/create and row mapping.
- Modify `backend/internal/store/mysql_cli_test.go`: guard generated SQL, migration schema, and row mapping without requiring a live database.
- Modify `backend/internal/app/app.go`: register and implement the authenticated collection endpoint.
- Modify `backend/internal/app/app_test.go`: cover HTTP status codes, current-user isolation, re-query persistence, and validation.
- Modify `backend/internal/docs/openapi.go`: document the model and endpoint.
- Modify `frontend/index.html`: add the saved-group list and one hidden inline editor below “任务清单”.
- Modify `frontend/styles-ui-system.css`: match the supplied inline-input reference and keep the editor within the context sidebar.
- Modify `frontend/app.js`: load, render, open, cancel, validate, save, and reset task-list group state.
- Modify `frontend/tests/ui-design-system.test.mjs`: guard structure, styling, API integration, and all keyboard/blur behaviors.

### Task 1: Define and verify user-scoped memory-store behavior

**Files:**
- Modify: `backend/internal/domain/models.go`
- Modify: `backend/internal/store/memory.go`
- Test: `backend/internal/store/store_test.go`

- [ ] **Step 1: Write the failing memory-store contract test**

Add `errors` and `strings` to `backend/internal/store/store_test.go`, then append:

```go
func TestTaskListGroupsAreUserScopedNormalizedAndOrdered(t *testing.T) {
	subject := store.NewMemoryStore()
	alice, _ := subject.Authenticate("alice", "alice123")
	bob, _ := subject.Authenticate("bob", "bob123")

	first, err := subject.CreateTaskListGroup(store.CreateTaskListGroupInput{Name: "  Sprint  "}, alice)
	if err != nil {
		t.Fatalf("CreateTaskListGroup(first): %v", err)
	}
	second, err := subject.CreateTaskListGroup(store.CreateTaskListGroupInput{Name: "回归清单"}, alice)
	if err != nil {
		t.Fatalf("CreateTaskListGroup(second): %v", err)
	}
	if first.Name != "Sprint" || first.NormalizedName != "sprint" || first.UserID != alice.ID {
		t.Fatalf("first group = %#v", first)
	}

	_, err = subject.CreateTaskListGroup(store.CreateTaskListGroupInput{Name: " sPRINT "}, alice)
	if !errors.Is(err, store.ErrDuplicate) {
		t.Fatalf("duplicate error = %v, want ErrDuplicate", err)
	}
	if _, err := subject.CreateTaskListGroup(store.CreateTaskListGroupInput{Name: "Sprint"}, bob); err != nil {
		t.Fatalf("different user should reuse name: %v", err)
	}
	if _, err := subject.CreateTaskListGroup(store.CreateTaskListGroupInput{Name: "   "}, alice); err == nil {
		t.Fatal("blank group name must fail")
	}
	if _, err := subject.CreateTaskListGroup(store.CreateTaskListGroupInput{Name: strings.Repeat("组", 81)}, alice); err == nil {
		t.Fatal("81-character group name must fail")
	}

	groups := subject.ListTaskListGroups(alice.ID)
	if len(groups) != 2 || groups[0].ID != first.ID || groups[1].ID != second.ID {
		t.Fatalf("alice groups = %#v, want creation order", groups)
	}
	if bobGroups := subject.ListTaskListGroups(bob.ID); len(bobGroups) != 1 || bobGroups[0].UserID != bob.ID {
		t.Fatalf("bob groups = %#v, want one private group", bobGroups)
	}
}
```

- [ ] **Step 2: Run the test and verify RED**

Run from `backend`:

```powershell
go test ./internal/store -run TestTaskListGroupsAreUserScopedNormalizedAndOrdered -v
```

Expected: compile failure because `CreateTaskListGroupInput`, `CreateTaskListGroup`, and `ListTaskListGroups` do not exist.

- [ ] **Step 3: Add the domain model**

Add to `backend/internal/domain/models.go`:

```go
type TaskListGroup struct {
	ID             int64     `json:"id"`
	UserID         int64     `json:"user_id"`
	Name           string    `json:"name"`
	NormalizedName string    `json:"-"`
	CreatedAt      time.Time `json:"created_at"`
	UpdatedAt      time.Time `json:"updated_at"`
}
```

- [ ] **Step 4: Implement the minimal memory-store behavior**

Add `unicode/utf8` to `backend/internal/store/memory.go`. Add `taskListGroups map[int64]domain.TaskListGroup` and `nextTaskListGroupID int64` to `MemoryStore`, initialize the map and counter (`1`) in `NewMemoryStore`, then add:

```go
func (store *MemoryStore) ListTaskListGroups(userID int64) []domain.TaskListGroup {
	store.mu.RLock()
	defer store.mu.RUnlock()
	groups := make([]domain.TaskListGroup, 0)
	for _, group := range store.taskListGroups {
		if group.UserID == userID {
			groups = append(groups, group)
		}
	}
	sort.Slice(groups, func(left int, right int) bool {
		if groups[left].CreatedAt.Equal(groups[right].CreatedAt) {
			return groups[left].ID < groups[right].ID
		}
		return groups[left].CreatedAt.Before(groups[right].CreatedAt)
	})
	return groups
}

func (store *MemoryStore) CreateTaskListGroup(input CreateTaskListGroupInput, actor domain.User) (domain.TaskListGroup, error) {
	name, normalizedName, err := normalizeTaskListGroupName(input.Name)
	if err != nil {
		return domain.TaskListGroup{}, err
	}
	store.mu.Lock()
	defer store.mu.Unlock()
	for _, existing := range store.taskListGroups {
		if existing.UserID == actor.ID && existing.NormalizedName == normalizedName {
			return domain.TaskListGroup{}, ErrDuplicate
		}
	}
	now := time.Now().UTC()
	group := domain.TaskListGroup{
		ID:             store.nextTaskListGroupID,
		UserID:         actor.ID,
		Name:           name,
		NormalizedName: normalizedName,
		CreatedAt:      now,
		UpdatedAt:      now,
	}
	store.taskListGroups[group.ID] = group
	store.nextTaskListGroupID++
	return group, nil
}

func normalizeTaskListGroupName(raw string) (string, string, error) {
	name := strings.TrimSpace(raw)
	if name == "" {
		return "", "", errors.New("task list group name is required")
	}
	if utf8.RuneCountInString(name) > 80 {
		return "", "", errors.New("task list group name must not exceed 80 characters")
	}
	return name, strings.ToLower(name), nil
}

type CreateTaskListGroupInput struct {
	Name string `json:"name"`
}
```

- [ ] **Step 5: Run the store test and verify GREEN**

Run:

```powershell
go test ./internal/store -run 'TestMemoryStoreImplementsStore|TestTaskListGroupsAreUserScopedNormalizedAndOrdered' -v
```

Expected: both tests pass.

- [ ] **Step 6: Commit the store contract**

```powershell
git add backend/internal/domain/models.go backend/internal/store/memory.go backend/internal/store/store_test.go
git commit -m "feat: add personal task list group store"
```

### Task 2: Persist task-list groups in MySQL

**Files:**
- Modify: `backend/migrations/001_initial_schema.sql`
- Modify: `backend/internal/store/interface.go`
- Modify: `backend/internal/store/mysql_cli.go`
- Test: `backend/internal/store/mysql_cli_test.go`

- [ ] **Step 1: Write failing SQL and row-mapping tests**

Add `os`, `path/filepath`, and `project-management-system/backend/internal/domain` imports to `mysql_cli_test.go`, then append:

```go
func TestTaskListGroupSQLUsesUserScopeStableOrderAndUniqueSchema(t *testing.T) {
	listSQL := listTaskListGroupsSQL(42)
	for _, fragment := range []string{"FROM task_list_groups", "user_id = 42", "ORDER BY created_at, id"} {
		if !strings.Contains(listSQL, fragment) {
			t.Fatalf("listTaskListGroupsSQL() missing %q: %s", fragment, listSQL)
		}
	}
	insertSQL := createTaskListGroupSQL(42, "Sprint", "sprint")
	for _, fragment := range []string{"INSERT INTO task_list_groups", "42", "'Sprint'", "'sprint'", "LAST_INSERT_ID()"} {
		if !strings.Contains(insertSQL, fragment) {
			t.Fatalf("createTaskListGroupSQL() missing %q: %s", fragment, insertSQL)
		}
	}

	migrationPath := filepath.Join("..", "..", "migrations", "001_initial_schema.sql")
	migration, err := os.ReadFile(migrationPath)
	if err != nil {
		t.Fatal(err)
	}
	schema := string(migration)
	for _, fragment := range []string{"CREATE TABLE IF NOT EXISTS task_list_groups", "normalized_name VARCHAR(80) NOT NULL", "UNIQUE KEY uniq_task_list_group_user_name (user_id, normalized_name)"} {
		if !strings.Contains(schema, fragment) {
			t.Fatalf("migration missing %q", fragment)
		}
	}
}

func TestTaskListGroupFromRow(t *testing.T) {
	group := taskListGroupFromRow(map[string]string{
		"id": "7", "user_id": "2", "name": "Sprint", "normalized_name": "sprint",
		"created_at": "2026-07-16 09:00:00", "updated_at": "2026-07-16 09:05:00",
	})
	want := domain.TaskListGroup{ID: 7, UserID: 2, Name: "Sprint", NormalizedName: "sprint"}
	if group.ID != want.ID || group.UserID != want.UserID || group.Name != want.Name || group.NormalizedName != want.NormalizedName {
		t.Fatalf("taskListGroupFromRow() = %#v", group)
	}
}
```

- [ ] **Step 2: Run the focused MySQL tests and verify RED**

Run from `backend`:

```powershell
go test ./internal/store -run 'TestTaskListGroupSQL|TestTaskListGroupFromRow' -v
```

Expected: compile failures for the three missing helper functions.

- [ ] **Step 3: Add the idempotent migration**

Add after the `users` table in `001_initial_schema.sql`:

```sql
CREATE TABLE IF NOT EXISTS task_list_groups (
  id BIGINT PRIMARY KEY AUTO_INCREMENT,
  user_id BIGINT NOT NULL,
  name VARCHAR(80) NOT NULL,
  normalized_name VARCHAR(80) NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uniq_task_list_group_user_name (user_id, normalized_name),
  INDEX idx_task_list_groups_user (user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
```

- [ ] **Step 4: Complete the shared interface and implement MySQL list/create**

Add these methods beside the user/task methods in `backend/internal/store/interface.go` only after both concrete stores provide them:

```go
	ListTaskListGroups(userID int64) []domain.TaskListGroup
	CreateTaskListGroup(input CreateTaskListGroupInput, actor domain.User) (domain.TaskListGroup, error)
```

Add to `mysql_cli.go`:

```go
func listTaskListGroupsSQL(userID int64) string {
	return fmt.Sprintf(
		"SELECT id, user_id, name, normalized_name, created_at, updated_at FROM task_list_groups WHERE user_id = %d ORDER BY created_at, id",
		userID,
	)
}

func createTaskListGroupSQL(userID int64, name string, normalizedName string) string {
	return fmt.Sprintf(
		"INSERT INTO task_list_groups (user_id, name, normalized_name) VALUES (%d, %s, %s); SELECT LAST_INSERT_ID() AS id;",
		userID, sqlString(name), sqlString(normalizedName),
	)
}

func (store *MySQLCLIStore) ListTaskListGroups(userID int64) []domain.TaskListGroup {
	rows, err := store.queryRows(listTaskListGroupsSQL(userID))
	if err != nil {
		return nil
	}
	groups := make([]domain.TaskListGroup, 0, len(rows))
	for _, row := range rows {
		groups = append(groups, taskListGroupFromRow(row))
	}
	return groups
}

func (store *MySQLCLIStore) CreateTaskListGroup(input CreateTaskListGroupInput, actor domain.User) (domain.TaskListGroup, error) {
	name, normalizedName, err := normalizeTaskListGroupName(input.Name)
	if err != nil {
		return domain.TaskListGroup{}, err
	}
	id, err := store.execInsert(createTaskListGroupSQL(actor.ID, name, normalizedName))
	if err != nil {
		return domain.TaskListGroup{}, err
	}
	rows, err := store.queryRows(fmt.Sprintf(
		"SELECT id, user_id, name, normalized_name, created_at, updated_at FROM task_list_groups WHERE id = %d AND user_id = %d LIMIT 1",
		id, actor.ID,
	))
	if err != nil || len(rows) == 0 {
		return domain.TaskListGroup{}, ErrNotFound
	}
	return taskListGroupFromRow(rows[0]), nil
}

func taskListGroupFromRow(row map[string]string) domain.TaskListGroup {
	return domain.TaskListGroup{
		ID:             toInt64(row["id"]),
		UserID:         toInt64(row["user_id"]),
		Name:           row["name"],
		NormalizedName: row["normalized_name"],
		CreatedAt:      parseTime(row["created_at"]),
		UpdatedAt:      parseTime(row["updated_at"]),
	}
}
```

The existing `normalizeMySQLError` already maps `Duplicate entry` to `ErrDuplicate`, so the unique constraint produces the same `409` semantics as the memory store.

- [ ] **Step 5: Run store tests and verify GREEN**

Run:

```powershell
go test ./internal/store -v
```

Expected: all store tests pass.

- [ ] **Step 6: Commit MySQL persistence**

```powershell
git add backend/migrations/001_initial_schema.sql backend/internal/store/interface.go backend/internal/store/mysql_cli.go backend/internal/store/mysql_cli_test.go
git commit -m "feat: persist personal task list groups"
```

### Task 3: Expose authenticated list/create API and document it

**Files:**
- Modify: `backend/internal/app/app.go`
- Modify: `backend/internal/docs/openapi.go`
- Test: `backend/internal/app/app_test.go`

- [ ] **Step 1: Write the failing HTTP contract test**

Append to `app_test.go`:

```go
func TestTaskListGroupsPersistPerUserAndValidateNames(t *testing.T) {
	server := app.NewTestServer()
	unauthorized := request(t, server, http.MethodGet, "/api/v1/task-list-groups", nil, "")
	if unauthorized.Code != http.StatusUnauthorized {
		t.Fatalf("unauthorized status = %d, want 401", unauthorized.Code)
	}
	aliceToken := login(t, server, "alice", "alice123")
	bobToken := login(t, server, "bob", "bob123")

	createdResponse := request(t, server, http.MethodPost, "/api/v1/task-list-groups", map[string]any{"name": "  Sprint  "}, aliceToken)
	if createdResponse.Code != http.StatusCreated {
		t.Fatalf("create status = %d, want 201; body = %s", createdResponse.Code, createdResponse.Body.String())
	}
	created := decodeObject(t, createdResponse.Body.Bytes())["task_list_group"].(map[string]any)
	if created["name"] != "Sprint" {
		t.Fatalf("created name = %v, want Sprint", created["name"])
	}
	assertNumber(t, created["user_id"], 2)

	aliceList := getJSON(t, server, "/api/v1/task-list-groups", aliceToken)["task_list_groups"].([]any)
	if len(aliceList) != 1 || aliceList[0].(map[string]any)["name"] != "Sprint" {
		t.Fatalf("alice groups = %v", aliceList)
	}
	if bobList := getJSON(t, server, "/api/v1/task-list-groups", bobToken)["task_list_groups"].([]any); len(bobList) != 0 {
		t.Fatalf("bob groups leaked alice data: %v", bobList)
	}
	if response := request(t, server, http.MethodPost, "/api/v1/task-list-groups", map[string]any{"name": "sPRINT"}, aliceToken); response.Code != http.StatusConflict {
		t.Fatalf("duplicate status = %d, want 409", response.Code)
	}
	if response := request(t, server, http.MethodPost, "/api/v1/task-list-groups", map[string]any{"name": "   "}, aliceToken); response.Code != http.StatusBadRequest {
		t.Fatalf("blank status = %d, want 400", response.Code)
	}
	if response := request(t, server, http.MethodPost, "/api/v1/task-list-groups", map[string]any{"name": strings.Repeat("组", 81)}, aliceToken); response.Code != http.StatusBadRequest {
		t.Fatalf("long-name status = %d, want 400", response.Code)
	}
	if response := request(t, server, http.MethodPost, "/api/v1/task-list-groups", map[string]any{"name": "Sprint"}, bobToken); response.Code != http.StatusCreated {
		t.Fatalf("bob same-name status = %d, want 201", response.Code)
	}
}

func TestOpenAPIDocumentsTaskListGroups(t *testing.T) {
	server := app.NewTestServer()
	spec := getJSON(t, server, "/api/v1/openapi.json", "")
	paths := spec["paths"].(map[string]any)
	endpoint, ok := paths["/api/v1/task-list-groups"].(map[string]any)
	if !ok || endpoint["get"] == nil || endpoint["post"] == nil {
		t.Fatalf("task-list group OpenAPI path = %v", endpoint)
	}
}
```

- [ ] **Step 2: Run the focused API tests and verify RED**

Run from `backend`:

```powershell
go test ./internal/app -run 'TestTaskListGroups|TestOpenAPIDocumentsTaskListGroups' -v
```

Expected: the endpoint tests fail with `404` and the OpenAPI path assertion fails.

- [ ] **Step 3: Register and implement the endpoint**

Register in `routes`:

```go
	app.mux.HandleFunc("/api/v1/task-list-groups", app.taskListGroups)
```

Add the handler:

```go
func (app *App) taskListGroups(w http.ResponseWriter, r *http.Request) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	switch r.Method {
	case http.MethodGet:
		writeJSON(w, http.StatusOK, map[string]any{"task_list_groups": app.store.ListTaskListGroups(user.ID)})
	case http.MethodPost:
		var input store.CreateTaskListGroupInput
		if err := decodeJSON(r, &input); err != nil {
			writeError(w, http.StatusBadRequest, "invalid json")
			return
		}
		group, err := app.store.CreateTaskListGroup(input, user)
		if err != nil {
			writeStoreError(w, err)
			return
		}
		writeJSON(w, http.StatusCreated, map[string]any{"task_list_group": group})
	default:
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
	}
}
```

- [ ] **Step 4: Add the OpenAPI schema and path**

Add a `TaskListGroup` schema with `id`, `user_id`, `name`, `created_at`, and `updated_at`, and add `/api/v1/task-list-groups` with authenticated `GET` and `POST` operations. Document `200`, `201`, `400`, `401`, and `409` response meanings and set the POST request body to an object whose required `name` field has `minLength: 1` and `maxLength: 80`.

Add this schema inside `buildSchemas()`:

```go
		"TaskListGroup": map[string]any{
			"type": "object",
			"properties": map[string]any{
				"id":         map[string]any{"type": "integer", "format": "int64"},
				"user_id":    map[string]any{"type": "integer", "format": "int64"},
				"name":       map[string]any{"type": "string", "minLength": 1, "maxLength": 80},
				"created_at": map[string]any{"type": "string", "format": "date-time"},
				"updated_at": map[string]any{"type": "string", "format": "date-time"},
			},
		},
```

Add this path inside `buildPaths()`:

```go
		"/api/v1/task-list-groups": map[string]any{
			"get": map[string]any{
				"tags":        []string{"Tasks"},
				"summary":     "个人任务清单分组",
				"operationId": "listTaskListGroups",
				"responses": map[string]any{
					"200": map[string]any{"description": "当前用户的任务清单分组"},
					"401": map[string]any{"description": "未登录"},
				},
			},
			"post": map[string]any{
				"tags":        []string{"Tasks"},
				"summary":     "新建个人任务清单分组",
				"operationId": "createTaskListGroup",
				"requestBody": map[string]any{
					"required": true,
					"content": map[string]any{
						"application/json": map[string]any{
							"schema": map[string]any{
								"type":       "object",
								"required":   []string{"name"},
								"properties": map[string]any{"name": map[string]any{"type": "string", "minLength": 1, "maxLength": 80}},
							},
						},
					},
				},
				"responses": map[string]any{
					"201": map[string]any{"description": "分组已创建"},
					"400": map[string]any{"description": "名称为空或超过 80 个字符"},
					"401": map[string]any{"description": "未登录"},
					"409": map[string]any{"description": "分组名称已存在"},
				},
			},
		},
```

- [ ] **Step 5: Run the focused API tests and verify GREEN**

Run:

```powershell
go test ./internal/app -run 'TestTaskListGroups|TestOpenAPIDocumentsTaskListGroups' -v
```

Expected: both tests pass.

- [ ] **Step 6: Commit the API**

```powershell
git add backend/internal/app/app.go backend/internal/app/app_test.go backend/internal/docs/openapi.go
git commit -m "feat: expose personal task list groups api"
```

### Task 4: Add the inline editor and reference-aligned styling

**Files:**
- Modify: `frontend/index.html`
- Modify: `frontend/styles-ui-system.css`
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Write the failing structure and styling test**

Append this test:

```js
test("task list group editor matches the inline reference", () => {
  const taskTree = uncommentedHtml.match(/<section id="taskStructureSection"[\s\S]*?<\/section>/)?.[0] || "";
  assert.match(taskTree, /id="taskListGroupAddButton"[^>]*class="task-tree-add"/);
  assert.match(taskTree, /<div id="taskListGroupList" class="task-tree-list-groups"><\/div>/);
  assert.match(taskTree, /<div id="taskListGroupEditor" class="task-tree-group-editor" hidden>/);
  assert.match(taskTree, /<input id="taskListGroupInput" class="task-tree-group-input" type="text" maxlength="80" placeholder="新建分组" autocomplete="off"\s*\/>/);
  assert.match(taskTree, /<p id="taskListGroupError" class="task-tree-group-error" role="alert" hidden><\/p>/);

  const editorSelector = 'body.ui-a-theme:not(.is-login)[data-active-view="tasks"] .task-tree-group-editor';
  const editorBlocks = declarationsForExactSelector(uncommentedSystemCss, editorSelector);
  assert.ok(editorBlocks.some((block) =>
    declarationValue(block, "display") === "grid" &&
    declarationValue(block, "grid-template-columns") === "28px minmax(0, 1fr)" &&
    declarationValue(block, "gap") === "4px"));

  const hiddenBlocks = declarationsForExactSelector(uncommentedSystemCss, `${editorSelector}[hidden]`);
  assert.ok(hiddenBlocks.some((block) => declarationValue(block, "display") === "none"));

  const inputBlocks = declarationsForExactSelector(
    uncommentedSystemCss,
    'body.ui-a-theme:not(.is-login)[data-active-view="tasks"] .task-tree-group-input',
  );
  assert.ok(inputBlocks.some((block) =>
    declarationValue(block, "box-sizing") === "border-box" &&
    declarationValue(block, "width") === "100%" &&
    declarationValue(block, "height") === "36px" &&
    declarationValue(block, "border") === "1px solid var(--ui-brand)"));

  const errorBlocks = declarationsForExactSelector(
    uncommentedSystemCss,
    'body.ui-a-theme:not(.is-login)[data-active-view="tasks"] .task-tree-group-error',
  );
  assert.ok(errorBlocks.some((block) =>
    declarationValue(block, "color") === "var(--ui-danger)" &&
    declarationValue(block, "font-size") === "12px"));
});
```

The test asserts this markup:

```html
<div id="taskListGroupList" class="task-tree-list-groups"></div>
<div id="taskListGroupEditor" class="task-tree-group-editor" hidden>
  <span class="task-tree-group-chevron" aria-hidden="true">▾</span>
  <div class="task-tree-group-field">
    <input id="taskListGroupInput" class="task-tree-group-input" type="text" maxlength="80" placeholder="新建分组" autocomplete="off" />
    <p id="taskListGroupError" class="task-tree-group-error" role="alert" hidden></p>
  </div>
</div>
```

Use `declarationsForExactSelector` to require these final declarations:

```text
.task-tree-group-editor: display grid; grid-template-columns 28px minmax(0, 1fr); gap 4px
.task-tree-group-editor[hidden]: display none
.task-tree-group-input: box-sizing border-box; width 100%; height 36px; border 1px solid var(--ui-brand)
.task-tree-group-error: color var(--ui-danger); font-size 12px
```

Replace the older text-based assertion with this structural assertion so the valid input placeholder is not rejected:

```js
  assert.doesNotMatch(
    taskTree,
    /<(?:button|div)\b[^>]*class="[^"]*task-tree-new-group[^"]*"/,
    "the legacy placeholder new-group item must remain removed",
  );
```

- [ ] **Step 2: Run the focused frontend test and verify RED**

Run:

```powershell
node --test --test-name-pattern="task list group editor" frontend\tests\ui-design-system.test.mjs
```

Expected: FAIL because the list container and editor do not exist.

- [ ] **Step 3: Add the editor markup**

Change the existing add button to `<button id="taskListGroupAddButton" class="task-tree-add" type="button" aria-label="新建任务清单">+</button>`, then insert the exact markup from Step 1 immediately after the “任务清单” heading inside `.task-tree-lists`.

- [ ] **Step 4: Add the minimal task-view CSS**

Add task-view-scoped rules:

```css
body.ui-a-theme:not(.is-login)[data-active-view="tasks"] .task-tree-list-groups {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

body.ui-a-theme:not(.is-login)[data-active-view="tasks"] .task-tree-saved-group {
  min-height: 36px;
  padding-left: 32px;
  cursor: default;
}

body.ui-a-theme:not(.is-login)[data-active-view="tasks"] .task-tree-group-editor {
  display: grid;
  grid-template-columns: 28px minmax(0, 1fr);
  align-items: start;
  gap: 4px;
  margin-top: 2px;
}

body.ui-a-theme:not(.is-login)[data-active-view="tasks"] .task-tree-group-editor[hidden] {
  display: none;
}

body.ui-a-theme:not(.is-login)[data-active-view="tasks"] .task-tree-group-chevron {
  display: grid;
  height: 36px;
  place-items: center;
  border-radius: var(--ui-radius-control);
  background: var(--ui-button-secondary-hover-background);
  color: var(--ui-text-muted);
}

body.ui-a-theme:not(.is-login)[data-active-view="tasks"] .task-tree-group-field {
  display: grid;
  min-width: 0;
  gap: 4px;
}

body.ui-a-theme:not(.is-login)[data-active-view="tasks"] .task-tree-group-input {
  box-sizing: border-box;
  width: 100%;
  height: 36px;
  padding: 0 8px;
  border: 1px solid var(--ui-brand);
  border-radius: var(--ui-radius-control);
  background: var(--ui-surface);
  color: var(--ui-text);
  font: inherit;
  outline: none;
}

body.ui-a-theme:not(.is-login)[data-active-view="tasks"] .task-tree-group-error {
  margin: 0;
  color: var(--ui-danger);
  font-size: 12px;
  line-height: 1.4;
}
```

- [ ] **Step 5: Run the focused test and verify GREEN**

Run:

```powershell
node --test --test-name-pattern="task list group editor" frontend\tests\ui-design-system.test.mjs
```

Expected: PASS.

- [ ] **Step 6: Commit the editor structure**

```powershell
git add frontend/index.html frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs
git commit -m "feat: add inline task list group editor"
```

### Task 5: Implement loading, clicking outside (`blur`) saving, keyboard cancellation, and errors

**Files:**
- Modify: `frontend/app.js`
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Write failing source-contract tests for all interactions**

Append these tests:

```js
test("task list group state and persistence load through the current account", () => {
  for (const stateContract of [
    /taskListGroups:\s*\[\]/,
    /taskListGroupDraft:\s*""/,
    /taskListGroupCreating:\s*false/,
    /taskListGroupSaving:\s*false/,
    /taskListGroupError:\s*""/,
  ]) {
    assert.match(appJs, stateContract);
  }
  for (const [name, selector] of [
    ["taskListGroupList", "#taskListGroupList"],
    ["taskListGroupEditor", "#taskListGroupEditor"],
    ["taskListGroupInput", "#taskListGroupInput"],
    ["taskListGroupError", "#taskListGroupError"],
    ["taskListGroupAddButton", "#taskListGroupAddButton"],
  ]) {
    assert.match(appJs, new RegExp(`${name}:\\s*\\$\\("${selector}"\\)`));
  }

  const loader = extractFunctionBody(appJs, /async function\s+loadTaskListGroups\s*\(\s*\)\s*\{/);
  assert.match(loader, /api\("\/api\/v1\/task-list-groups"\)/);
  assert.match(loader, /state\.taskListGroups\s*=\s*result\.task_list_groups\s*\|\|\s*\[\]/);
  assert.match(loader, /renderTaskListGroups\(\)/);

  const refreshAllSource = extractFunctionBody(appJs, /async function\s+refreshAll\s*\(\s*\)\s*\{/);
  assert.match(refreshAllSource, /await\s+loadTaskListGroups\(\)/);

  const logoutStart = appJs.indexOf("on(elements.logoutButton");
  const logoutEnd = appJs.indexOf("on(elements.refreshButton", logoutStart);
  const logoutSource = appJs.slice(logoutStart, logoutEnd);
  assert.match(logoutSource, /state\.taskListGroups\s*=\s*\[\]/);
  assert.match(logoutSource, /state\.taskListGroupDraft\s*=\s*""/);
  assert.match(logoutSource, /state\.taskListGroupCreating\s*=\s*false/);
  assert.match(logoutSource, /state\.taskListGroupSaving\s*=\s*false/);
  assert.match(logoutSource, /state\.taskListGroupError\s*=\s*""/);
  assert.match(logoutSource, /renderTaskListGroups\(\)/);
});

test("task list group interaction saves on blur and enter while escape cancels", () => {
  const binder = extractFunctionBody(appJs, /function\s+bindTaskListGroupEditor\s*\(\s*\)\s*\{/);
  assert.match(binder, /taskListGroupAddButton[\s\S]*?"click"[\s\S]*?openTaskListGroupEditor/);
  assert.match(binder, /"input"[\s\S]*?state\.taskListGroupDraft\s*=\s*event\.target\.value/);
  assert.match(binder, /"blur"[\s\S]*?event\.relatedTarget\s*===\s*elements\.taskListGroupAddButton[\s\S]*?saveTaskListGroup\(\)/);
  assert.match(binder, /event\.key\s*===\s*"Enter"[\s\S]*?preventDefault\(\)[\s\S]*?saveTaskListGroup\(\)/);
  assert.match(binder, /event\.key\s*===\s*"Escape"[\s\S]*?preventDefault\(\)[\s\S]*?closeTaskListGroupEditor\(\)/);

  const saver = extractFunctionBody(appJs, /async function\s+saveTaskListGroup\s*\(\s*\)\s*\{/);
  assert.match(saver, /state\.taskListGroupDraft\.trim\(\)/);
  assert.match(saver, /if\s*\(\s*!name\s*\)[\s\S]*?closeTaskListGroupEditor\(\)[\s\S]*?return/);
  assert.match(saver, /Array\.from\(name\)\.length\s*>\s*80[\s\S]*?分组名称不能超过 80 个字符/);
  assert.match(saver, /api\("\/api\/v1\/task-list-groups"\s*,\s*\{\s*method:\s*"POST"/);
  assert.match(saver, /error\.status\s*===\s*409\s*\?\s*"分组名称已存在"\s*:\s*"分组保存失败，请重试"/);

  const apiSource = extractFunctionBody(appJs, /async function\s+api\s*\(\s*path\s*,\s*options\s*=\s*\{\}\s*\)\s*\{/);
  assert.match(apiSource, /error\.status\s*=\s*response\.status/);
  assert.match(appJs, /bindTaskListGroupEditor\(\)/);
});
```

- [ ] **Step 2: Run the focused interaction tests and verify RED**

Run:

```powershell
node --test --test-name-pattern="task list group (state|interaction|persistence)" frontend\tests\ui-design-system.test.mjs
```

Expected: FAIL because the state, functions, handlers, and API calls do not exist.

- [ ] **Step 3: Add state, element bindings, rendering, and loading**

Add the five state fields and five element bindings from Step 1. Implement:

```js
function renderTaskListGroups() {
  if (
    !elements.taskListGroupList ||
    !elements.taskListGroupEditor ||
    !elements.taskListGroupInput ||
    !elements.taskListGroupError
  ) {
    return;
  }
  elements.taskListGroupList.innerHTML = state.taskListGroups
    .map((group) => `<div class="menu-item task-tree-item task-tree-saved-group" data-task-list-group-id="${group.id}">${escapeHTML(group.name)}</div>`)
    .join("");
  elements.taskListGroupEditor.hidden = !state.taskListGroupCreating;
  elements.taskListGroupInput.disabled = state.taskListGroupSaving;
  if (elements.taskListGroupInput.value !== state.taskListGroupDraft) {
    elements.taskListGroupInput.value = state.taskListGroupDraft;
  }
  elements.taskListGroupError.textContent = state.taskListGroupError;
  elements.taskListGroupError.hidden = !state.taskListGroupError;
}

async function loadTaskListGroups() {
  const result = await api("/api/v1/task-list-groups");
  state.taskListGroups = result.task_list_groups || [];
  renderTaskListGroups();
}
```

Call `await loadTaskListGroups()` from `refreshAll()` after user-level project groups load, not from `refreshProjectWork()`, so project switching does not redefine ownership.

- [ ] **Step 4: Implement open, close, save, and bindings**

Add:

```js
function focusTaskListGroupInput() {
  window.requestAnimationFrame(() => elements.taskListGroupInput?.focus());
}

function openTaskListGroupEditor() {
  state.taskListGroupCreating = true;
  state.taskListGroupError = "";
  renderTaskListGroups();
  focusTaskListGroupInput();
}

function closeTaskListGroupEditor() {
  state.taskListGroupDraft = "";
  state.taskListGroupCreating = false;
  state.taskListGroupSaving = false;
  state.taskListGroupError = "";
  renderTaskListGroups();
}

async function saveTaskListGroup() {
  if (state.taskListGroupSaving) {
    return;
  }
  const name = state.taskListGroupDraft.trim();
  if (!name) {
    closeTaskListGroupEditor();
    return;
  }
  if (Array.from(name).length > 80) {
    state.taskListGroupError = "分组名称不能超过 80 个字符";
    renderTaskListGroups();
    focusTaskListGroupInput();
    return;
  }
  state.taskListGroupSaving = true;
  state.taskListGroupError = "";
  renderTaskListGroups();
  try {
    const result = await api("/api/v1/task-list-groups", { method: "POST", body: { name } });
    state.taskListGroups = [...state.taskListGroups, result.task_list_group];
    closeTaskListGroupEditor();
  } catch (error) {
    state.taskListGroupSaving = false;
    state.taskListGroupError = error.status === 409 ? "分组名称已存在" : "分组保存失败，请重试";
    renderTaskListGroups();
    focusTaskListGroupInput();
  }
}

function bindTaskListGroupEditor() {
  on(elements.taskListGroupAddButton, "click", openTaskListGroupEditor);
  on(elements.taskListGroupInput, "input", (event) => {
    state.taskListGroupDraft = event.target.value;
    state.taskListGroupError = "";
  });
  on(elements.taskListGroupInput, "blur", (event) => {
    if (event.relatedTarget === elements.taskListGroupAddButton) {
      focusTaskListGroupInput();
      return;
    }
    void saveTaskListGroup();
  });
  on(elements.taskListGroupInput, "keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      void saveTaskListGroup();
    }
    if (event.key === "Escape") {
      event.preventDefault();
      closeTaskListGroupEditor();
    }
  });
}
```

Call `bindTaskListGroupEditor()` once from `init()`.

- [ ] **Step 5: Preserve HTTP status and reset state on logout**

In `api()`, add `error.status = response.status` before throwing. In the logout handler, reset the five task-list group state fields and call `renderTaskListGroups()`. This prevents one signed-in user’s groups or unfinished draft from appearing for the next user.

- [ ] **Step 6: Run the focused interaction tests and verify GREEN**

Run:

```powershell
node --test --test-name-pattern="task list group (state|interaction|persistence)" frontend\tests\ui-design-system.test.mjs
```

Expected: all matching tests pass.

- [ ] **Step 7: Commit frontend behavior**

```powershell
git add frontend/app.js frontend/tests/ui-design-system.test.mjs
git commit -m "feat: save inline task list groups"
```

### Task 6: Full verification and browser acceptance

**Files:**
- Verify: `backend/internal/domain/models.go`
- Verify: `backend/internal/store/interface.go`
- Verify: `backend/internal/store/memory.go`
- Verify: `backend/internal/store/store_test.go`
- Verify: `backend/internal/store/mysql_cli.go`
- Verify: `backend/internal/store/mysql_cli_test.go`
- Verify: `backend/internal/app/app.go`
- Verify: `backend/internal/app/app_test.go`
- Verify: `backend/internal/docs/openapi.go`
- Verify: `backend/migrations/001_initial_schema.sql`
- Verify: `frontend/index.html`
- Verify: `frontend/styles-ui-system.css`
- Verify: `frontend/app.js`
- Verify: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Format Go changes**

Run from `backend`:

```powershell
gofmt -w internal/domain/models.go internal/store/interface.go internal/store/memory.go internal/store/store_test.go internal/store/mysql_cli.go internal/store/mysql_cli_test.go internal/app/app.go internal/app/app_test.go internal/docs/openapi.go
```

- [ ] **Step 2: Run the complete backend suite**

Run from `backend`:

```powershell
$env:GOCACHE = (Resolve-Path '..').Path + '\.cache\go-build'
go test ./...
```

Expected: all Go packages pass.

- [ ] **Step 3: Run the complete frontend suite**

Run from the repository root:

```powershell
node --test frontend\tests\ui-design-system.test.mjs frontend\tests\login-tech-background.test.mjs
```

Expected: all Node tests pass with `fail 0`.

- [ ] **Step 4: Verify migration and diff scope**

Run:

```powershell
git diff --check
git status --short
git diff --stat HEAD~5..HEAD
```

Expected: no new whitespace errors; changes are limited to the files listed in this plan.

- [ ] **Step 5: Perform browser acceptance against the local backend**

Start the backend in intentional memory mode with `go run ./cmd/server`, then verify:

1. Log in as Alice and open Task Center.
2. Click `+`; exactly one focused “新建分组” input appears under “任务清单”.
3. Type `Sprint`, click blank space, and verify `Sprint` becomes a saved group item.
4. Refresh and verify `Sprint` reloads for Alice.
5. Try ` sprint ` and verify “分组名称已存在” remains beside the input.
6. Verify empty input and `Esc` do not create a group; verify `Enter` does.
7. Switch projects and verify the group stays visible.
8. Log out, log in as Bob, and verify Alice’s group is absent.
9. Verify the editor and error text do not overflow the 210px context sidebar.

- [ ] **Step 6: Commit formatting or verification-only corrections if needed**

If `gofmt` changed tracked files after the task commits, commit only those formatting changes:

```powershell
git add backend/internal/domain/models.go backend/internal/store/interface.go backend/internal/store/memory.go backend/internal/store/store_test.go backend/internal/store/mysql_cli.go backend/internal/store/mysql_cli_test.go backend/internal/app/app.go backend/internal/app/app_test.go backend/internal/docs/openapi.go
git commit -m "chore: format task list group implementation"
```
