# 任务标题右键操作菜单 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在任务中心的任务标题上提供可用的右键“分享 / 编辑 / 删除”菜单，并支持任务深链和安全的软删除。

**Architecture:** 后端在现有任务资源上新增 `DELETE /api/v1/tasks/{id}`，存储层按既有任务更新权限执行软删除。前端使用一个共享浮层菜单承载右键操作；分享链接通过 `task` 查询参数恢复任务详情，编辑复用现有表单。

**Tech Stack:** Go `net/http`、内存和 MySQL 存储实现、原生 JavaScript、HTML/CSS、Go 测试、Node 测试。

---

## 文件结构

- `backend/internal/store/interface.go`：声明统一的 `DeleteTask` 存储契约。
- `backend/internal/store/memory.go`：测试服务器的任务软删除标记和可见性判断。
- `backend/internal/store/mysql_cli.go`：生产数据库的 `deleted_at` 更新及权限校验。
- `backend/internal/app/app.go`：DELETE 路由与 HTTP 响应。
- `backend/internal/app/app_test.go`：删除权限、列表和详情不可见的接口验证。
- `frontend/index.html`：共享右键菜单的语义化 HTML。
- `frontend/app.js`：菜单状态、定位、复制深链、删除、编辑与深链恢复。
- `frontend/styles-ui-system.css`：菜单的视觉与焦点样式。
- `frontend/tests/ui-design-system.test.mjs`：前端结构和关键交互的静态回归测试。

### Task 1: 先写删除接口的失败测试

**Files:**

- Modify: `backend/internal/app/app_test.go`

- [ ] **Step 1: 添加删除任务的端到端测试**

  在 `TestTaskLifecycleAndPermissions` 后新增以下测试；它约束任务负责人可删除、非项目成员不能删除、重复删除返回 404、删除后列表和详情均不可见：

  ```go
  func TestTaskDeleteUsesUpdatePermissionAndHidesTask(t *testing.T) {
      server := app.NewTestServer()
      adminToken := login(t, server, "admin", "admin123")
      aliceToken := login(t, server, "alice", "alice123")
      bobToken := login(t, server, "bob", "bob123")
      project := postJSON(t, server, "/api/v1/projects", map[string]any{
          "name": "任务删除项目", "code": "TASK-DELETE",
      }, adminToken)
      projectID := int(project["project"].(map[string]any)["id"].(float64))
      postJSON(t, server, "/api/v1/projects/"+itoa(projectID)+"/members", map[string]any{
          "user_id": 3, "role": "developer",
      }, adminToken)
      created := postJSON(t, server, "/api/v1/projects/"+itoa(projectID)+"/tasks", map[string]any{
          "title": "待删除任务", "type": "development", "priority": "P2", "assignee_id": 3,
      }, adminToken)
      taskID := int(created["task"].(map[string]any)["id"].(float64))
      path := "/api/v1/tasks/" + itoa(taskID)

      if resp := request(t, server, http.MethodDelete, path, nil, aliceToken); resp.Code != http.StatusForbidden {
          t.Fatalf("non-member delete status = %d, want 403", resp.Code)
      }
      if resp := request(t, server, http.MethodDelete, path, nil, bobToken); resp.Code != http.StatusOK {
          t.Fatalf("assignee delete status = %d, want 200; body = %s", resp.Code, resp.Body.String())
      }
      if resp := request(t, server, http.MethodGet, path, nil, adminToken); resp.Code != http.StatusNotFound {
          t.Fatalf("deleted task detail status = %d, want 404", resp.Code)
      }
      listed := getJSON(t, server, "/api/v1/projects/"+itoa(projectID)+"/tasks", adminToken)["tasks"].([]any)
      if len(listed) != 0 { t.Fatalf("deleted task remained visible: %v", listed) }
      if resp := request(t, server, http.MethodDelete, path, nil, adminToken); resp.Code != http.StatusNotFound {
          t.Fatalf("repeated delete status = %d, want 404", resp.Code)
      }
  }
  ```

