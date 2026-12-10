package app

import (
	"fmt"
	"slices"
	"strings"
	"testing"

	"project-management-system/backend/internal/domain"
	"project-management-system/backend/internal/store"
)

func TestGroupBotDraftFullFieldsEditAndZeroOneTwoFlow(t *testing.T) {
	app, data, _ := groupFlowFixture(t)
	owner, _ := data.UserByID(2)
	if err := data.PatchProjectAPISettings(1, map[string]string{
		"fs_submitter_id": "2",
		"fs_submit_mode":  "confirm",
		"fs_task_list_id": "choose",
		"fs_bug_list_id":  "choose",
	}); err != nil {
		t.Fatal(err)
	}
	bugFolder, err := data.CreateBugList(store.CreateTaskListInput{ProjectID: 1, Name: "2026年版本"}, owner)
	if err != nil {
		t.Fatal(err)
	}
	bugList, err := data.CreateBugList(store.CreateTaskListInput{ProjectID: 1, ParentID: bugFolder.ID, Name: "1.8.0.0 版本"}, owner)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := data.CreateVersion(store.CreateVersionInput{ProjectID: 1, Name: "1.8.0.0"}, owner); err != nil {
		t.Fatal(err)
	}

	send := func(id, text string) string { return sendBoundFeishuCommand(t, app, id, text) }

	// 1. 新建缺陷：返回默认填充的全部字段 + 确认【0】，取消【1】，更改字段【2】
	prompt := send("create-bug", "新建缺陷 【引导】- 新手引导导致任务异常崩溃")
	for _, want := range []string{
		"待确认：新建缺陷「【引导】- 新手引导导致任务异常崩溃」",
		"所属项目：",
		"所属清单：2026年版本 / 1.8.0.0 版本",
		"类型：功能",
		"缺陷名称：【引导】- 新手引导导致任务异常崩溃",
		"当前状态：待开始",
		"发现版本：1.8.0.0",
		"优先级：中",
		"严重程度：一般",
		"是否必现：否",
		"平台：iOS、Android、PC",
		"负责人：" + owner.DisplayName,
		"开始时间：",
		"截止时间：",
		"复现步骤：\n1、",
		"预期结果：\n1、",
		"实际结果：\n1、",
		"创建人：" + owner.DisplayName,
		"关注人：" + owner.DisplayName,
		"请在 10 分钟内回复：确认【0】，取消【1】，更改字段【2】。",
	} {
		if !strings.Contains(prompt, want) {
			t.Fatalf("create prompt missing %q:\n%s", want, prompt)
		}
	}

	// 2. 回复 2：返回可更改字段列表（按指定格式含当前值与选项提示）
	menu := send("edit-menu", "2")
	for _, want := range []string{
		"可更改的缺陷字段",
		"类型：（功能、界面、性能、安全、兼容、协议、弱网、接口、SDK）",
		"标题：【引导】- 新手引导导致任务异常崩溃",
		"状态：待开始",
		"版本：1.8.0.0（根据清单自动读取）",
		"优先级：（",
		"严重程度：（阻塞、严重、一般、轻微、建议）",
		"平台：（",
		"是否必现：（是、否）",
		"开始时间：（YYYY-MM-DD）",
		"截止时间：（YYYY-MM-DD）",
		"复现步骤：",
		"预期结果：",
		"实际结果：",
		"创建人：" + owner.DisplayName,
		"关注人：" + owner.DisplayName + "（自动添加创建者人为关注人）",
		"发送「字段名=新值」，例如「优先级=高」。多选值用顿号分隔，可选字段可填「清空」。",
		"更换清单请发送「选择清单 #编号」。确认【0】 / 取消【1】 / 更改字段【2】。",
	} {
		if !strings.Contains(menu, want) {
			t.Fatalf("edit menu missing %q:\n%s", want, menu)
		}
	}

	// 3. 批量修改多个默认字段
	edited := send("apply-edits", "优先级=紧急\n严重程度=阻塞\n平台=iOS、PC\n是否必现=是\n复现步骤=1、进入1.8.0.0版本新手引导，2、点击跳过按钮，3、触发崩溃\n测试环境=iOS 18.2")
	for _, want := range []string{
		"已更新字段",
		"优先级：紧急",
		"严重程度：阻塞",
		"平台：iOS、PC",
		"是否必现：是",
		"复现步骤：\n1、进入1.8.0.0版本新手引导，\n2、点击跳过按钮，\n3、触发崩溃",
		"预期结果：\n1、",
		"实际结果：\n1、",
		"确认【0】，取消【1】，更改字段【2】",
	} {
		if !strings.Contains(edited, want) {
			t.Fatalf("edited preview missing %q:\n%s", want, edited)
		}
	}
	if len(data.ListBugs(1)) != 0 {
		t.Fatal("draft edits should not create bug before confirming 0")
	}

	// 4. 回复 0：确认写入并返回完整字段回执
	receipt := send("confirm-zero", "0")
	bugs := data.ListBugs(1)
	if len(bugs) != 1 {
		t.Fatalf("expected 1 created bug, got %d (%s)", len(bugs), receipt)
	}
	bug := bugs[0]
	if bug.BugListID != bugList.ID || bug.Priority != "P0" || bug.Severity != domain.BugSeverityBlocker ||
		!bug.IsReproducible || !slices.Equal(bug.Platforms, []string{"iOS", "PC"}) ||
		bug.ReproduceSteps != "1、进入1.8.0.0版本新手引导，2、点击跳过按钮，3、触发崩溃" || bug.Environment != "iOS 18.2" {
		t.Fatalf("persisted bug did not retain edited fields: %+v", bug)
	}
	wantDesc := `<div data-pm-rich-text="1"><p>复现步骤:</p><p>1、进入1.8.0.0版本新手引导，</p><p>2、点击跳过按钮，</p><p>3、触发崩溃</p><p><br></p><p>预期结果:</p><p>1、</p><p><br></p><p>实际结果:</p><p>1、</p></div>`
	if bug.Description != wantDesc {
		t.Fatalf("unexpected structured bug description:\ngot:  %q\nwant: %q", bug.Description, wantDesc)
	}
	for _, want := range []string{
		"已创建缺陷 #" + bug.BugCode,
		"所属项目：",
		"优先级：紧急",
		"严重程度：阻塞",
		"平台：iOS、PC",
		"是否必现：是",
		"复现步骤：\n1、进入1.8.0.0版本新手引导，\n2、点击跳过按钮，\n3、触发崩溃",
		"预期结果：\n1、",
		"实际结果：\n1、",
	} {
		if !strings.Contains(receipt, want) {
			t.Fatalf("receipt missing %q:\n%s", want, receipt)
		}
	}

	// 5. 查询（单条按编号 & 列表查询）均返回全部字段
	for _, q := range []string{"查询缺陷 #" + bug.BugCode, "查询所有缺陷"} {
		reply := send("query-"+q, q)
		for _, want := range []string{
			"#" + bug.BugCode,
			"所属项目：",
			"所属清单：2026年版本 / 1.8.0.0 版本",
			"优先级：紧急",
			"严重程度：阻塞",
			"平台：iOS、PC",
			"是否必现：是",
			"复现步骤：\n1、进入1.8.0.0版本新手引导，\n2、点击跳过按钮，\n3、触发崩溃",
			"预期结果：\n1、",
			"实际结果：\n1、",
			"创建时间：",
			"更新时间：",
		} {
			if !strings.Contains(reply, want) {
				t.Fatalf("query %q missing %q:\n%s", q, want, reply)
			}
		}
	}

	// 6. 回复 1：取消新建
	taskPrompt := send("create-task", "新建任务 取消验证任务")
	if !strings.Contains(taskPrompt, "确认【0】，取消【1】，更改字段【2】") || !strings.Contains(taskPrompt, "优先级：中") {
		t.Fatalf("unexpected task prompt:\n%s", taskPrompt)
	}
	if cancelReply := send("cancel-one", "1"); !strings.Contains(cancelReply, "已取消") {
		t.Fatalf("cancel via 1 failed: %s", cancelReply)
	}
	if len(data.ListTasks(1)) != 0 {
		t.Fatal("cancelled task should not be persisted")
	}

	// 7. 多清单场景下：选择清单 #编号 -> 改字段 -> 0 确认
	taskLists, err := data.ListVisibleTaskLists(1, owner.ID)
	if err != nil {
		t.Fatal(err)
	}
	var rootFolderID int64
	for _, l := range taskLists {
		if l.ParentID == 0 {
			rootFolderID = l.ID
			break
		}
	}
	secondList, err := data.CreateTaskList(store.CreateTaskListInput{ProjectID: 1, ParentID: rootFolderID, Name: "迭代二"}, owner)
	if err != nil {
		t.Fatal(err)
	}
	multiPrompt := send("multi-task", "新建任务 多清单可改字段任务")
	if !strings.Contains(multiPrompt, "选择清单 #") || !strings.Contains(multiPrompt, "更改字段【2】") {
		t.Fatalf("unexpected multi-list prompt:\n%s", multiPrompt)
	}
	picked := send("pick-list", fmt.Sprintf("选择清单 #%d", secondList.ID))
	if !strings.Contains(picked, "已选择清单") || !strings.Contains(picked, "迭代二") || !strings.Contains(picked, "确认【0】，取消【1】，更改字段【2】") {
		t.Fatalf("unexpected select-list response:\n%s", picked)
	}
	send("edit-task-prio", "优先级=高\n预估工时=4.5")
	send("confirm-task-zero", "0")
	tasks := data.ListTasks(1)
	if len(tasks) != 1 || tasks[0].TaskListID != secondList.ID || tasks[0].Priority != "P1" || tasks[0].EstimateHours != 4.5 {
		t.Fatalf("unexpected created task: %+v", tasks)
	}
}
