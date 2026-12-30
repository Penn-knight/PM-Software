package app

import (
	"strconv"
	"strings"
	"testing"

	"project-management-system/backend/internal/domain"
	"project-management-system/backend/internal/store"
)

func addGroupListStatus(t *testing.T, data *store.MemoryStore, kind string, listID int64, name string) int64 {
	t.Helper()
	owner, _ := data.UserByID(2)
	if kind == "task" {
		g, err := data.CreateTaskGroup(1, listID, name, owner)
		if err != nil {
			t.Fatal(err)
		}
		return g.ID
	}
	g, err := data.CreateBugGroup(1, listID, name, owner)
	if err != nil {
		t.Fatal(err)
	}
	return g.ID
}

func checkGroupListStatus(t *testing.T, data *store.MemoryStore, kind string, listID, groupID int64, title string) string {
	t.Helper()
	if kind == "task" {
		rows := data.ListTasks(1)
		if len(rows) != 1 || rows[0].TaskListID != listID || rows[0].TaskGroupID != groupID || rows[0].Title != title {
			t.Fatalf("expected task %q in list %d group %d, got %+v", title, listID, groupID, rows)
		}
		return strconv.FormatInt(rows[0].ID, 10)
	}
	rows := data.ListBugs(1)
	if len(rows) != 1 || rows[0].BugListID != listID || rows[0].BugGroupID != groupID || rows[0].Title != title {
		t.Fatalf("expected bug %q in list %d group %d, got %+v", title, listID, groupID, rows)
	}
	return rows[0].BugCode
}

func TestGroupListStatusFollowsCurrentGroupNames(t *testing.T) {
	for _, kind := range []string{"task", "bug"} {
		t.Run(kind, func(t *testing.T) {
			app, data := groupWriteOptionsFixture(t, kind)
			owner, _ := data.UserByID(2)
			lists, err := app.groupCreateLists(1, owner, kind)
			if err != nil || len(lists) != 1 {
				t.Fatalf("expected one destination: %+v, %v", lists, err)
			}
			const title = "核对订单金额"
			first := addGroupListStatus(t, data, kind, lists[0].ID, "🔵 联调中")
			second := addGroupListStatus(t, data, kind, lists[0].ID, "🟢 复测中")
			checkGroup := func(id int64) string {
				t.Helper()
				return checkGroupListStatus(t, data, kind, lists[0].ID, id, title)
			}
			send := func(id, command string, want ...string) string {
				t.Helper()
				reply := sendBoundFeishuCommand(t, app, id, command)
				if strings.ContainsAny(reply, "🔵🟢🟡") || strings.Contains(reply, "group:") {
					t.Fatalf("%q leaked a raw group name or code: %s", command, reply)
				}
				for _, text := range want {
					if !strings.Contains(reply, text) {
						t.Fatalf("%q missing %q: %s", command, text, reply)
					}
				}
				return reply
			}

			name := groupWorkNames[kind]
			send("new", "新建"+name+" "+title+"\n状态=联调中", "待确认", "状态：联调中")
			send("created", "0", "已创建"+name, "状态：联调中")
			number := checkGroup(first)
			send("before", "查询"+name+" 状态=联调中", title, "状态：联调中")

			if kind == "task" {
				_, err = data.UpdateTaskGroup(1, first, "🟡 等待验收", owner)
			} else {
				_, err = data.UpdateBugGroup(1, first, "🟡 等待验收", owner)
			}
			if err != nil {
				t.Fatal(err)
			}
			send("after", "查询"+name+" 状态=等待验收", title, "状态：等待验收")
			if reply := send("old", "查询"+name+" 状态=联调中"); strings.Contains(reply, title) {
				t.Fatalf("old name still matched: %s", reply)
			}
			send("edit", "修改"+name+" #"+number+" 状态=复测中", "待确认", "复测中")
			checkGroup(first)
			send("edited", "0", "状态：复测中")
			checkGroup(second)
			send("quick", name+" #"+number+" 状态 等待验收", "待确认", "等待验收")
			checkGroup(second)
			send("changed", "0", "当前状态为「等待验收」")
			checkGroup(first)
		})
	}
}

