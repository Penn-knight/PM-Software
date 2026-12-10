# 缺陷名称右键操作菜单 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在缺陷名称上提供与任务中心一致的“分享、编辑、删除”右键菜单，并补齐缺陷深链恢复和权限受控的软删除能力。

**Architecture:** 前端新增独立的缺陷菜单 DOM 与状态，但复用任务中心现有菜单 CSS；缺陷名称按钮是唯一触发点，编辑复用 `openBugEditor`，分享通过 `?bug=<id>` 恢复，删除调用新的缺陷 DELETE API。后端沿用 `UpdateBug` 的权限判断，在 MemoryStore 与 MySQL 中统一实现软删除，并通过 HTTP 与 OpenAPI 暴露契约。

**Tech Stack:** 原生 HTML/CSS/JavaScript、Node.js `node:test`、Go `net/http`、MemoryStore、MySQL CLI Store、OpenAPI map 定义。

---

## 文件结构与职责

- `frontend/index.html`：新增唯一的 `bugContextMenu` 菜单壳，并更新入口缓存版本。
- `frontend/app.js`：给缺陷名称增加上下文菜单触发标识，管理菜单状态、键盘操作、分享恢复、编辑与删除分发。
- `frontend/tests/ui-design-system.test.mjs`：验证菜单结构、唯一触发范围、交互、深链与删除请求，并同步缓存契约。
- `backend/internal/store/interface.go`：声明 `DeleteBug` 存储契约。
- `backend/internal/store/memory.go`：记录缺陷软删除状态，并让读取和更新忽略已删除缺陷。
- `backend/internal/store/store_test.go`：验证内存存储权限、软删除和关联数据保留。
- `backend/internal/store/mysql_cli.go`：实现 MySQL 缺陷软删除 SQL、影响行校验与活动记录。
- `backend/internal/store/mysql_cli_test.go`：验证删除 SQL 和影响行解析。
- `backend/internal/app/app.go`：为 `/api/v1/bugs/{bugID}` 增加 DELETE 路由和处理函数。
- `backend/internal/app/app_test.go`：验证 HTTP 权限、删除后不可见和活动记录。
- `backend/internal/docs/openapi.go`：发布缺陷删除 OpenAPI 操作。
- `backend/internal/docs/openapi_test.go`：锁定缺陷 DELETE 契约。

> 工作区目前存在与本功能无关的既有修改。每次提交前必须执行 `git status --short` 和针对文件的 `git diff`；只有当待提交差异完全属于本功能时才执行计划中的 `git add`/`git commit`。若同一文件混有无法安全分离的用户改动，保留工作区修改并跳过该次代码提交，不得覆盖或顺带提交。

### Task 1: MemoryStore 缺陷软删除契约

**Files:**
- Modify: `backend/internal/store/interface.go:80-85`
- Modify: `backend/internal/store/memory.go:198-285`
- Modify: `backend/internal/store/memory.go:2710-2945`
- Test: `backend/internal/store/store_test.go`

- [ ] **Step 1: 写入失败的内存存储测试**

在 `backend/internal/store/store_test.go` 增加：

```go
func TestMemoryDeleteBugSoftDeletesAndPreservesRelatedData(t *testing.T) {
	subject := store.NewMemoryStore()
	alice := mustAuthenticate(t, subject, "alice", "alice123")
	bug, err := subject.CreateBug(store.CreateBugInput{ProjectID: 1, Title: "delete me", AssigneeID: alice.ID}, alice)
	if err != nil { t.Fatal(err) }
	if _, err := subject.CreateComment(store.CreateCommentInput{ProjectID: 1, TargetType: "bug", TargetID: bug.ID, Content: "keep comment"}, alice); err != nil { t.Fatal(err) }
	if _, err := subject.CreateAttachment(store.CreateAttachmentInput{ProjectID: 1, TargetType: "bug", TargetID: bug.ID, FileName: "keep.txt", FileSize: 4, StorageKey: "bugs/keep.txt"}, alice); err != nil { t.Fatal(err) }

	deleted, err := subject.DeleteBug(bug.ID, alice)
	if err != nil || deleted.ID != bug.ID { t.Fatalf("DeleteBug = (%+v, %v)", deleted, err) }
	if _, ok := subject.BugByID(bug.ID); ok { t.Fatal("deleted bug remains visible by ID") }
	for _, item := range subject.ListBugs(1) {
		if item.ID == bug.ID { t.Fatal("deleted bug remains visible in list") }
	}
	if got := subject.ListComments("bug", bug.ID); len(got) != 1 { t.Fatalf("comments after delete = %d, want 1", len(got)) }
	if got := subject.ListAttachments("bug", bug.ID); len(got) != 1 { t.Fatalf("attachments after delete = %d, want 1", len(got)) }
	if _, err := subject.UpdateBug(bug.ID, store.UpdateBugInput{Title: "revive"}, alice); !errors.Is(err, store.ErrNotFound) { t.Fatalf("UpdateBug after delete error = %v", err) }
	if _, err := subject.DeleteBug(bug.ID, alice); !errors.Is(err, store.ErrNotFound) { t.Fatalf("second DeleteBug error = %v", err) }
	found := false
	for _, log := range subject.ListActivityLogs(1) {
		found = found || (log.TargetType == "bug" && log.TargetID == bug.ID && log.Action == "deleted")
	}
	if !found { t.Fatal("missing bug deleted activity") }
}

func TestMemoryDeleteBugUsesUpdatePermission(t *testing.T) {
	subject := store.NewMemoryStore()
	alice := mustAuthenticate(t, subject, "alice", "alice123")
	bob := mustAuthenticate(t, subject, "bob", "bob123")
	bug, err := subject.CreateBug(store.CreateBugInput{ProjectID: 1, Title: "protected", AssigneeID: alice.ID}, alice)
	if err != nil { t.Fatal(err) }
	if _, err := subject.DeleteBug(bug.ID, bob); !errors.Is(err, store.ErrUnauthorized) { t.Fatalf("DeleteBug outsider error = %v", err) }
	if _, ok := subject.BugByID(bug.ID); !ok { t.Fatal("unauthorized delete removed bug") }
}
```