- [ ] **Step 2: 运行测试确认失败**

  Run: `go test ./internal/app -run TestTaskDeleteUsesUpdatePermissionAndHidesTask -count=1`

  Expected: FAIL，因为任务资源尚未支持 DELETE。

### Task 2: 实现存储层软删除与 HTTP 路由

**Files:**

- Modify: `backend/internal/store/interface.go:43-48`
- Modify: `backend/internal/store/memory.go:174-260,1032-1045,1129-1210`
- Modify: `backend/internal/store/mysql_cli.go:863-930`
- Modify: `backend/internal/app/app.go:1907-2019`

- [ ] **Step 1: 为两个存储实现增加统一方法**

  在接口的任务方法中加入：

  ```go
  DeleteTask(taskID int64, actor domain.User) (domain.Task, error)
  ```

  在 `MemoryStore` 增加 `deletedTaskIDs map[int64]time.Time`，并在 `NewMemoryStore` 初始化。将读取逻辑收敛为：

  ```go
  func (store *MemoryStore) taskByIDLocked(id int64) (domain.Task, bool) {
      task, ok := store.tasks[id]
      if !ok || !store.deletedTaskIDs[id].IsZero() { return domain.Task{}, false }
      store.hydrateTaskFollowersLocked(&task)
      return task, true
  }
  ```

  让 `TaskByID`、`ListTasks` 以及直接读取任务的更新路径都通过该可见性判断，避免已删除任务再次被编辑。

- [ ] **Step 2: 实现与既有编辑一致的权限规则**

  内存实现使用 `canUpdateWorkItemLocked`；MySQL 实现使用 `canUpdateWorkItem`。两者均先读取未删除任务，权限不足返回 `ErrUnauthorized`，任务不存在或已删除返回 `ErrNotFound`。

  ```go
  func (store *MemoryStore) DeleteTask(taskID int64, actor domain.User) (domain.Task, error) {
      store.mu.Lock()
      defer store.mu.Unlock()
      task, ok := store.taskByIDLocked(taskID)
      if !ok { return domain.Task{}, ErrNotFound }
      if !store.canUpdateWorkItemLocked(actor, task.ProjectID, task.AssigneeID) {
          return domain.Task{}, ErrUnauthorized
      }
      store.deletedTaskIDs[taskID] = time.Now().UTC()
      store.appendActivityLocked(task.ProjectID, actor.ID, "task", task.ID, "deleted", task.Title, "")
      return task, nil
  }
  ```

  ```go
  func softDeleteTaskSQL(taskID int64, actorID int64) string {
      return fmt.Sprintf(
          "UPDATE tasks SET deleted_at = NOW(), updated_by = %d, updated_at = NOW() WHERE id = %d AND deleted_at IS NULL",
          actorID, taskID,
      )
  }
  ```

  MySQL 的 `DeleteTask` 在执行 SQL 后记录 `deleted` 活动并返回删除前读取的任务；不物理删除评论、附件、工时、关注和流程数据。

- [ ] **Step 3: 注册 DELETE 路由和处理函数**

  在 `taskResource` 的单段任务分支中增加：

  ```go
  if len(parts) == 1 && r.Method == http.MethodDelete {
      app.taskDelete(w, r, id)
      return
  }
  ```

  并实现：

  ```go
  func (app *App) taskDelete(w http.ResponseWriter, r *http.Request, taskID int64) {
      user, ok := app.currentUser(w, r)
      if !ok { return }
      task, err := app.store.DeleteTask(taskID, user)
      if err != nil { writeStoreError(w, err); return }
      writeJSON(w, http.StatusOK, map[string]any{"task": task})
  }
  ```

- [ ] **Step 4: 运行后端测试确认通过**

  Run: `go test ./internal/app -run TestTaskDeleteUsesUpdatePermissionAndHidesTask -count=1`

  Expected: PASS。

### Task 3: 增加共享右键菜单的结构和样式