func groupListStatusPair(t *testing.T, kind string) (*App, *store.MemoryStore, int64, int64) {
	t.Helper()
	app, data := groupWriteOptionsFixture(t, kind)
	owner, _ := data.UserByID(2)
	lists, err := app.groupWorkLists(1, owner, kind)
	if err != nil {
		t.Fatal(err)
	}
	var first, parent int64
	for _, list := range lists {
		if list.Name == "迭代一" {
			first, parent = list.ID, list.ParentID
		}
	}
	if first == 0 || parent == 0 {
		t.Fatalf("missing initial list: %+v", lists)
	}
	createList := data.CreateTaskList
	if kind == "bug" {
		createList = data.CreateBugList
	}
	second, err := createList(store.CreateTaskListInput{ProjectID: 1, ParentID: parent, Name: "迭代二"}, owner)
	if err != nil {
		t.Fatal(err)
	}
	return app, data, first, second.ID
}

func TestGroupListStatusResolvesDestinationBeforeStatus(t *testing.T) {
	for _, kind := range []string{"task", "bug"} {
		t.Run(kind, func(t *testing.T) {
			app, data, first, second := groupListStatusPair(t, kind)
			scheduled := addGroupListStatus(t, data, kind, first, "待排期")
			target := addGroupListStatus(t, data, kind, second, "联调中")
			name := groupWorkNames[kind]
			send := func(id, text string) string { return sendBoundFeishuCommand(t, app, id, text) }
			if reply := send("defer", "新建"+name+" 登录 状态=联调中"); !strings.Contains(reply, "待核对状态：联调中") {
				t.Fatalf("bound status before list selection: %s", reply)
			}
			if reply := send("select", "选择清单 迭代二"); !strings.Contains(reply, "状态：联调中") {
				t.Fatal(reply)
			}
			if reply := send("switch", "选择清单 迭代一"); !strings.Contains(reply, "状态：待开始") {
				t.Fatal(reply)
			}
			if reply := send("options", "2"); !strings.Contains(reply, "待排期") || strings.Contains(reply, "联调中") {
				t.Fatalf("menu still uses previous list: %s", reply)
			}
			send("cancel", "1")
			prompt := send("create", "新建"+name+" 登录 状态=联调中 清单=迭代二")
			if !strings.Contains(prompt, "待确认") || !strings.Contains(prompt, "迭代二") || !strings.Contains(prompt, "状态：联调中") {
				t.Fatalf("status not resolved against the requested list: %s", prompt)
			}
			if receipt := send("confirm", "0"); !strings.Contains(receipt, "已创建"+name) || !strings.Contains(receipt, "状态：联调中") {
				t.Fatal(receipt)
			}
			number := checkGroupListStatus(t, data, kind, second, target, "登录")
			for _, command := range []string{"修改" + name + " #" + number + " 状态=待排期", name + " #" + number + " 状态 待排期"} {
				reply := send(command, command)
				if strings.Contains(reply, "待确认") || !strings.Contains(reply, "联调中") || strings.Contains(reply, "待排期") {
					t.Fatalf("expected choices only from the item's own list for %q: %s", command, reply)
				}
				checkGroupListStatus(t, data, kind, second, target, "登录")
			}
			if kind == "task" {
				if err := data.PatchProjectAPISettings(1, map[string]string{"fs_submit_mode": "auto"}); err != nil {
					t.Fatal(err)
				}
				move := "修改任务 #" + number + " 清单=迭代一"
				if reply := send("select-status", move); !strings.Contains(reply, "选择状态") || !strings.Contains(reply, "待排期") {
					t.Fatal(reply)
				}
				checkGroupListStatus(t, data, kind, second, target, "登录")
				if reply := send("cancel-move", "取消"); !strings.Contains(reply, "已取消") {
					t.Fatal(reply)
				}
				rebound := addGroupListStatus(t, data, kind, first, "联调中")
				if reply := send("move", move); !strings.Contains(reply, "状态：联调中") {
					t.Fatal(reply)
				}
				checkGroupListStatus(t, data, kind, first, rebound, "登录")
				if reply := send("moved-edit", "修改任务 #"+number+" 状态=待排期"); !strings.Contains(reply, "状态：待排期") {
					t.Fatal(reply)
				}
				checkGroupListStatus(t, data, kind, first, scheduled, "登录")
			}
		})
	}
}