- [ ] **Step 2: 运行测试并确认因缺少 `DeleteBug` 而失败**

```powershell
Set-Location backend
go test ./internal/store -run 'TestMemoryDeleteBug' -count=1
```

Expected: FAIL，提示 `DeleteBug undefined` 或 Store 缺少该方法。

- [ ] **Step 3: 增加 Store 契约与 MemoryStore 最小实现**

在 `backend/internal/store/interface.go` 的缺陷方法组中加入：

```go
DeleteBug(bugID int64, actor domain.User) (domain.Bug, error)
```

在 `MemoryStore` 和 `NewMemoryStore` 中分别加入：

```go
deletedBugIDs map[int64]time.Time
```

```go
deletedBugIDs: make(map[int64]time.Time),
```

增加统一锁内读取，并让 `BugByID`、`UpdateBug`、`UpdateBugStatus`、`UpdateBugAssignee` 使用 `bugByIDLocked`：

```go
func (store *MemoryStore) bugByIDLocked(id int64) (domain.Bug, bool) {
	if _, deleted := store.deletedBugIDs[id]; deleted { return domain.Bug{}, false }
	bug, ok := store.bugs[id]
	return bug, ok
}

func (store *MemoryStore) BugByID(id int64) (domain.Bug, bool) {
	store.mu.RLock()
	defer store.mu.RUnlock()
	bug, ok := store.bugByIDLocked(id)
	return cloneBug(bug), ok
}
```

`ListBugs` 的循环先跳过软删除项：

```go
for _, bug := range store.bugs {
	if _, deleted := store.deletedBugIDs[bug.ID]; deleted { continue }
	if bug.ProjectID == projectID {
		copied := cloneBug(bug)
		copied.Attachments = append([]domain.Attachment{}, attachmentsByBugID[bug.ID]...)
		bugs = append(bugs, copied)
	}
}
```

新增删除方法：

```go
func (store *MemoryStore) DeleteBug(bugID int64, actor domain.User) (domain.Bug, error) {
	store.mu.Lock()
	defer store.mu.Unlock()
	bug, ok := store.bugByIDLocked(bugID)
	if !ok { return domain.Bug{}, ErrNotFound }
	if !store.canUpdateWorkItemLocked(actor, bug.ProjectID, bug.AssigneeID) { return domain.Bug{}, ErrUnauthorized }
	store.deletedBugIDs[bugID] = time.Now().UTC()
	store.appendActivityLocked(bug.ProjectID, actor.ID, "bug", bug.ID, "deleted", bug.Title, "")
	return cloneBug(bug), nil
}
```

- [ ] **Step 4: 运行内存存储测试**

```powershell
Set-Location backend
go test ./internal/store -run 'TestMemoryDeleteBug' -count=1
```

Expected: PASS。

- [ ] **Step 5: 检查并提交该后端检查点**

```powershell
git status --short
git diff -- backend/internal/store/interface.go backend/internal/store/memory.go backend/internal/store/store_test.go
git add -- backend/internal/store/interface.go backend/internal/store/memory.go backend/internal/store/store_test.go
git commit -m "feat: add memory bug soft deletion"
```

### Task 2: MySQL 缺陷软删除

**Files:**
- Modify: `backend/internal/store/mysql_cli.go:2088-2165`
- Modify: `backend/internal/store/mysql_cli.go:3862-3884`
- Test: `backend/internal/store/mysql_cli_test.go`

- [ ] **Step 1: 写入失败的 SQL 生成与影响行测试**