**Files:**

- Modify: `frontend/index.html:2793-2802`
- Modify: `frontend/styles-ui-system.css:610-627`
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: 先写前端结构和样式的失败测试**

  在 Node 测试中增加断言，要求页面包含 `#taskContextMenu`，且菜单项使用 `data-task-context-action="share"`、`edit`、`delete`；要求样式包含固定定位、白色背景、边框阴影、危险删除项以及键盘焦点样式。

  ```js
  test("task title context menu provides share, edit, and delete actions", () => {
    assert.match(html, /id="taskContextMenu"/);
    for (const action of ["share", "edit", "delete"]) {
      assert.match(html, new RegExp(`data-task-context-action="${action}"`));
    }
    assert.match(systemCss, /\.task-context-menu\s*\{/);
    assert.match(systemCss, /\.task-context-menu__item--danger/);
    assert.match(systemCss, /\.task-context-menu__item:focus-visible/);
  });
  ```

- [ ] **Step 2: 运行前端测试确认失败**

  Run: `node --test frontend/tests/ui-design-system.test.mjs`

  Expected: FAIL，因为右键菜单结构和样式尚不存在。

- [ ] **Step 3: 加入语义化菜单结构**

  在任务详情抽屉前插入共享菜单：

  ```html
  <div id="taskContextMenu" class="task-context-menu" role="menu" hidden>
    <button type="button" class="task-context-menu__item" role="menuitem" data-task-context-action="share"><span aria-hidden="true">↗</span>分享</button>
    <button type="button" class="task-context-menu__item" role="menuitem" data-task-context-action="edit"><span aria-hidden="true">✎</span>编辑</button>
    <button type="button" class="task-context-menu__item task-context-menu__item--danger" role="menuitem" data-task-context-action="delete"><span aria-hidden="true">▣</span>删除</button>
  </div>
  ```

  样式使用 `position: fixed`、高于详情抽屉的层级、白色圆角容器、浅灰边框和阴影；每项高度 34px，悬浮浅蓝，删除项悬浮浅红；添加清晰的 `:focus-visible` 外框。

- [ ] **Step 4: 运行前端测试确认通过**

  Run: `node --test frontend/tests/ui-design-system.test.mjs`

  Expected: PASS。

### Task 4: 实现右键交互、分享、编辑和删除

**Files:**

- Modify: `frontend/app.js:330-430,4553-4570,4649-4670,7649-7830`
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: 为菜单增加状态和基础帮助函数**

  在 `elements` 中加入 `taskContextMenu: $("#taskContextMenu")`；新增状态 `let taskContextMenuState = null`。实现下列边界清晰的函数：

  ```js
  function closeTaskContextMenu() {
    taskContextMenuState = null;
    if (elements.taskContextMenu) elements.taskContextMenu.hidden = true;
  }

  function openTaskContextMenu(taskID, clientX, clientY, trigger) {
    const menu = elements.taskContextMenu;
    if (!menu || !Number.isInteger(taskID) || taskID <= 0) return;
    taskContextMenuState = { taskID, trigger };
    menu.hidden = false;
    const width = menu.offsetWidth || 162;
    const height = menu.offsetHeight || 114;
    menu.style.left = `${Math.max(8, Math.min(clientX, window.innerWidth - width - 8))}px`;
    menu.style.top = `${Math.max(8, Math.min(clientY, window.innerHeight - height - 8))}px`;
    menu.querySelector('[role="menuitem"]')?.focus();
  }
  ```

- [ ] **Step 2: 绑定不影响左键详情的右键事件**

  保留现有 `click` 处理器；另加 `contextmenu` 处理器，只接受 `[data-task-detail-trigger]`。阻止默认菜单后调用 `openTaskContextMenu`。document 的 `pointerdown` 在点击菜单外时关闭，`Escape` 同时关闭菜单和既有详情抽屉。

  ```js
  on(elements.taskRows, "contextmenu", (event) => {
    const trigger = event.target.closest("[data-task-detail-trigger]");
    if (!trigger || !elements.taskRows?.contains(trigger)) return;
    event.preventDefault();
    openTaskContextMenu(Number(trigger.dataset.taskId), event.clientX, event.clientY, trigger);
  });
  ```

