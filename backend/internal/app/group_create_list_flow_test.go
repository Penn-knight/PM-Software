package app

import (
	"fmt"
	"net/url"
	"slices"
	"strings"
	"testing"
	"time"

	"project-management-system/backend/internal/domain"
	"project-management-system/backend/internal/store"
)

func TestGroupBugVersionOnlyFollowsMatchingListUntilEdited(t *testing.T) {
	app, data, _ := groupFlowFixture(t)
	owner, _ := data.UserByID(2)
	folder, err := data.CreateBugList(store.CreateTaskListInput{ProjectID: 1, Name: "2026"}, owner)
	if err != nil {
		t.Fatal(err)
	}
	newList := func(name string) groupCreateList {
		t.Helper()
		list, err := data.CreateBugList(store.CreateTaskListInput{ProjectID: 1, ParentID: folder.ID, Name: name}, owner)
		if err != nil {
			t.Fatal(err)
		}
		return groupCreateList{ID: list.ID, Name: list.Name}
	}
	first, second := newList("1.8.0.0"), newList("1.9.0.0")
	draft, err := app.buildGroupCreateDraft(1, owner, "bug", "版本测试", first)
	if err != nil || draft.Bug.FoundVersionID != 0 {
		t.Fatalf("unexpected default with demo data: %v %v", draft, err)
	}
	menu, err := app.groupDraftEditMenu(1, owner, "bug", first.ID, draft)
	if err != nil || !strings.Contains(menu, "版本：-空-") || strings.Contains(menu, "v0.1") {
		t.Fatalf("empty version in draft: %s, %v", menu, err)
	}
	version, err := data.CreateVersion(store.CreateVersionInput{ProjectID: 1, Name: second.Name}, owner)
	if err != nil {
		t.Fatal(err)
	}
	switchList := func(list groupCreateList, want int64) {
		t.Helper()
		app.syncGroupCreateDraftList(1, owner, "bug", draft, list)
		if got := draft.Bug.FoundVersionID; got != want {
			t.Fatalf("list %s: got %d, want %d", list.Name, got, want)
		}
	}
	switchList(second, version.ID)
	switchList(first, 0)
	for _, edit := range []string{"版本=" + version.Name, "版本=清空"} {
		cmd := groupWorkCommand{Kind: "bug", Draft: draft}
		if problem, err := app.applyGroupDraftEdits(1, owner, &cmd, nil, []string{edit}); problem != "" || err != nil {
			t.Fatalf("%s: %s %v", edit, problem, err)
		}
		if edit == "版本=清空" {
			switchList(second, 0)
		} else {
			switchList(second, version.ID)
			switchList(first, version.ID)
		}
	}
}