```go
func TestSoftDeleteBugSQLReportsAffectedRows(t *testing.T) {
	sql := softDeleteBugSQL(42, 7)
	for _, fragment := range []string{"UPDATE bugs SET deleted_at = NOW(), updated_by = 7, updated_at = NOW()", "id = 42 AND deleted_at IS NULL", "SELECT ROW_COUNT() AS affected"} {
		if !strings.Contains(sql, fragment) { t.Fatalf("softDeleteBugSQL() = %q, missing %q", sql, fragment) }
	}
	if got, err := bugDeleteAffectedRows([]map[string]string{{"affected": "1"}}); err != nil || got != 1 { t.Fatalf("bugDeleteAffectedRows = (%d, %v)", got, err) }
	if _, err := bugDeleteAffectedRows(nil); err == nil { t.Fatal("bugDeleteAffectedRows(nil) error = nil") }
}
```

- [ ] **Step 2: 运行测试并确认缺少函数**

```powershell
Set-Location backend
go test ./internal/store -run 'TestSoftDeleteBugSQLReportsAffectedRows' -count=1
```

Expected: FAIL，提示 `softDeleteBugSQL` 或 `bugDeleteAffectedRows` 未定义。

- [ ] **Step 3: 实现 SQL、影响行解析与 `MySQLCLIStore.DeleteBug`**

```go
func softDeleteBugSQL(bugID, actorID int64) string {
	return fmt.Sprintf("UPDATE bugs SET deleted_at = NOW(), updated_by = %d, updated_at = NOW() WHERE id = %d AND deleted_at IS NULL; SELECT ROW_COUNT() AS affected", actorID, bugID)
}

func bugDeleteAffectedRows(rows []map[string]string) (int64, error) {
	if len(rows) == 0 { return 0, errors.New("missing bug delete affected rows") }
	affected, err := strconv.ParseInt(strings.TrimSpace(rows[len(rows)-1]["affected"]), 10, 64)
	if err != nil || affected < 0 { return 0, errors.New("invalid bug delete affected rows") }
	return affected, nil
}

func (store *MySQLCLIStore) DeleteBug(bugID int64, actor domain.User) (domain.Bug, error) {
	bug, ok := store.BugByID(bugID)
	if !ok { return domain.Bug{}, ErrNotFound }
	if !store.canUpdateWorkItem(actor, bug.ProjectID, bug.AssigneeID) { return domain.Bug{}, ErrUnauthorized }
	rows, err := store.queryRows(softDeleteBugSQL(bugID, actor.ID))
	if err != nil { return domain.Bug{}, normalizeMySQLError(err) }
	affected, err := bugDeleteAffectedRows(rows)
	if err != nil { return domain.Bug{}, err }
	if affected == 0 { return domain.Bug{}, ErrNotFound }
	if affected != 1 { return domain.Bug{}, errors.New("unexpected bug delete affected rows") }
	store.appendActivity(bug.ProjectID, actor.ID, "bug", bug.ID, "deleted", bug.Title, "")
	return bug, nil
}
```

- [ ] **Step 4: 运行 MySQL 存储测试和编译检查**

```powershell
Set-Location backend
go test ./internal/store -run 'TestSoftDeleteBugSQLReportsAffectedRows' -count=1
go test ./internal/store -count=1
```

Expected: PASS。

- [ ] **Step 5: 检查并提交 MySQL 检查点**

```powershell
git status --short
git diff -- backend/internal/store/mysql_cli.go backend/internal/store/mysql_cli_test.go
git add -- backend/internal/store/mysql_cli.go backend/internal/store/mysql_cli_test.go
git commit -m "feat: add mysql bug soft deletion"
```

### Task 3: 缺陷 DELETE HTTP 与 OpenAPI 契约

**Files:**
- Modify: `backend/internal/app/app.go:3133-3249`
- Test: `backend/internal/app/app_test.go`
- Modify: `backend/internal/docs/openapi.go:482-511`
- Test: `backend/internal/docs/openapi_test.go:226-254`

- [ ] **Step 1: 写入失败的 HTTP 删除测试**