- [ ] **Step 3: 实现分享、编辑和删除菜单操作**

  分享复制带任务参数的当前地址；剪贴板不可用时使用 `window.prompt` 让用户手动复制。编辑调用已有 `editSelectedTask(taskID)`。删除使用原生二次确认、调用 DELETE、关闭详情并刷新项目数据。

  ```js
  async function shareTaskLink(taskID) {
    const url = new URL(window.location.href);
    url.searchParams.set("task", String(taskID));
    try {
      await navigator.clipboard.writeText(url.href);
      writeLog("任务链接已复制");
    } catch {
      window.prompt("复制任务链接", url.href);
      writeLog("复制失败，请手动复制链接", true);
    }
  }

  async function deleteTaskFromContextMenu(taskID) {
    if (!window.confirm("确定删除此任务吗？删除后将不再显示在任务列表中。")) return;
    await api(`/api/v1/tasks/${taskID}`, { method: "DELETE" });
    closeTaskContextMenu();
    state.taskDetail = null;
    closeTaskDetailDrawer();
    await refreshProjectWork();
    writeLog("任务已删除");
  }
  ```

- [ ] **Step 4: 实现分享链接自动展开详情**

  新增 `openTaskFromShareURL()`：读取 `new URLSearchParams(window.location.search).get("task")`，先请求任务详情，若任务属于当前项目以外的已授权项目则调用 `switchActiveProject(task.project_id)`，再定位对应标题按钮并调用 `openTaskDetailDrawer`。登录完成和 `refreshAll()` 完成后调用该函数；无法访问时只显示现有错误提示，不改变当前视图。

- [ ] **Step 5: 为行为添加回归断言**

  扩展 Node 测试，确认 `app.js` 含有 `contextmenu` 监听、`preventDefault()`、三种 `data-task-context-action` 分支、`navigator.clipboard.writeText`、`searchParams.set("task"`、`method: "DELETE"` 和视口夹取逻辑。

  ```js
  test("task context menu wires share, edit, delete, and deep links", () => {
    assert.match(appJs, /"contextmenu"/);
    assert.match(appJs, /event\.preventDefault\(\)/);
    assert.match(appJs, /navigator\.clipboard\.writeText/);
    assert.match(appJs, /searchParams\.set\("task"/);
    assert.match(appJs, /method:\s*"DELETE"/);
    assert.match(appJs, /Math\.min\(clientX, window\.innerWidth/);
  });
  ```

- [ ] **Step 6: 运行前端测试确认通过**

  Run: `node --test frontend/tests/ui-design-system.test.mjs`

  Expected: PASS。

### Task 5: 全量验证与手动验收

**Files:**

- Modify: None

- [ ] **Step 1: 运行全部后端测试**

  Run: `go test ./...`

  Expected: PASS。

- [ ] **Step 2: 运行全部前端测试**

  Run: `node --test frontend/tests/*.test.mjs`

  Expected: PASS。

- [ ] **Step 3: 执行静态差异检查**

  Run: `git diff --check`

  Expected: exit code 0；工作区已有的无关改动不得被修改或还原。

- [ ] **Step 4: 手动验收**

  1. 在任务标题上右键，确认只有一个菜单且菜单显示“分享 / 编辑 / 删除”。
  2. 分别在窗口右下角和靠近顶部的位置右键，确认菜单未被裁切。
  3. 点击分享，粘贴链接到新标签页并登录，确认对应任务详情自动展开。
  4. 点击编辑，保存一个标题变更，确认列表和详情同步更新。
  5. 点击删除并确认，确认任务消失；刷新后仍不出现；尝试打开原分享链接得到任务不存在提示。