func TestGroupCreateChoosesListInAutoMode(t *testing.T) {
	app, data, _ := groupFlowFixture(t)
	owner, _ := data.UserByID(2)
	if err := data.PatchProjectAPISettings(1, map[string]string{"fs_submit_mode": "auto", "fs_submitter_id": "2", "fs_task_list_id": "", "fs_bug_list_id": "choose"}); err != nil {
		t.Fatal(err)
	}
	newList := func(name string, parentID int64, bug bool) domain.TaskList {
		t.Helper()
		create := data.CreateTaskList
		if bug {
			create = data.CreateBugList
		}
		list, err := create(store.CreateTaskListInput{ProjectID: 1, ParentID: parentID, Name: name}, owner)
		if err != nil {
			t.Fatal(err)
		}
		return list
	}
	send := func(id, text string) string { return sendBoundFeishuCommand(t, app, id, text) }
	// groupFlowFixture already provides the task list 版本 / 迭代一.
	if reply := send("disabled", "新建任务 禁用时的操作"); reply == "" || strings.Contains(reply, "迭代一") || len(data.ListTasks(1)) != 0 {
		t.Fatalf("disabled creation unexpectedly offered a list or created a task: %s", reply)
	}
	if err := data.PatchProjectAPISettings(1, map[string]string{"fs_task_list_id": "choose"}); err != nil {
		t.Fatal(err)
	}
	if prompt := send("first", "新建任务 独立任务"); !strings.Contains(prompt, "版本") || !strings.Contains(prompt, "迭代一") || len(data.ListTasks(1)) != 0 {
		t.Fatalf("single task list should be shown before creating: %s", prompt)
	}
	if reply := send("confirm-first", "确认"); !strings.Contains(reply, "已创建任务") || strings.Contains(reply, "://") || len(data.ListTasks(1)) != 1 {
		t.Fatal(reply)
	}
	location, err := domain.ChinaLocation()
	if err != nil {
		t.Fatal(err)
	}
	checkSchedule := func(assignee int64, start, due string, createdAt time.Time) {
		t.Helper()
		day := createdAt.In(location)
		if assignee != owner.ID || start != day.Format(time.DateOnly) || due != day.AddDate(0, 0, 7).Format(time.DateOnly) {
			t.Fatalf("unexpected creation defaults: assignee %d, start %q, due %q", assignee, start, due)
		}
	}
	task := data.ListTasks(1)[0]
	checkSchedule(task.AssigneeID, task.StartDate, task.DueDate, task.CreatedAt)
	WithPublicBaseURL(&url.URL{Scheme: "https", Host: "pm.example.test", Path: "/team/"})(app)
	bugFolder := newList("缺陷目录", 0, true)
	bugList := newList("缺陷回归", bugFolder.ID, true)
	version, err := data.CreateVersion(store.CreateVersionInput{ProjectID: 1, Name: bugList.Name}, owner)
	if err != nil {
		t.Fatal(err)
	}
	if prompt := send("bug", "新建缺陷 登录报错"); !strings.Contains(prompt, "缺陷目录") || !strings.Contains(prompt, "缺陷回归") || strings.Contains(prompt, "迭代一") || len(data.ListBugs(1)) != 0 {
		t.Fatalf("bug selection should only list bug paths: %s", prompt)
	}
	created := send("confirm-bug", "确认")
	bugs := data.ListBugs(1)
	if len(bugs) != 1 || bugs[0].BugListID != bugList.ID || bugs[0].Title != "登录报错" {
		t.Fatalf("unexpected bug creation: %+v", bugs)
	}
	bug := bugs[0]
	checkSchedule(bug.AssigneeID, bug.StartDate, bug.DueDate, bug.CreatedAt)
	if bug.FoundVersionID != version.ID || bug.Type != "功能" || bug.Priority != "P2" || bug.Severity != domain.BugSeverityMajor || bug.IsReproducible || !slices.Equal(bug.Platforms, []string{"iOS", "Android", "PC"}) {
		t.Fatalf("unexpected bug defaults in saved record: %+v", bug)
	}
	bugLink := fmt.Sprintf("https://pm.example.test/team/?bug=%d", bugs[0].ID)
	for _, detail := range []string{"缺陷", "#" + bugs[0].BugCode, "登录报错", "待开始", bugFolder.Name, bugList.Name, bugLink} {
		if !strings.Contains(created, detail) {
			t.Fatalf("missing %q in creation reply %q", detail, created)
		}
	}
	folder := newList("多清单目录", 0, false)
	var choices []domain.TaskList
	for i := range 7 {
		choices = append(choices, newList(fmt.Sprintf("测试清单%02d", i+1), folder.ID, false))
	}
	if err := data.PatchProjectAPISettings(1, map[string]string{"fs_task_list_id": fmt.Sprint(choices[0].ID)}); err != nil {
		t.Fatal(err)
	}
	first := send("multiple", "新建任务 指定清单任务")
	again := send("ambiguous", "确认")
	second := send("browse", "清单 第2页")
	if !strings.Contains(first, folder.Name) || !strings.Contains(again, folder.Name) || strings.Contains(first+second, "缺陷回归") || len(data.ListTasks(1)) != 1 {
		t.Fatalf("ambiguous selection should show available task lists: %q / %q / %q", first, again, second)
	}
	var selected domain.TaskList
	firstPageCount := 0
	if strings.Contains(first, "迭代一") {
		firstPageCount++
	}
	for _, choice := range choices {
		onFirst, onSecond := strings.Contains(first, choice.Name), strings.Contains(second, choice.Name)
		if onFirst == onSecond {
			t.Fatalf("expected list %q on precisely one page: %q / %q", choice.Name, first, second)
		}
		if onSecond {
			selected = choice
		} else {
			firstPageCount++
		}
	}
	if firstPageCount != 6 {
		t.Fatalf("expected six choices on first page: %q", first)
	}
	if selected.ID == 0 || !strings.Contains(second, fmt.Sprintf("#%d", selected.ID)) {
		t.Fatalf("missing selectable ID on second page: %q", second)
	}
	taskReply := send("pick", fmt.Sprintf("确认清单 #%d", selected.ID))
	tasks := data.ListTasks(1)
	if len(tasks) != 2 {
		t.Fatalf("created %d tasks", len(tasks))
	}
	for _, task := range tasks {
		if task.Title == "指定清单任务" && task.TaskListID == selected.ID {
			for _, detail := range []string{fmt.Sprintf("已创建任务 #%d %s", task.ID, task.Title), folder.Name + " / " + selected.Name, "状态：待开始", fmt.Sprintf("https://pm.example.test/team/?task=%d", task.ID)} {
				if !strings.Contains(taskReply, detail) {
					t.Fatalf("missing %q in task receipt %q", detail, taskReply)
				}
			}
			return
		}
	}
	t.Fatalf("chosen list %d was not used", selected.ID)
}