```go
func TestBugDeleteUsesUpdatePermissionAndSoftHidesResource(t *testing.T) {
	server := app.NewTestServer()
	aliceToken := login(t, server, "alice", "alice123")
	bobToken := login(t, server, "bob", "bob123")
	created := postJSON(t, server, "/api/v1/projects/1/bugs", map[string]any{"title": "delete through api", "assignee_id": 2}, aliceToken)
	bugID := int(created["bug"].(map[string]any)["id"].(float64))

	forbidden := request(t, server, http.MethodDelete, "/api/v1/bugs/"+itoa(bugID), nil, bobToken)
	if forbidden.Code != http.StatusForbidden { t.Fatalf("outsider delete status = %d, want 403; body = %s", forbidden.Code, forbidden.Body.String()) }
	deleted := request(t, server, http.MethodDelete, "/api/v1/bugs/"+itoa(bugID), nil, aliceToken)
	if deleted.Code != http.StatusOK { t.Fatalf("owner delete status = %d, want 200; body = %s", deleted.Code, deleted.Body.String()) }
	if detail := request(t, server, http.MethodGet, "/api/v1/bugs/"+itoa(bugID), nil, aliceToken); detail.Code != http.StatusNotFound { t.Fatalf("deleted detail status = %d, want 404", detail.Code) }
	for _, item := range getJSON(t, server, "/api/v1/projects/1/bugs", aliceToken)["bugs"].([]any) {
		if int(item.(map[string]any)["id"].(float64)) == bugID { t.Fatal("deleted bug remains in project list") }
	}
	logs := getJSON(t, server, "/api/v1/projects/1/activity-logs?target_type=bug", aliceToken)["activity_logs"].([]any)
	found := false
	for _, item := range logs {
		log := item.(map[string]any)
		found = found || (log["action"] == "deleted" && int(log["target_id"].(float64)) == bugID)
	}
	if !found { t.Fatalf("activity logs = %v, want deleted bug entry", logs) }
}
```

- [ ] **Step 2: 写入失败的 OpenAPI 测试**

```go
func TestDeleteBugOpenAPIContract(t *testing.T) {
	paths := docs.OpenAPISpec()["paths"].(map[string]any)
	item := paths["/api/v1/bugs/{bugId}"].(map[string]any)
	operation, ok := item["delete"].(map[string]any)
	if !ok { t.Fatal("missing delete bug operation") }
	if operation["operationId"] != "deleteBug" { t.Fatalf("operationId = %v, want deleteBug", operation["operationId"]) }
	responses := operation["responses"].(map[string]any)
	for _, status := range []string{"200", "401", "403", "404", "500"} {
		if _, ok := responses[status]; !ok { t.Fatalf("missing %s response", status) }
	}
}
```

- [ ] **Step 3: 运行两个测试并确认路由和契约缺失**

```powershell
Set-Location backend
go test ./internal/app -run 'TestBugDeleteUsesUpdatePermissionAndSoftHidesResource' -count=1
go test ./internal/docs -run 'TestDeleteBugOpenAPIContract' -count=1
```

Expected: HTTP 测试得到 404，OpenAPI 测试提示缺少 delete operation。

- [ ] **Step 4: 增加 DELETE 路由和处理函数**

在 `bugResource` 的单资源分支加入：

```go
if len(parts) == 1 && r.Method == http.MethodDelete {
	app.bugDelete(w, r, id)
	return
}
```

在 `bugUpdate` 后加入：

```go
func (app *App) bugDelete(w http.ResponseWriter, r *http.Request, bugID int64) {
	user, ok := app.currentUser(w, r)
	if !ok { return }
	bug, err := app.store.DeleteBug(bugID, user)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"bug": bug})
}
```

- [ ] **Step 5: 发布 OpenAPI 删除操作**

在 `/api/v1/bugs/{bugId}` map 中加入：

```go
"delete": map[string]any{
	"tags": []string{"Bugs"}, "summary": "删除缺陷", "operationId": "deleteBug",
	"parameters": []map[string]any{{"name": "bugId", "in": "path", "required": true, "schema": map[string]any{"type": "integer"}}},
	"responses": map[string]any{
		"200": bugJSONResponse("缺陷删除成功", bugResponseSchema()),
		"401": bugErrorResponse("需要认证"),
		"403": bugErrorResponse("没有删除该缺陷的权限"),
		"404": bugErrorResponse("缺陷不存在"),
		"500": bugErrorResponse("缺陷服务暂时不可用"),
	},
},
```

- [ ] **Step 6: 运行后端目标测试与全量测试**

```powershell
Set-Location backend
go test ./internal/app -run 'TestBugDeleteUsesUpdatePermissionAndSoftHidesResource' -count=1
go test ./internal/docs -run 'TestDeleteBugOpenAPIContract' -count=1
go test ./... -count=1
```

Expected: PASS。

- [ ] **Step 7: 检查并提交 HTTP/OpenAPI 检查点**

```powershell
git status --short
git diff -- backend/internal/app/app.go backend/internal/app/app_test.go backend/internal/docs/openapi.go backend/internal/docs/openapi_test.go
git add -- backend/internal/app/app.go backend/internal/app/app_test.go backend/internal/docs/openapi.go backend/internal/docs/openapi_test.go
git commit -m "feat: expose bug delete endpoint"
```

### Task 4: 缺陷菜单壳与唯一名称触发标识

**Files:**
- Modify: `frontend/index.html:3011-3031`
- Modify: `frontend/app.js:503-507`
- Modify: `frontend/app.js:11212-11223`
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: 写入失败的菜单结构和触发范围测试**

