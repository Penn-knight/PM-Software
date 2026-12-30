package app

import (
	"strconv"
	"strings"
	"testing"

	"project-management-system/backend/internal/store"
)

type groupWriteLevel struct{ priority, priorityName, severity, severityName string }

func groupWriteOptionsFixture(t *testing.T, kind string) (*App, *store.MemoryStore) {
	t.Helper()
	app, data, _ := groupFlowFixture(t)
	if err := data.PatchProjectAPISettings(1, map[string]string{
		"fs_submitter_id": "2", "fs_submit_mode": "confirm", "fs_bug_list_id": "choose",
	}); err != nil {
		t.Fatal(err)
	}
	if kind == "bug" {
		owner, _ := data.UserByID(2)
		folder, err := data.CreateBugList(store.CreateTaskListInput{ProjectID: 1, Name: "版本"}, owner)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := data.CreateBugList(store.CreateTaskListInput{ProjectID: 1, ParentID: folder.ID, Name: "迭代一"}, owner); err != nil {
			t.Fatal(err)
		}
	}
	return app, data
}

func checkGroupWriteOptions(t *testing.T, app *App, data *store.MemoryStore, kind, command string, want groupWriteLevel, useIDs bool) string {
	t.Helper()
	priority, severity := want.priorityName, want.severityName
	if useIDs {
		priority, severity = want.priority, want.severity
	}
	separator, receipt := "\n", "已创建"
	if strings.HasPrefix(command, "修改") {
		separator, receipt = " ", "已修改"
	}
	command += separator + "优先级=" + priority
	if severity != "" {
		command += separator + "严重程度=" + severity
	}
	for _, step := range []struct{ message, prefix string }{{command, "待确认"}, {"0", receipt}} {
		reply := sendBoundFeishuCommand(t, app, command+step.prefix, step.message)
		if !strings.HasPrefix(reply, step.prefix) ||
			!strings.Contains(reply, "优先级："+want.priorityName) ||
			(severity != "" && !strings.Contains(reply, "严重程度："+want.severityName)) ||
			(severity == "" && strings.Contains(reply, "严重程度：")) {
			t.Fatalf("unexpected %s reply for %q: %s", step.prefix, command, reply)
		}
	}
	if kind == "task" {
		rows := data.ListTasks(1)
		if len(rows) != 1 || rows[0].Priority != want.priority {
			t.Fatalf("%s: unexpected tasks %+v", command, rows)
		}
		return strconv.FormatInt(rows[0].ID, 10)
	}
	rows := data.ListBugs(1)
	if len(rows) != 1 || rows[0].Priority != want.priority || rows[0].Severity != want.severity {
		t.Fatalf("%s: unexpected bugs %+v", command, rows)
	}
	return rows[0].BugCode
}

func TestGroupWriteOptions(t *testing.T) {
	for _, tc := range []struct {
		kind   string
		custom bool
		levels []groupWriteLevel
	}{
		{"task", false, []groupWriteLevel{
			{"P0", "紧急", "", ""}, {"P1", "高", "", ""}, {"P2", "中", "", ""},
			{"P3", "低", "", ""}, {"P4", "最低", "", ""},
		}},
		{"bug", false, []groupWriteLevel{
			{"P0", "紧急", "blocker", "致命"}, {"P1", "高", "critical", "严重"},
			{"P2", "中", "major", "一般"}, {"P3", "低", "minor", "轻微"},
			{"P1", "高", "suggestion", "建议"},
		}},
		{"task", true, []groupWriteLevel{{"P0", "今日完成", "", ""}, {"P1", "本周完成", "", ""}}},
		{"bug", true, []groupWriteLevel{{"P0", "立即修复", "blocker", "无法使用"}, {"P1", "优先修复", "critical", "功能受损"}}},
	} {
		// Rotate the edits so every value is both created and changed to.
		for i, initial := range tc.levels {
			next := tc.levels[(i+1)%len(tc.levels)]
			name := groupWorkNames[tc.kind]
			t.Run(name+initial.priorityName+initial.severityName, func(t *testing.T) {
				app, data := groupWriteOptionsFixture(t, tc.kind)
				if tc.custom {
					for _, v := range tc.levels {
						renameGroupQueryOption(t, data, tc.kind, "priority", v.priority, v.priorityName)
						if v.severity != "" {
							renameGroupQueryOption(t, data, tc.kind, "severity", v.severity, v.severityName)
						}
					}
				}
				number := checkGroupWriteOptions(t, app, data, tc.kind, "新建"+name+" 登录验证", initial, false)
				modify := "修改" + name + " #" + number
				checkGroupWriteOptions(t, app, data, tc.kind, modify, next, false)
				if tc.custom {
					checkGroupWriteOptions(t, app, data, tc.kind, modify, initial, true)
				}
			})
		}
	}
}