// Catch redundant intermediate updates even when the final fields look right.
type groupCombinedMoveStore struct {
	store.Store
	t *testing.T
}

func (s groupCombinedMoveStore) MoveTasksToList(int64, int64, []int64, domain.User) ([]store.MovedTask, error) {
	s.t.Error("combined task move attempted an intermediate list-only write")
	return nil, store.ErrInvalidState
}

func (s groupCombinedMoveStore) UpdateBug(int64, store.UpdateBugInput, domain.User) (domain.Bug, error) {
	s.t.Error("combined bug move attempted an unrelated update")
	return domain.Bug{}, store.ErrInvalidState
}

func TestGroupListStatusMovesAndChangesTogether(t *testing.T) {
	for _, kind := range []string{"task", "bug"} {
		t.Run(kind, func(t *testing.T) {
			app, data, first, second := groupListStatusPair(t, kind)
			name := groupWorkNames[kind]
			source := addGroupListStatus(t, data, kind, first, "待排期")
			target := addGroupListStatus(t, data, kind, second, "🔵 联调中")
			send := func(id, text string, want ...string) string {
				t.Helper()
				reply := sendBoundFeishuCommand(t, app, id, text)
				for _, part := range want {
					if !strings.Contains(reply, part) {
						t.Fatalf("%q missing %q: %s", text, part, reply)
					}
				}
				return reply
			}
			check := func(listID, groupID int64, label string) string {
				t.Helper()
				number := checkGroupListStatus(t, data, kind, listID, groupID, "登录回归")
				var raw string
				if kind == "task" {
					raw = data.ListTasks(1)[0].Status
				} else {
					raw = data.ListBugs(1)[0].Status
				}
				if want := store.ListGroupStatus(groupID, label); raw != want {
					t.Fatalf("%s #%s status: got %q, want %q", name, number, raw, want)
				}
				return number
			}
			send("draft", "新建"+name+" 登录回归 清单=迭代一 状态=待排期", "待确认")
			send("create", "0", "已创建")
			app.store = groupCombinedMoveStore{Store: data, t: t}
			edit := "修改" + name + " #" + check(first, source, "待排期") + " "
			if reply := send("invalid", edit+"所属清单=迭代二 状态=待排期", "联调中"); strings.Contains(reply, "待确认") {
				t.Fatalf("accepted a status from the source list: %s", reply)
			}
			check(first, source, "待排期")

			// Resolve the destination even when its field follows the status.
			change := edit + "状态=联调中 所属清单=迭代二"
			send("pending", change, "待确认", "迭代二", "状态：联调中")
			check(first, source, "待排期")
			remove := data.DeleteTaskGroup
			if kind == "bug" {
				remove = data.DeleteBugGroup
			}
			owner, _ := data.UserByID(2)
			if err := remove(1, target, owner); err != nil {
				t.Fatal(err)
			}
			replacement := addGroupListStatus(t, data, kind, second, "联调中")
			send("stale", "0", "未修改")
			check(first, source, "待排期")

			send("retry", change, "待确认", "迭代二", "状态：联调中")
			send("commit", "0", "已修改", "迭代二", "状态：联调中")
			check(second, replacement, "联调中")
			send("find", "查询"+name+" 清单=迭代二 状态=联调中", "登录回归")
			send("old", "查询"+name+" 清单=迭代一 状态=待排期", "没有找到")

			if err := data.PatchProjectAPISettings(1, map[string]string{"fs_submit_mode": "auto"}); err != nil {
				t.Fatal(err)
			}
			send("auto", edit+"清单=迭代一，状态=待排期", "已修改", "迭代一", "状态：待排期")
			check(first, source, "待排期")
		})
	}
}