```js
test("bug title context menu reuses the task-center action shell", () => {
  const start = uncommentedHtml.search(/<div\b(?=[^>]*\bid=["']bugContextMenu["'])/i);
  const menu = extractBalancedHtmlElement(uncommentedHtml, start, "div");
  assert.notEqual(menu, "", "the bug context menu shell must exist");
  assert.match(menu, /^<div\b(?=[^>]*\bclass=["'][^"']*\btask-context-menu\b)(?=[^>]*\brole=["']menu["'])(?=[^>]*\bhidden)/i);
  const actions = [...menu.matchAll(/data-bug-context-action=["']([^"']+)["'][^>]*>[\s\S]*?<span>([^<]+)<\/span>/gi)].map((match) => [match[1], match[2].trim()]);
  assert.deepEqual(actions, [["share", "分享"], ["edit", "编辑"], ["delete", "删除"]]);
  assert.match(menu, /task-context-menu__item--danger[^>]*data-bug-context-action=["']delete["']/i);
});

test("only the rendered bug name receives the context-menu trigger", () => {
  const body = extractFunctionBody(appJs, /function\s+renderBugFixedFieldCell\s*\([^)]*\)\s*\{/);
  assert.match(body, /key\s*===\s*["']name["'][\s\S]*data-bug-context-id/);
  assert.match(body, /data-edit-bug/);
  assert.doesNotMatch(body, /key\s*===\s*["'](?:images|attachments|severity|status|priority)["'][\s\S]{0,300}data-bug-context-id/);
});
```

- [ ] **Step 2: 运行测试并确认菜单和触发标识缺失**

```powershell
node --test --test-name-pattern="bug title context menu|rendered bug name" frontend/tests/ui-design-system.test.mjs
```

Expected: FAIL，提示找不到 `bugContextMenu` 或 `data-bug-context-id`。

- [ ] **Step 3: 新增菜单 DOM，并完全复用任务中心 CSS 类**

在 `taskContextMenu` 后新增：

```html
<div id="bugContextMenu" class="task-context-menu" role="menu" hidden>
  <button type="button" class="task-context-menu__item" role="menuitem" data-bug-context-action="share">
    <svg class="task-context-menu__icon" viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="M10.5 2.5 14 5.75 10.5 9V6.9H7.75a4.25 4.25 0 0 0-4.25 4.25v.35A5.8 5.8 0 0 1 9.3 5.3h1.2V2.5Z" fill="currentColor"/><path d="M3 13.5h8.5" fill="none" stroke="currentColor" stroke-linecap="round"/></svg><span>分享</span>
  </button>
  <button type="button" class="task-context-menu__item" role="menuitem" data-bug-context-action="edit">
    <svg class="task-context-menu__icon" viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="m3 11.7-.5 2.3 2.3-.5 7.1-7.1a1.25 1.25 0 0 0-1.8-1.8L3 11.7Z" fill="none" stroke="currentColor" stroke-linejoin="round"/><path d="m9.4 5.3 1.8 1.8" fill="none" stroke="currentColor" stroke-linecap="round"/></svg><span>编辑</span>
  </button>
  <button type="button" class="task-context-menu__item task-context-menu__item--danger" role="menuitem" data-bug-context-action="delete">
    <svg class="task-context-menu__icon" viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="M3.5 4.5h9M6 2.5h4m-5.5 2v9h7v-9" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"/><path d="M6.75 7v4m2.5-4v4" fill="none" stroke="currentColor" stroke-linecap="round"/></svg><span>删除</span>
  </button>
</div>
```

在 `elements` 中加入：

```js
bugContextMenu: $("#bugContextMenu"),
```

仅给缺陷名称按钮增加触发 ID：

```js
return cell(`<button class="bug-list-detail-entry" type="button" data-edit-bug="${escapeValue(editableBugID)}" data-bug-context-id="${escapeValue(editableBugID)}" aria-label="${escapeValue(`编辑缺陷 ${row.number}`)}">${escapeText(row.name)}</button>`);
```

- [ ] **Step 4: 运行菜单结构测试**

```powershell
node --test --test-name-pattern="bug title context menu|rendered bug name" frontend/tests/ui-design-system.test.mjs
```

Expected: PASS。

- [ ] **Step 5: 检查前端结构差异**

```powershell
git status --short
git diff -- frontend/index.html frontend/app.js frontend/tests/ui-design-system.test.mjs
```

先不提交；Task 5 与 Task 6 会继续修改相同文件，完成后统一提交，避免交付半成品菜单。

### Task 5: 缺陷菜单交互、分享恢复、编辑与删除

**Files:**
- Modify: `frontend/app.js:6370-6407`
- Modify: `frontend/app.js:7778-7813`
- Modify: `frontend/app.js:11503-11546`
- Modify: `frontend/app.js:12572-12934`
- Modify: `frontend/app.js:15388-15434`
- Modify: `frontend/app.js:15891-15921`
- Modify: `frontend/app.js:16123-16175`
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: 写入失败的行为契约测试**

