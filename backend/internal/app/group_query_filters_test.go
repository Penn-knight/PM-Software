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

func TestGroupQueryAssigneeAndPriority(t *testing.T) {
	app, data, _ := groupFlowFixture(t)
	owner, _ := data.UserByID(2)
	assignee, err := data.UpdateUserDisplayName(3, "李四")
	if err != nil {
		t.Fatal(err)
	}
	listID := boundFeishuTaskList(t, data)
	for _, item := range []struct {
		title, priority string
		assigneeID      int64
	}{
		{"版本测试", "P0", assignee.ID},
		{"普通测试", "P2", assignee.ID},
		{"其他成员的测试", "P0", owner.ID},
	} {
		if _, err := data.CreateTask(store.CreateTaskInput{
			ProjectID: 1, TaskListID: listID, Title: item.title, Priority: item.priority, AssigneeID: item.assigneeID,
		}, owner); err != nil {
			t.Fatal(err)
		}
	}
	for _, command := range []string{
		"查询任务 负责人=李四 优先级=紧急",
		"查询任务 优先级=p0 负责人=李四 状态=待开始",
	} {
		reply := sendBoundFeishuCommand(t, app, command, command)
		if !strings.Contains(reply, "版本测试") || strings.Contains(reply, "普通测试") || strings.Contains(reply, "其他成员的测试") {
			t.Errorf("%q returned %q", command, reply)
		}
	}
}

func TestGroupQueryTaskPriorityLabels(t *testing.T) {
	app, data, _ := groupFlowFixture(t)
	owner, _ := data.UserByID(2)
	listID := boundFeishuTaskList(t, data)
	priorities := []struct{ id, label, title string }{
		{"P0", "紧急", "验证登录"},
		{"P1", "高", "验证支付"},
		{"P2", "中", "验证背包"},
		{"P3", "低", "验证邮件"},
		{"P4", "最低", "验证签到"},
	}
	for _, p := range priorities {
		if _, err := data.CreateTask(store.CreateTaskInput{
			ProjectID: 1, TaskListID: listID, Title: p.title, Priority: p.id,
		}, owner); err != nil {
			t.Fatal(err)
		}
	}
	for _, p := range priorities {
		t.Run(p.label, func(t *testing.T) {
			reply := sendBoundFeishuCommand(t, app, p.id, "查询任务 优先级="+p.label)
			if !strings.Contains(reply, "优先级："+p.label) || strings.Contains(reply, "优先级："+p.id) {
				t.Errorf("expected priority label %q in %q", p.label, reply)
			}
			for _, candidate := range priorities {
				if strings.Contains(reply, candidate.title) != (candidate.id == p.id) {
					t.Errorf("expected only %q in %q", p.title, reply)
				}
			}
		})
	}
}

func TestGroupQueryBugPriorityAndSeverity(t *testing.T) {
	app, data, _ := groupFlowFixture(t)
	owner, _ := data.UserByID(2)
	priorities := []string{"紧急", "高", "中", "低"}
	severities := []struct{ id, label string }{
		{"blocker", "致命"}, {"critical", "严重"}, {"major", "一般"}, {"minor", "轻微"}, {"suggestion", "建议"},
	}
	title := func(p, s int) string { return fmt.Sprintf("缺陷样例%d-%d", p, s) }
	for p := range priorities {
		for s, severity := range severities {
			if _, err := data.CreateBug(store.CreateBugInput{
				ProjectID: 1, Title: title(p, s), Priority: fmt.Sprintf("P%d", p), Severity: severity.id,
			}, owner); err != nil {
				t.Fatal(err)
			}
		}
	}
	check := func(command string, priority, severity int) {
		t.Helper()
		reply := sendBoundFeishuCommand(t, app, command, command)
		for p, label := range priorities {
			for s, level := range severities {
				want := (priority < 0 || p == priority) && (severity < 0 || s == severity)
				if strings.Contains(reply, title(p, s)) != want {
					t.Fatalf("%q: expected %s present=%t in %q", command, title(p, s), want, reply)
				}
				if want && (!strings.Contains(reply, "优先级："+label) || !strings.Contains(reply, "严重程度："+level.label)) {
					t.Fatalf("%q: missing labels %q, %q in %q", command, label, level.label, reply)
				}
			}
		}
	}
	for p, label := range priorities {
		check("查询缺陷 优先级="+label, p, -1)
		for s, level := range severities {
			check("查询缺陷 优先级="+label+" 严重程度="+level.label, p, s)
		}
	}
	for s, level := range severities {
		check("查询缺陷 严重程度="+level.label, -1, s)
	}
}