func TestGroupListStatusMoveUsesDestinationWorkflow(t *testing.T) {
	for _, kind := range []string{"task", "bug"} {
		t.Run(kind, func(t *testing.T) {
			app, data, first, second := groupListStatusPair(t, kind)
			owner, _ := data.UserByID(2)
			name := groupWorkNames[kind]
			source := addGroupListStatus(t, data, kind, first, "🔵 待排期")
			mapped := addGroupListStatus(t, data, kind, second, "待排期")
			target := addGroupListStatus(t, data, kind, second, "待验收")
			send := func(id, command, want string) {
				t.Helper()
				if reply := sendBoundFeishuCommand(t, app, id, command); !strings.Contains(reply, want) {
					t.Fatalf("%q missing %q: %s", command, want, reply)
				}
			}
			send("draft", "新建"+name+" 移动验证 清单=迭代一 状态=待排期", "待确认")
			send("created", "0", "已创建")
			number := checkGroupListStatus(t, data, kind, first, source, "移动验证")
			change := "修改" + name + " #" + number + " 清单=迭代二 状态=待验收"
			send("pending", change, "待确认")
			wf, err := data.GroupWorkflow(1, kind, owner)
			if err != nil {
				t.Fatal(err)
			}
			if _, err = data.UpdateGroupWorkflow(1, kind, store.UpdateGroupWorkflowInput{
				ExpectedVersion: wf.Version, Blocked: []store.GroupWorkflowEdge{{From: mapped, To: target}},
			}, owner); err != nil {
				t.Fatal(err)
			}
			send("confirm", "0", "未执行")
			send("retry", change, "未执行")
			checkGroupListStatus(t, data, kind, first, source, "移动验证")
		})
	}
}

func TestGroupListStatusRechecksConfirmation(t *testing.T) {
	for _, kind := range []string{"task", "bug"} {
		t.Run(kind, func(t *testing.T) {
			app, data := groupWriteOptionsFixture(t, kind)
			owner, _ := data.UserByID(2)
			lists, err := app.groupCreateLists(1, owner, kind)
			if err != nil || len(lists) != 1 {
				t.Fatalf("lists: %v %v", lists, err)
			}
			listID := lists[0].ID
			name := groupWorkNames[kind]
			send := func(id, text, want string) string {
				t.Helper()
				reply := sendBoundFeishuCommand(t, app, id, text)
				if !strings.Contains(reply, want) {
					t.Fatalf("%s: expected %q, got %s", text, want, reply)
				}
				return reply
			}
			rename := func(id int64, label string) {
				t.Helper()
				if kind == "task" {
					_, err = data.UpdateTaskGroup(1, id, label, owner)
				} else {
					_, err = data.UpdateBugGroup(1, id, label, owner)
				}
				if err != nil {
					t.Fatal(err)
				}
			}
			source := addGroupListStatus(t, data, kind, listID, "产品 / QA 复核")
			target := addGroupListStatus(t, data, kind, listID, "待发布")
			send("draft", "新建"+name+" 回归登录 状态=【产品 / QA 复核】", "状态：产品 / QA 复核")
			rename(source, "策划或美术复核")
			send("refresh", "0", "状态：策划或美术复核")
			if len(data.ListTasks(1))+len(data.ListBugs(1)) != 0 {
				t.Fatal("draft submitted without confirming renamed status")
			}
			send("submit", "0", "已创建"+name)
			number := checkGroupListStatus(t, data, kind, listID, source, "回归登录")
			send("query", "查询"+name+" 清单=迭代一 状态=策划或美术复核、待发布 优先级=中", "回归登录")
			send("natural", "查询策划或美术复核、待发布的"+name, "回归登录")

			// Replacing the destination with the same label must not redirect a confirmation.
			send("quick", name+" #"+number+" 状态 待发布", "待确认")
			rename(target, "验证中")
			replacement := addGroupListStatus(t, data, kind, listID, "待发布")
			send("stale", "0", "未修改")
			checkGroupListStatus(t, data, kind, listID, source, "回归登录")
			edit := "修改" + name + " #" + number + " 标题=不应写入 状态=待发布"
			send("edit", edit, "待确认")
			rename(replacement, "确认中")
			rename(target, "待发布")
			send("stale-edit", "0", "未修改")
			checkGroupListStatus(t, data, kind, listID, source, "回归登录")

			send("workflow", edit, "待确认")
			wf, err := data.GroupWorkflow(1, kind, owner)
			if err != nil {
				t.Fatal(err)
			}
			_, err = data.UpdateGroupWorkflow(1, kind, store.UpdateGroupWorkflowInput{
				ExpectedVersion: wf.Version, Blocked: []store.GroupWorkflowEdge{{From: source, To: target}},
			}, owner)
			if err != nil {
				t.Fatal(err)
			}
			send("blocked", "0", "未执行")
			checkGroupListStatus(t, data, kind, listID, source, "回归登录")

			// The raw status on the item stays unchanged when its group is renamed.
			rename(source, "✅ 已关闭")
			send("closed", "我的"+name, "暂无未完成项")
			send("summary", "概览", "已关闭 1")
			rename(source, "🟢 联调中")
			send("reopened", "我的待办", "状态：联调中")
			send("overview", "概览", "联调中 1")
		})
	}
}