```js
test("bug title context menu implements task-center parity", () => {
  assert.match(appJs, /bugContextMenu\s*:\s*\$\(\s*["']#bugContextMenu["']\s*\)/);
  assert.match(appJs, /on\(\s*elements\.bugRows\s*,\s*["']contextmenu["'][\s\S]{0,700}closest\(\s*["']\[data-bug-context-id\]["']\s*\)[\s\S]{0,300}event\.preventDefault\(\)/);
  assert.match(appJs, /function\s+openBugContextMenu\s*\([\s\S]{0,1800}window\.innerWidth[\s\S]{0,800}window\.innerHeight/);
  assert.match(appJs, /on\(\s*elements\.bugRows\s*,\s*["']keydown["'][\s\S]{0,900}ContextMenu[\s\S]{0,300}F10/);
  assert.match(appJs, /on\(\s*elements\.bugContextMenu\s*,\s*["']keydown["'][\s\S]{0,1800}ArrowDown[\s\S]{0,700}Home[\s\S]{0,700}End[\s\S]{0,700}Enter/);
  assert.match(appJs, /document\.addEventListener\(\s*["']pointerdown["'][\s\S]{0,700}elements\.bugContextMenu[\s\S]{0,500}closeBugContextMenu/);
  assert.match(appJs, /window\.addEventListener\(\s*["']resize["'][\s\S]{0,300}closeBugContextMenu/);
  assert.match(appJs, /window\.addEventListener\(\s*["']scroll["'][\s\S]{0,300}closeBugContextMenu/);
  assert.match(appJs, /function\s+shareBugContextLink\s*\([\s\S]{0,1000}searchParams\.set\(\s*["']bug["'][\s\S]{0,800}navigator\.clipboard\.writeText/);
  assert.match(appJs, /function\s+getBugIDFromShareLink\s*\([\s\S]{0,500}get\(\s*["']bug["']\s*\)/);
  assert.match(appJs, /async\s+function\s+restoreBugEditorFromShareLink\s*\([\s\S]{0,2600}`\/api\/v1\/bugs\/\$\{bugID\}`[\s\S]{0,1800}switchActiveProject[\s\S]{0,1000}openBugEditor\(\s*bugID\s*\)/);
  assert.match(appJs, /async\s+function\s+handleBugContextMenuAction\s*\([\s\S]{0,2400}openBugEditor\(\s*bugID\s*\)[\s\S]{0,2400}`\/api\/v1\/bugs\/\$\{bugID\}`\s*,\s*\{\s*method\s*:\s*["']DELETE["']/);
  assert.match(appJs, /确定删除此缺陷吗？删除后将不再显示在缺陷列表中。/);
  assert.match(appJs, /writeLog\(\s*["']缺陷已删除["']\s*\)/);
});
```

- [ ] **Step 2: 运行测试并确认行为缺失**

```powershell
node --test --test-name-pattern="bug title context menu implements task-center parity" frontend/tests/ui-design-system.test.mjs
```

Expected: FAIL，提示缺少打开函数、分享恢复或删除分发。

- [ ] **Step 3: 增加独立菜单状态与生命周期**

在任务菜单状态附近加入：

```js
let bugContextBugID = 0;
let bugContextReturnFocus = null;
let bugShareRestoreKey = "";
let bugShareRestoreSequence = 0;
```

增加：

```js
function bugContextMenuItems() {
  return $$('[data-bug-context-action]', elements.bugContextMenu);
}

function closeBugContextMenu({ restoreFocus = true } = {}) {
  const menu = elements.bugContextMenu;
  if (!menu || menu.hidden) return;
  menu.hidden = true;
  menu.style.left = "";
  menu.style.top = "";
  const returnFocus = bugContextReturnFocus;
  bugContextBugID = 0;
  bugContextReturnFocus = null;
  if (restoreFocus && returnFocus?.isConnected) returnFocus.focus();
}

function openBugContextMenu(trigger, clientX, clientY) {
  const menu = elements.bugContextMenu;
  const bugID = Number(trigger?.dataset.bugContextId);
  if (!menu || !Number.isSafeInteger(bugID) || bugID <= 0) return;
  closeTaskContextMenu({ restoreFocus: false });
  bugContextBugID = bugID;
  bugContextReturnFocus = trigger;
  menu.hidden = false;
  menu.style.left = "0px";
  menu.style.top = "0px";
  const margin = 8;
  const maxLeft = Math.max(margin, window.innerWidth - menu.offsetWidth - margin);
  const maxTop = Math.max(margin, window.innerHeight - menu.offsetHeight - margin);
  menu.style.left = `${Math.max(margin, Math.min(clientX, maxLeft))}px`;
  menu.style.top = `${Math.max(margin, Math.min(clientY, maxTop))}px`;
  bugContextMenuItems()[0]?.focus();
}

async function shareBugContextLink(bugID) {
  const url = new URL(window.location.href);
  url.searchParams.set("bug", String(bugID));
  try {
    if (!navigator.clipboard?.writeText) throw new Error("Clipboard unavailable");
    await navigator.clipboard.writeText(url.href);
    writeLog("缺陷链接已复制");
  } catch {
    window.prompt("复制缺陷链接", url.href);
    writeLog("复制失败，请手动复制链接", true);
  }
}
```