func renameGroupQueryOption(t *testing.T, data *store.MemoryStore, kind, field, id, label string) {
	t.Helper()
	owner, _ := data.UserByID(2)
	configs, err := data.ListProjectFieldConfigurations(1, owner)
	if err != nil {
		t.Fatal(err)
	}
	for _, config := range configs {
		if config.Target != kind || config.FieldKey != field {
			continue
		}
		for i, option := range config.Options {
			if option.ID != id {
				continue
			}
			config.Options[i].Label = label
			if _, err := data.UpdateProjectFieldConfiguration(1, kind, field, store.UpdateProjectFieldConfigurationInput{
				ExpectedVersion: config.Version, Options: config.Options,
			}, owner); err != nil {
				t.Fatal(err)
			}
			return
		}
	}
	t.Fatalf("missing option %s.%s.%s", kind, field, id)
}

func TestGroupQueryBugCombinedProjectLabels(t *testing.T) {
	app, data, _ := groupFlowFixture(t)
	owner, _ := data.UserByID(2)
	assignee, _ := data.UserByID(3)
	renameGroupQueryOption(t, data, "bug", "priority", "P1", "优先处理")
	renameGroupQueryOption(t, data, "bug", "severity", "blocker", "无法使用")
	for _, item := range []struct {
		title, priority, severity string
		assigneeID                int64
	}{
		{"登录闪退", "P1", "blocker", assignee.ID},
		{"登录失败", "P1", "blocker", owner.ID},
		{"登录超时", "P1", "major", assignee.ID},
		{"登录白屏", "P0", "blocker", assignee.ID},
		{"充值无响应", "P1", "blocker", assignee.ID},
	} {
		if _, err := data.CreateBug(store.CreateBugInput{
			ProjectID: 1, Title: item.title, AssigneeID: item.assigneeID, Priority: item.priority, Severity: item.severity,
		}, owner); err != nil {
			t.Fatal(err)
		}
	}
	command := "查询缺陷 登录 严重程度=无法使用 优先级=优先处理 负责人为【" + assignee.DisplayName + "】 状态=待开始"
	reply := sendBoundFeishuCommand(t, app, "combined", command)
	if !strings.Contains(reply, "登录闪退") || !strings.Contains(reply, "优先级：优先处理") || !strings.Contains(reply, "严重程度：无法使用") {
		t.Fatalf("expected a single match with configured labels in %q", reply)
	}
	for _, excluded := range []string{"登录失败", "登录超时", "登录白屏", "充值无响应"} {
		if strings.Contains(reply, excluded) {
			t.Errorf("unexpected %q in %q", excluded, reply)
		}
	}
}

func TestGroupQueryPriorityUsesProjectLabelsPerKind(t *testing.T) {
	app, data, _ := groupFlowFixture(t)
	owner, _ := data.UserByID(2)
	renameGroupQueryOption(t, data, "task", "priority", "P0", "立即处理")
	if _, err := data.CreateTask(store.CreateTaskInput{ProjectID: 1, Title: "检查版本", Priority: "P0"}, owner); err != nil {
		t.Fatal(err)
	}
	if _, err := data.CreateBug(store.CreateBugInput{ProjectID: 1, Title: "登录失败", Priority: "P0"}, owner); err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		value     string
		task, bug bool
	}{
		{"立即处理", true, false},
		{"紧急", false, true},
		{"P0", true, true},
		{"高", false, false},
	} {
		reply := sendBoundFeishuCommand(t, app, tc.value, "查询优先级为【"+tc.value+"】")
		if strings.Contains(reply, "检查版本") != tc.task || strings.Contains(reply, "登录失败") != tc.bug {
			t.Errorf("priority %q returned %q", tc.value, reply)
		}
	}
}