func TestGroupCreateRechecksListBeforeWriting(t *testing.T) {
	app, data, _ := groupFlowFixture(t)
	owner, _ := data.UserByID(2)
	listID := boundFeishuTaskList(t, data)
	send := func(id, text string) string { return sendBoundFeishuCommand(t, app, id, text) }
	if prompt := send("create", "新建任务 清单变更测试"); !strings.Contains(prompt, "迭代一") {
		t.Fatal(prompt)
	}
	if err := data.DeleteTaskList(1, listID, owner); err != nil {
		t.Fatal(err)
	}
	lists, err := data.ListVisibleTaskLists(1, owner.ID)
	if err != nil || len(lists) != 1 {
		t.Fatalf("expected only the original folder: %v, %v", lists, err)
	}
	if _, err := data.CreateTaskList(store.CreateTaskListInput{ProjectID: 1, ParentID: lists[0].ID, Name: "替代清单"}, owner); err != nil {
		t.Fatal(err)
	}
	if reply := send("plain-confirm", "确认"); reply == "" || strings.Contains(reply, "已创建") || len(data.ListTasks(1)) != 0 {
		t.Fatalf("replaced list silently redirected creation: %q", reply)
	}
	reply := send("choose-deleted", fmt.Sprintf("确认清单 #%d", listID))
	if reply == "" || strings.Contains(reply, "已创建") || len(data.ListTasks(1)) != 0 {
		t.Fatalf("deleted list accepted or failure not reported: %q", reply)
	}
}

func TestGroupCreatePendingBeforeListSelectionUpgrade(t *testing.T) {
	app, data, _ := groupFlowFixture(t)
	settings, err := data.ProjectAPISettings(1)
	if err != nil {
		t.Fatal(err)
	}
	conf, botID := groupConnection(settings, "feishu")
	binding := groupKey("feishu", botID, conf["room_id"], conf["sender_id"])
	key := groupKey("pending", binding, conf["submitter_id"], conf["task_list_id"], conf["bug_list_id"], conf["submit_mode"], conf["wake_mode"], conf["wake_word"])
	// This is the old on-disk format with no confirmed list ID.
	acquired, _, err := data.ClaimGroupBotRecord(1, key, `{"Action":"create","Kind":"task","Text":"旧会话任务","Number":0}`, time.Now().Add(time.Minute))
	if err != nil || !acquired {
		t.Fatalf("could not seed old pending command: %v", err)
	}
	prompt := sendBoundFeishuCommand(t, app, "legacy", "确认")
	if !strings.Contains(prompt, "迭代一") || len(data.ListTasks(1)) != 0 {
		t.Fatalf("old pending command did not ask for a destination: %q", prompt)
	}
	sendBoundFeishuCommand(t, app, "legacy-choice", "确认清单 #"+conf["task_list_id"])
	if tasks := data.ListTasks(1); len(tasks) != 1 || tasks[0].Title != "旧会话任务" {
		t.Fatalf("old pending command lost original payload: %v", tasks)
	}
}