`renderBugs` 重绘前调用：

```js
closeBugContextMenu({ restoreFocus: false });
```

- [ ] **Step 4: 增加名称右键、键盘和关闭事件**

```js
on(elements.bugRows, "contextmenu", (event) => {
  const trigger = event.target.closest("[data-bug-context-id]");
  if (!trigger || !elements.bugRows?.contains(trigger)) return;
  event.preventDefault();
  openBugContextMenu(trigger, event.clientX, event.clientY);
});

on(elements.bugRows, "keydown", (event) => {
  const trigger = event.target.closest("[data-bug-context-id]");
  if (!trigger || !elements.bugRows?.contains(trigger)) return;
  if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return;
  event.preventDefault();
  const rect = trigger.getBoundingClientRect();
  openBugContextMenu(trigger, rect.left, rect.bottom);
});

on(elements.bugContextMenu, "keydown", (event) => {
  const items = bugContextMenuItems();
  const activeIndex = items.indexOf(document.activeElement);
  if (event.key === "Escape") {
    event.preventDefault();
    event.stopPropagation();
    closeBugContextMenu();
    return;
  }
  if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
    event.preventDefault();
    if (!items.length) return;
    const nextIndex = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : (activeIndex + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
    items[nextIndex].focus();
    return;
  }
  if ((event.key === "Enter" || event.key === " " || event.key === "Spacebar") && activeIndex >= 0) {
    event.preventDefault();
    items[activeIndex].click();
  }
});

document.addEventListener("pointerdown", (event) => {
  const menu = elements.bugContextMenu;
  if (!menu || menu.hidden || menu.contains(event.target)) return;
  closeBugContextMenu();
});

window.addEventListener("resize", () => closeBugContextMenu({ restoreFocus: false }));
window.addEventListener("scroll", () => closeBugContextMenu({ restoreFocus: false }), true);
```

在全局 Escape 分支中、任务菜单判断之前加入：

```js
if (!elements.bugContextMenu?.hidden && event.key === "Escape") {
  closeBugContextMenu();
  return;
}
```

- [ ] **Step 5: 增加缺陷分享深链解析与恢复**

```js
function getBugIDFromShareLink() {
  const bugID = Number(new URLSearchParams(window.location.search).get("bug"));
  return Number.isSafeInteger(bugID) && bugID > 0 ? bugID : 0;
}

async function restoreBugEditorFromShareLink({ force = false } = {}) {
  const params = new URLSearchParams(window.location.search);
  const bugID = getBugIDFromShareLink();
  if (!bugID) {
    bugShareRestoreSequence += 1;
    if (params.has("bug")) writeLog("缺陷链接无效", true);
    bugShareRestoreKey = "";
    return;
  }
  if (!force && bugShareRestoreKey === String(bugID)) return;
  const sequence = ++bugShareRestoreSequence;
  bugShareRestoreKey = String(bugID);
  try {
    const result = await api(`/api/v1/bugs/${bugID}`);
    if (sequence !== bugShareRestoreSequence) return;
    if (!result?.bug || Number(result.bug.id) !== bugID) {
      bugShareRestoreKey = "";
      writeLog("缺陷链接无效", true);
      return;
    }
    const projectID = Number(result.bug.project_id);
    if (!Number.isSafeInteger(projectID) || projectID <= 0) {
      bugShareRestoreKey = "";
      writeLog("缺陷链接无效", true);
      return;
    }
    if (projectID !== Number(state.activeProjectId)) await switchActiveProject(projectID);
    if (sequence !== bugShareRestoreSequence || projectID !== Number(state.activeProjectId)) return;
    const existingIndex = state.bugs.findIndex((bug) => Number(bug.id) === bugID);
    if (existingIndex >= 0) state.bugs[existingIndex] = result.bug;
    else state.bugs = [...state.bugs, result.bug];
    setView("bugs");
    openBugEditor(bugID);
  } catch {
    if (sequence === bugShareRestoreSequence && bugShareRestoreKey === String(bugID)) bugShareRestoreKey = "";
  }
}
```

在 `refreshAll` 的任务恢复后加入：

```js
await restoreBugEditorFromShareLink();
```

将 `popstate` 改为：

```js
window.addEventListener("popstate", () => {
  restoreTaskDetailFromShareLink({ force: true });
  restoreBugEditorFromShareLink({ force: true });
});
```

- [ ] **Step 6: 增加菜单动作分发**

