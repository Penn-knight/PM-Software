package app

import (
	"context"
	"fmt"
	"strconv"
	"strings"
	"testing"

	"project-management-system/backend/internal/domain"
	"project-management-system/backend/internal/store"
)

func sendBoundFeishuCommand(t *testing.T, app *App, id, text string) string {
	t.Helper()
	reply, err := app.handleGroupMessage(1, groupMessage{
		Channel: "feishu", BotID: "bot", RoomID: "room", SenderID: "sender",
		Mentioned: true, MessageID: id, Text: text,
	})
	if err != nil {
		t.Fatal(err)
	}
	return reply
}

func boundFeishuTaskList(t *testing.T, data *store.MemoryStore) int64 {
	t.Helper()
	settings, err := data.ProjectAPISettings(1)
	if err != nil {
		t.Fatal(err)
	}
	listID, err := strconv.ParseInt(settings["fs_task_list_id"], 10, 64)
	if err != nil {
		t.Fatal(err)
	}
	return listID
}

func TestGroupQueryFiltersInBoundProject(t *testing.T) {
	app, data, _ := groupFlowFixture(t)
	alice, _ := data.UserByID(2)
	bob, _ := data.UserByID(3)
	listID := boundFeishuTaskList(t, data)
	const active = "修复登录跳转"
	const reversed = "编写发布说明"
	const pending = "检查进行中标签"
	const defect = "登录按钮失效"
	const outside = "其他项目的任务"
	for _, item := range []struct {
		title, status     string
		creator, assignee domain.User
	}{
		{active, "in_progress", alice, bob},
		{reversed, "in_progress", bob, alice},
		{pending, "new", alice, bob},
	} {
		if _, err := data.CreateTask(store.CreateTaskInput{
			ProjectID: 1, TaskListID: listID, Title: item.title, Status: item.status, AssigneeID: item.assignee.ID,
		}, item.creator); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := data.CreateBug(store.CreateBugInput{ProjectID: 1, Title: defect, AssigneeID: bob.ID}, alice); err != nil {
		t.Fatal(err)
	}
	other, err := data.CreateProject(store.CreateProjectInput{Name: "第二项目", Code: "QUERY-OTHER"}, alice)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := data.CreateTask(store.CreateTaskInput{ProjectID: other.ID, Title: outside}, alice); err != nil {
		t.Fatal(err)
	}

	cases := []struct {
		command       string
		want, exclude []string
	}{
		{"查询所有任务", []string{active, reversed, pending}, []string{defect}},
		{"查询所有缺陷", []string{defect}, []string{active, reversed, pending}},
		{"查询创建者为【" + alice.DisplayName + "】", []string{active, pending, defect}, []string{reversed}},
		{"查询负责人为【" + alice.DisplayName + "】", []string{reversed}, []string{active, pending, defect}},
		{"查询所有进行中的任务", []string{active, reversed}, []string{pending, defect}},
		{"查询所有待开始的任务和缺陷", []string{pending, defect}, []string{active, reversed}},
		{"查询任务 创建者为【" + alice.DisplayName + "】 负责人为【" + bob.DisplayName + "】 状态为【进行中】", []string{active}, []string{pending, reversed, defect}},
	}
	for _, tc := range cases {
		t.Run(tc.command, func(t *testing.T) {
			reply := sendBoundFeishuCommand(t, app, "query", tc.command)
			for _, title := range tc.want {
				if !strings.Contains(reply, title) {
					t.Errorf("missing %q in %q", title, reply)
				}
			}
			for _, title := range append(tc.exclude, outside) {
				if strings.Contains(reply, title) {
					t.Errorf("unexpected %q in %q", title, reply)
				}
			}
		})
	}
}

func TestGroupQueryFilteredPagination(t *testing.T) {
	app, data, _ := groupFlowFixture(t)
	alice, _ := data.UserByID(2)
	bob, _ := data.UserByID(3)
	titles := make([]string, 7)
	for i := range titles {
		titles[i] = fmt.Sprintf("检查条目%02d", i+1)
		if _, err := data.CreateTask(store.CreateTaskInput{ProjectID: 1, Title: titles[i], AssigneeID: bob.ID}, alice); err != nil {
			t.Fatal(err)
		}
	}
	const excluded = "其他人负责的条目"
	if _, err := data.CreateTask(store.CreateTaskInput{ProjectID: 1, Title: excluded, AssigneeID: alice.ID}, alice); err != nil {
		t.Fatal(err)
	}
	command := "查询任务 负责人为【" + bob.DisplayName + "】"
	first := sendBoundFeishuCommand(t, app, "first", command)
	second := sendBoundFeishuCommand(t, app, "second", command+" 第2页")
	if strings.Contains(first+second, excluded) {
		t.Fatal("pagination leaked a task belonging to a different assignee")
	}
	if !strings.Contains(first, titles[6]) || !strings.Contains(second, titles[0]) {
		t.Fatalf("expected newest matches on the first page and oldest on the second: %q / %q", first, second)
	}
	for _, title := range titles {
		if strings.Count(first+second, title) != 1 {
			t.Errorf("expected %q exactly once across pages: %q / %q", title, first, second)
		}
	}
}

// Task and bug public numbers can overlap in persistent projects. Supply that
// numbering in the read projection without creating 100,000 fixture tasks.
type groupOverlappingNumbersStore struct {
	*store.MemoryStore
	bugNumber string
}

func (s groupOverlappingNumbersStore) InstrumentItems(ctx context.Context, projectID int64, collection string) ([]store.InstrumentItem, error) {
	items, err := s.MemoryStore.InstrumentItems(ctx, projectID, collection)
	if collection == "bugs" {
		for i := range items {
			items[i].BugCode = s.bugNumber
		}
	}
	return items, err
}

func TestGroupUntypedStatusChangesAndCollisions(t *testing.T) {
	app, data, _ := groupFlowFixture(t)
	owner, _ := data.UserByID(2)
	if err := data.PatchProjectAPISettings(1, map[string]string{"fs_submitter_id": "2", "fs_submit_mode": "auto"}); err != nil {
		t.Fatal(err)
	}
	listID := boundFeishuTaskList(t, data)
	task, err := data.CreateTask(store.CreateTaskInput{ProjectID: 1, TaskListID: listID, Title: "实现登录"}, owner)
	if err != nil {
		t.Fatal(err)
	}
	parent, err := data.CreateBugList(store.CreateTaskListInput{ProjectID: 1, Name: "版本"}, owner)
	if err != nil {
		t.Fatal(err)
	}
	leaf, err := data.CreateBugList(store.CreateTaskListInput{ProjectID: 1, ParentID: parent.ID, Name: "版本一"}, owner)
	if err != nil {
		t.Fatal(err)
	}
	bug, err := data.CreateBug(store.CreateBugInput{ProjectID: 1, BugListID: leaf.ID, Title: "登录报错"}, owner)
	if err != nil {
		t.Fatal(err)
	}
	taskNumber := strconv.FormatInt(task.ID, 10)
	send := func(id, text string) string { return sendBoundFeishuCommand(t, app, id, text) }
	command := func(number, status string) string { return "更改：" + number + "状态为：" + status }
	if reply := send("unique-bug", command(bug.BugCode, "已解决")); !strings.Contains(reply, "缺陷") || !strings.Contains(reply, "已解决") {
		t.Fatalf("unique bug status change: %s", reply)
	}
	if reply := send("unique-task", command(taskNumber, "进行中")); !strings.Contains(reply, "任务") || !strings.Contains(reply, "进行中") {
		t.Fatalf("unique task status change: %s", reply)
	}
	app.store = groupOverlappingNumbersStore{data, taskNumber}
	if err := data.PatchProjectAPISettings(1, map[string]string{"fs_submit_mode": "confirm"}); err != nil {
		t.Fatal(err)
	}
	reply := send("ambiguous", command(taskNumber, "已关闭"))
	if !strings.Contains(reply, "任务") || !strings.Contains(reply, "缺陷") || strings.Contains(reply, "待确认") {
		t.Fatalf("expected task/bug clarification before confirmation: %s", reply)
	}
	unchangedTask, _ := data.TaskByID(task.ID)
	unchangedBug, _ := data.BugByID(bug.ID)
	if unchangedTask.Status != "in_progress" || unchangedBug.Status != "fixed" {
		t.Fatalf("ambiguous request changed stored statuses to task=%s bug=%s", unchangedTask.Status, unchangedBug.Status)
	}
	if reply := send("explicit-task", "任务 #"+taskNumber+" 状态 已关闭"); !strings.Contains(reply, "待确认") || strings.Contains(reply, "已有") {
		t.Fatalf("could not confirm explicit follow-up: %s", reply)
	}
	if reply := send("confirm-task", "确认"); !strings.Contains(reply, "任务") || !strings.Contains(reply, "已关闭") {
		t.Fatalf("explicit task change after clarification: %s", reply)
	}
	changedTask, _ := data.TaskByID(task.ID)
	unchangedBug, _ = data.BugByID(bug.ID)
	if changedTask.Status != "closed" || unchangedBug.Status != "fixed" {
		t.Fatalf("wrong item updated: task=%s bug=%s", changedTask.Status, unchangedBug.Status)
	}
}