func TestGroupListStatusRecoversFromDeletedDraftGroup(t *testing.T) {
	for _, kind := range []string{"task", "bug"} {
		t.Run(kind, func(t *testing.T) {
			app, data := groupWriteOptionsFixture(t, kind)
			owner, _ := data.UserByID(2)
			lists, err := app.groupCreateLists(1, owner, kind)
			if err != nil || len(lists) != 1 {
				t.Fatalf("lists: %v %v", lists, err)
			}
			listID := lists[0].ID
			old := addGroupListStatus(t, data, kind, listID, "待排期")
			send := func(id, text string) string { return sendBoundFeishuCommand(t, app, id, text) }
			if reply := send("draft", "新建"+groupWorkNames[kind]+" 版本测试 状态=待排期"); !strings.Contains(reply, "待确认") {
				t.Fatal(reply)
			}
			remove := data.DeleteTaskGroup
			if kind == "bug" {
				remove = data.DeleteBugGroup
			}
			if err := remove(1, old, owner); err != nil {
				t.Fatal(err)
			}
			next := addGroupListStatus(t, data, kind, listID, "待排期")
			if reply := send("stale", "0"); !strings.Contains(reply, "状态已不可用") {
				t.Fatal(reply)
			}
			if reply := send("edit", "状态=待排期"); !strings.Contains(reply, "已更新字段") {
				t.Fatal(reply)
			}
			if reply := send("create", "0"); !strings.Contains(reply, "已创建") {
				t.Fatal(reply)
			}
			checkGroupListStatus(t, data, kind, listID, next, "版本测试")
		})
	}
}

func TestGroupListStatusDistinguishesKeywordAndStatus(t *testing.T) {
	app, data := groupWriteOptionsFixture(t, "task")
	owner, _ := data.UserByID(2)
	listID := boundFeishuTaskList(t, data)
	status := addGroupListStatus(t, data, "task", listID, "待复核")
	for _, in := range []store.CreateTaskInput{
		{ProjectID: 1, TaskListID: listID, TaskGroupID: status, Title: "登录流程"},
		{ProjectID: 1, TaskListID: listID, Title: "检查待复核标签"},
	} {
		if _, err := data.CreateTask(in, owner); err != nil {
			t.Fatal(err)
		}
	}
	for _, text := range []string{"查询待复核的任务", "查询任务 状态=待复核"} {
		reply := sendBoundFeishuCommand(t, app, text, text)
		if !strings.Contains(reply, "登录流程") || strings.Contains(reply, "检查待复核标签") {
			t.Fatalf("status matched a title: %s", reply)
		}
	}
	if reply := sendBoundFeishuCommand(t, app, "keyword", "查询任务 待复核"); !strings.Contains(reply, "检查待复核标签") {
		t.Fatalf("keyword search lost a title: %s", reply)
	}
}