```js
on(elements.bugContextMenu, "click", (event) => {
  const item = event.target.closest("[data-bug-context-action]");
  if (!item || !elements.bugContextMenu?.contains(item)) return;
  void handleBugContextMenuAction(item.dataset.bugContextAction);
});

function clearBugShareLink(bugID) {
  const url = new URL(window.location.href);
  if (String(url.searchParams.get("bug")) !== String(bugID)) return;
  url.searchParams.delete("bug");
  window.history.replaceState(window.history.state, "", url);
  bugShareRestoreSequence += 1;
  bugShareRestoreKey = "";
}

async function handleBugContextMenuAction(action) {
  const bugID = bugContextBugID;
  if (!Number.isSafeInteger(bugID) || bugID <= 0) {
    closeBugContextMenu();
    return;
  }
  if (action === "share") {
    closeBugContextMenu();
    await shareBugContextLink(bugID);
    return;
  }
  if (action === "edit") {
    closeBugContextMenu();
    openBugEditor(bugID);
    return;
  }
  if (action !== "delete") return;
  closeBugContextMenu();
  if (!window.confirm("确定删除此缺陷吗？删除后将不再显示在缺陷列表中。")) return;
  try {
    await api(`/api/v1/bugs/${bugID}`, { method: "DELETE" });
    clearBugShareLink(bugID);
    await refreshProjectWork();
    setTab("bug-list");
    writeLog("缺陷已删除");
  } catch {
    // api 已显示错误，当前列表保持不变。
  }
}
```

- [ ] **Step 7: 运行行为测试与语法检查**

```powershell
node --check frontend/app.js
node --test --test-name-pattern="bug title context menu" frontend/tests/ui-design-system.test.mjs
```

Expected: PASS。

### Task 6: 缓存契约、全量验证与前端提交

**Files:**
- Modify: `frontend/index.html:8-12,3054`
- Modify: `frontend/app.js:1-3`
- Modify: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: 先更新测试中的缓存版本并确认失败**

将测试里的当前版本常量和直接匹配值统一改为：

```js
const token = "20260824-bug-title-context-menu-v1";
```

```powershell
node --test --test-name-pattern="cache|stylesheet|entry|bug title context menu" frontend/tests/ui-design-system.test.mjs
```

Expected: FAIL，指出 `index.html` 或 `app.js` 仍使用旧版本。

- [ ] **Step 2: 更新所有本地入口资源版本**

将 `frontend/index.html` 中 5 个本地样式引用和 `app.js` 引用，以及 `frontend/app.js` 的 3 个静态模块 import，统一更新为：

```text
?v=20260824-bug-title-context-menu-v1
```

确认旧版本已清零：

```powershell
rg -n "20260824-bug-create-validation-hint-v1" frontend
```

Expected: 无输出。

- [ ] **Step 3: 运行前端目标测试**

```powershell
node --check frontend/app.js
node --test --test-name-pattern="bug title context menu|rendered bug name|cache|stylesheet|entry" frontend/tests/ui-design-system.test.mjs
```

Expected: 所有匹配到的测试 PASS。

- [ ] **Step 4: 运行完整验证**

```powershell
Set-Location backend
go test ./... -count=1
Set-Location ..
node --check frontend/app.js
node --test frontend/tests/*.test.mjs
```

Expected: 后端全部 PASS；前端本功能相关测试 PASS。若完整前端套件仍出现执行前已记录的日期面板基线失败，必须确认失败名称和输出与基线完全相同，且不得把它描述为本功能通过的证据。

- [ ] **Step 5: 手工浏览器验收**

1. 缺陷名称右键显示三项菜单，其他单元格右键仍是浏览器菜单。
2. 在窗口右侧和底部边缘打开时，菜单不会被截断。
3. 点击空白、按 Escape、滚动或调整窗口尺寸后菜单关闭。
4. ContextMenu 键与 Shift+F10 可打开菜单，方向键/Home/End/Enter 可操作。
5. 分享 URL 含正确 `bug` ID；刷新后切换到对应项目并打开编辑页。
6. 编辑打开刚才右键的缺陷。
7. 删除取消不改变数据；确认后缺陷从列表消失并提示“缺陷已删除”。
8. 无权限用户删除时列表保持不变并显示错误。

- [ ] **Step 6: 自查规格覆盖与差异质量**

```powershell
git diff --check
git status --short
git diff -- frontend/index.html frontend/app.js frontend/tests/ui-design-system.test.mjs backend/internal/store/interface.go backend/internal/store/memory.go backend/internal/store/mysql_cli.go backend/internal/app/app.go backend/internal/docs/openapi.go
```

确认没有恢复“操作”列、没有新增重复 CSS、没有覆盖既有用户改动。

- [ ] **Step 7: 在差异可安全分离时提交前端检查点**

```powershell
git add -- frontend/index.html frontend/app.js frontend/tests/ui-design-system.test.mjs
git commit -m "feat: add bug title context menu"
```

若这些文件含本功能开始前的用户改动，跳过提交并在交付说明中明确列出未提交文件。