func TestGroupQueryMultipleFields(t *testing.T) {
	app, data, _ := groupFlowFixture(t)
	creator, _ := data.UserByID(2)
	assignee, _ := data.UserByID(3)
	listID := boundFeishuTaskList(t, data)
	task, err := data.CreateTask(store.CreateTaskInput{
		ProjectID: 1, TaskListID: listID, Title: "验证登录流程", Type: domain.TaskTypeTesting,
		AssigneeID: assignee.ID, Priority: "P1", StartDate: "2026-12-17", DueDate: "2026-12-24",
	}, creator)
	if err != nil {
		t.Fatal(err)
	}
	version, err := data.CreateVersion(store.CreateVersionInput{ProjectID: 1, Name: "1.8.0.1"}, creator)
	if err != nil {
		t.Fatal(err)
	}
	bug, err := data.CreateBug(store.CreateBugInput{
		ProjectID: 1, Title: "登录按钮无响应", Type: "功能", Severity: "critical",
		AssigneeID: assignee.ID, Priority: "P1", FoundVersionID: version.ID, IsReproducible: true,
		StartDate: "2026-12-17", DueDate: "2026-12-24",
	}, creator)
	if err != nil {
		t.Fatal(err)
	}
	shared := " 标题=登录 负责人为【" + assignee.DisplayName + "】 创建人为【" + creator.DisplayName + "】 状态=待开始、进行中 优先级=高 开始时间=2026-12-17 截止时间=2026-12-24"
	taskQuery := "查询任务" + shared + " 类型=测试 所属清单=迭代一"
	bugQuery := "查询缺陷" + shared + " 类型=功能 严重程度=严重 是否必现=是 发现版本=1.8.0.1"
	for _, tc := range []struct {
		command   string
		task, bug bool
	}{
		{"查询任务或者缺陷" + shared, true, true},
		{"查询任务和缺陷 编号=#" + strconv.FormatInt(task.ID, 10) + "、" + bug.BugCode + " 类型=功能、测试 标题=按钮、验证", true, true},
		{"查询任务和缺陷 编号=1234567、" + bug.BugCode + " 优先级=中、高", false, true},
		{"查询任务和缺陷 标题=登录、注册 开始时间=2026-12-18、2026-12-17 截止日期=2026-12-24、2026-12-25", true, true},
		{"查询任务和缺陷 标题=登录、注册 截止日期=2026-12-25、2026-12-26", false, false},
		{"查询任务 创建人=【" + creator.DisplayName + "】、【" + assignee.DisplayName + "】 清单=迭代二、【版本 / 迭代一】", true, false},
		{"查询任务 清单=迭代二、#" + strconv.FormatInt(listID, 10) + " 类型=开发、测试", true, false},
		{"查询缺陷 发现版本=1.8.0.0、1.8.0.1 是否必现=否、是 类型=界面、功能", false, true},
		{"查询缺陷 发现版本=1.8.0.0、#" + strconv.FormatInt(version.ID, 10) + " 标题=按钮、提示", false, true},
		{taskQuery, true, false},
		{bugQuery, false, true},
		{"查询任务和缺陷 清单=【版本 / 迭代一】 标题=登录", true, false},
		{"查询任务和缺陷 清单=#" + strconv.FormatInt(listID, 10) + " 优先级=高", true, false},
		{"查询任务和缺陷 清单=不存在 优先级=高", false, false},
		{"查询任务和缺陷 类型=测试", true, false},
		{"查询任务和缺陷 类型=功能", false, true},
		{"查询任务和缺陷 标题=待开始", false, false},
		{"查询任务 编号=" + strconv.FormatInt(task.ID, 10) + " 优先级=中", false, false},
		{"查询缺陷 编号=" + bug.BugCode + " 严重程度=严重", false, true},
		{strings.Replace(taskQuery, "12-17", "12-18", 1), false, false},
		{strings.Replace(bugQuery, "12-24", "12-25", 1), false, false},
		{strings.Replace(bugQuery, "必现=是", "必现=否", 1), false, false},
		{strings.Replace(bugQuery, "1.8.0.1", "1.8.0.2", 1), false, false},
	} {
		reply := sendBoundFeishuCommand(t, app, tc.command, tc.command)
		if strings.Contains(reply, task.Title) != tc.task || strings.Contains(reply, bug.Title) != tc.bug ||
			(!tc.task && !tc.bug && !strings.Contains(reply, "没有找到匹配")) {
			t.Errorf("%q returned %q", tc.command, reply)
		}
	}
}

func TestGroupQueryFilteredPagination(t *testing.T) {
	app, data, _ := groupFlowFixture(t)
	alice, _ := data.UserByID(2)
	bob, _ := data.UserByID(3)
	titles := make([]string, 7)
	for i := range titles {
		titles[i] = fmt.Sprintf("检查条目%02d", i+1)
		if _, err := data.CreateTask(store.CreateTaskInput{ProjectID: 1, Title: titles[i], AssigneeID: bob.ID, Priority: "P0"}, alice); err != nil {
			t.Fatal(err)
		}
	}
	const excluded = "其他人负责的条目"
	if _, err := data.CreateTask(store.CreateTaskInput{ProjectID: 1, Title: excluded, AssigneeID: alice.ID, Priority: "P0"}, alice); err != nil {
		t.Fatal(err)
	}
	if _, err := data.CreateTask(store.CreateTaskInput{ProjectID: 1, Title: "低优先级条目", AssigneeID: bob.ID, Priority: "P3"}, alice); err != nil {
		t.Fatal(err)
	}
	command := "查询任务 负责人为【" + bob.DisplayName + "】 优先级=紧急"
	first := sendBoundFeishuCommand(t, app, "first", command)
	second := sendBoundFeishuCommand(t, app, "second", command+" 第2页")
	if strings.Contains(first+second, excluded) || strings.Contains(first+second, "低优先级条目") || !strings.Contains(first, "共 7 条") {
		t.Fatalf("expected seven matches after filtering: %q / %q", first, second)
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