func TestGroupWriteInlineLevelsAndAliases(t *testing.T) {
	app, data := groupWriteOptionsFixture(t, "bug")
	send := func(id, text string) string { return sendBoundFeishuCommand(t, app, id, text) }
	const steps = "点击 优先级=高 后保存"
	prompt := send("new", "新建缺陷 登录后白屏 优先级 = 【低】 严重级别＝阻塞\n复现步骤="+steps)
	for _, want := range []string{"缺陷名称：登录后白屏\n", "优先级：低", "严重程度：致命", steps} {
		if !strings.Contains(prompt, want) {
			t.Fatalf("missing %q in %s", want, prompt)
		}
	}
	for _, invalid := range []string{"优先级=最低", "严重程度=致命、严重", "优先级=高 优先级=低", "严重性=建议 严重程度=一般"} {
		reply := send(invalid, invalid)
		if !strings.Contains(reply, "可选值") && !strings.Contains(reply, "只能选择一个值") {
			t.Fatalf("accepted %q: %s", invalid, reply)
		}
	}
	if reply := send("draft", "优先级=紧急，严重性=建议"); !strings.Contains(reply, "优先级：紧急") || !strings.Contains(reply, "严重程度：建议") {
		t.Fatal(reply)
	}
	send("save", "0")
	bugs := data.ListBugs(1)
	if len(bugs) != 1 || bugs[0].Title != "登录后白屏" || bugs[0].ReproduceSteps != steps || bugs[0].Priority != "P0" || bugs[0].Severity != "suggestion" {
		t.Fatalf("unexpected saved draft: %+v", bugs)
	}
	if err := data.PatchProjectAPISettings(1, map[string]string{"fs_submit_mode": "auto"}); err != nil {
		t.Fatal(err)
	}
	reply := send("edit", "修改缺陷 #"+bugs[0].BugCode+" 严重级别 = blocker 优先级 = P3")
	if !strings.Contains(reply, "已修改缺陷") || !strings.Contains(reply, "优先级：低") || !strings.Contains(reply, "严重程度：致命") {
		t.Fatal(reply)
	}
}

func TestGroupWriteDisabledTaskPriority(t *testing.T) {
	app, data := groupWriteOptionsFixture(t, "task")
	owner, _ := data.UserByID(2)
	configs, err := data.ListProjectFieldConfigurations(1, owner)
	if err != nil {
		t.Fatal(err)
	}
	for _, config := range configs {
		if config.Target != "task" || config.FieldKey != "priority" {
			continue
		}
		for i, option := range config.Options {
			switch option.ID {
			case "P2":
				config.Options[i].Active = false
			case "P1":
				config.Options[i].Label = "本周处理"
			}
		}
		if _, err := data.UpdateProjectFieldConfiguration(1, "task", "priority", store.UpdateProjectFieldConfigurationInput{
			ExpectedVersion: config.Version, Options: config.Options,
		}, owner); err != nil {
			t.Fatal(err)
		}
	}
	send := func(id, text string) string { return sendBoundFeishuCommand(t, app, id, text) }
	if reply := send("new", "新建任务 验证默认值"); !strings.Contains(reply, "优先级：紧急") {
		t.Fatal(reply)
	}
	if menu := send("menu", "2"); !strings.Contains(menu, "优先级：（紧急、本周处理、低、最低）") || !strings.Contains(menu, "优先级=本周处理") {
		t.Fatal(menu)
	}
	if reply := send("disabled", "优先级=P2"); !strings.Contains(reply, "可选值：紧急、本周处理、低、最低") {
		t.Fatal(reply)
	}
	if reply := send("confirm", "0"); !strings.Contains(reply, "已创建任务") || !strings.Contains(reply, "优先级：紧急") {
		t.Fatal(reply)
	}
}

func TestGroupWritePriorityLabelBeatsCodeAndCannotChangeDuringConfirmation(t *testing.T) {
	app, data := groupWriteOptionsFixture(t, "task")
	renameGroupQueryOption(t, data, "task", "priority", "P3", "P0")
	send := func(id, text string) string { return sendBoundFeishuCommand(t, app, id, text) }
	send("create", "新建任务 选项冲突 优先级=P0")
	send("save", "0")
	tasks := data.ListTasks(1)
	if len(tasks) != 1 || tasks[0].Priority != "P3" || tasks[0].Title != "选项冲突" {
		t.Fatalf("visible label lost to code: %+v", tasks)
	}
	if reply := send("query", "查询任务 优先级=P0"); !strings.Contains(reply, "选项冲突") {
		t.Fatal(reply)
	}
	if reply := send("edit", "修改任务 #"+strconv.FormatInt(tasks[0].ID, 10)+" 优先级=高"); !strings.Contains(reply, "优先级：高") {
		t.Fatal(reply)
	}
	renameGroupQueryOption(t, data, "task", "priority", "P1", "本周")
	renameGroupQueryOption(t, data, "task", "priority", "P2", "高")
	if reply := send("confirm", "0"); !strings.Contains(reply, "未修改") || data.ListTasks(1)[0].Priority != "P3" {
		t.Fatalf("confirmation applied a different option: %s", reply)
	}
}

func TestGroupWriteOptionsRejectTaskSeverity(t *testing.T) {
	app, data := groupWriteOptionsFixture(t, "task")
	owner, _ := data.UserByID(2)
	task, err := data.CreateTask(store.CreateTaskInput{
		ProjectID: 1, TaskListID: boundFeishuTaskList(t, data), Title: "登录验证", Priority: "P2",
	}, owner)
	if err != nil {
		t.Fatal(err)
	}
	for _, command := range []string{"新建任务 不能新增", "修改任务 #" + strconv.FormatInt(task.ID, 10)} {
		reply := sendBoundFeishuCommand(t, app, command, command+"\n优先级=紧急\n严重程度=致命")
		if (!strings.Contains(reply, "字段") && !strings.Contains(reply, "严重程度")) || strings.Contains(reply, "待确认") {
			t.Fatalf("unexpected task severity response: %s", reply)
		}
	}
	if tasks := data.ListTasks(1); len(tasks) != 1 || tasks[0].Priority != "P2" {
		t.Fatalf("invalid severity should not partially write the task: %+v", tasks)
	}
}
