package app

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"testing"
	"time"

	"project-management-system/backend/internal/auth"
	"project-management-system/backend/internal/domain"
	"project-management-system/backend/internal/store"
)

func TestFeishuReplyCardFormattingAndFallback(t *testing.T) {
	// 1. Success card with clickable link & dimmed empty field
	cardJSON, err := buildFeishuReplyCard("已创建缺陷 #100004 登录白屏\n所属清单：2026年版本 / 1.8.0.0\n查看缺陷：https://pm.example.test/?bug=4\n测试环境：未填写\n请在 10 分钟内回复：确认【0】，取消【1】。", nil)
	if err != nil {
		t.Fatal(err)
	}
	var card feishuCard
	if err := json.Unmarshal([]byte(cardJSON), &card); err != nil {
		t.Fatal(err)
	}
	if card.Header == nil || card.Header.Template != "green" || !strings.Contains(card.Header.Title.Content, "已创建缺陷 #100004") {
		t.Fatalf("unexpected success card header: %+v", card.Header)
	}
	if len(card.Elements) == 0 || !strings.Contains(card.Elements[0].Content, "[点击查看详情](https://pm.example.test/?bug=4)") {
		t.Fatalf("expected clickable markdown link in card: %+v", card.Elements)
	}
	if !strings.Contains(card.Elements[0].Content, `<font color='grey'>未填写</font>`) {
		t.Fatalf("expected dimmed empty value in card: %+v", card.Elements)
	}
	if !strings.Contains(cardJSON, `"tag":"note"`) {
		t.Fatalf("expected note footer in card: %s", cardJSON)
	}

	// 2. Help card uses indigo header
	helpCardJSON, err := buildFeishuReplyCard(feishuGroupHelp, nil)
	if err != nil {
		t.Fatal(err)
	}
	var helpCard feishuCard
	if err := json.Unmarshal([]byte(helpCardJSON), &helpCard); err != nil {
		t.Fatal(err)
	}
	if helpCard.Header == nil || helpCard.Header.Template != "indigo" {
		t.Fatalf("unexpected help card header: %+v", helpCard.Header)
	}

	// 3. Automatic plain-text fallback when Feishu rejects interactive card
	data := store.NewMemoryStore()
	member, _ := data.UserByID(2)
	keys := auth.NewTokenService("fixture-fallback-key")
	secret, err := keys.SealIntegrationSecret("1/fs_app_secret", "fixture-secret")
	if err != nil {
		t.Fatal(err)
	}
	if err := data.PatchProjectAPISettings(1, map[string]string{
		"fs_enabled":      "1",
		"fs_transport":    "long_connection",
		"fs_app_id":       "cli_fallback",
		"fs_app_secret":   secret,
		"fs_room_id":      "oc_fb",
		"fs_sender_id":    "ou_fb",
		"fs_submitter_id": strconv.FormatInt(member.ID, 10),
	}); err != nil {
		t.Fatal(err)
	}
	app := New(data, keys, "", nil, nil)
	var seenTypes []string
	var fallbackText string
	app.feishu.transport = feishuTestTransport(func(r *http.Request) (*http.Response, error) {
		switch r.URL.Path {
		case "/open-apis/auth/v3/tenant_access_token/internal":
			return &http.Response{StatusCode: 200, Header: make(http.Header), Body: io.NopCloser(strings.NewReader(`{"code":0,"tenant_access_token":"tok","expire":7200}`))}, nil
		case "/open-apis/bot/v3/info":
			return &http.Response{StatusCode: 200, Header: make(http.Header), Body: io.NopCloser(strings.NewReader(`{"code":0,"bot":{"open_id":"ou_bot"}}`))}, nil
		case "/open-apis/im/v1/messages/om_fb_help/reply":
			var body map[string]string
			_ = json.NewDecoder(r.Body).Decode(&body)
			seenTypes = append(seenTypes, body["msg_type"])
			if body["msg_type"] == "interactive" {
				if !strings.Contains(body["content"], `"tag":"collapsible_panel"`) {
					t.Errorf("bare mention did not produce the help panels")
				}
				return &http.Response{StatusCode: 200, Header: make(http.Header), Body: io.NopCloser(strings.NewReader(`{"code":230099,"msg":"card unsupported"}`))}, nil
			}
			var payload struct {
				Text string `json:"text"`
			}
			_ = json.Unmarshal([]byte(body["content"]), &payload)
			fallbackText = payload.Text
			return &http.Response{StatusCode: 200, Header: make(http.Header), Body: io.NopCloser(strings.NewReader(`{"code":0,"data":{"message_id":"om_ok"}}`))}, nil
		default:
			return nil, fmt.Errorf("unexpected %s", r.URL.Path)
		}
	})

	// Bare @bot (empty text after removing mention) -> help card -> fallback to text
	var ev feishuEvent
	raw := `{"schema":"2.0","header":{"event_type":"im.message.receive_v1","app_id":"cli_fallback"},"event":{"sender":{"sender_type":"user","sender_id":{"open_id":"ou_fb"}},"message":{"message_id":"om_fb_help","chat_id":"oc_fb","chat_type":"group","message_type":"text","content":"{\"text\":\"@_user_1 \"}","mentions":[{"key":"@_user_1","id":{"open_id":"ou_bot"}}]}}}`
	if err := json.Unmarshal([]byte(raw), &ev); err != nil {
		t.Fatal(err)
	}
	if err := app.handleFeishuSocketEvent(t.Context(), 1, "cli_fallback", &ev); err != nil {
		t.Fatalf("fallback failed: %v", err)
	}
	if len(seenTypes) != 2 || seenTypes[0] != "interactive" || seenTypes[1] != "text" {
		t.Fatalf("expected interactive->text fallback, got %v", seenTypes)
	}
	if fallbackText != feishuGroupHelp {
		t.Fatalf("expected bare @bot to return help, got: %s", fallbackText)
	}
}

func TestGroupBotOptimizedOperationsAndFeedback(t *testing.T) {
	app, data, _ := groupFlowFixture(t)
	WithPublicBaseURL(&url.URL{Scheme: "https", Host: "pm.example.test"})(app)
	owner, _ := data.UserByID(2)
	member, _ := data.UserByID(3)
	taskListID := boundFeishuTaskList(t, data)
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
	bugListA, err := data.CreateBugList(store.CreateTaskListInput{ProjectID: 1, ParentID: bugFolder.ID, Name: "1.8.0.0版本"}, owner)
	if err != nil {
		t.Fatal(err)
	}
	bugListB, err := data.CreateBugList(store.CreateTaskListInput{ProjectID: 1, ParentID: bugFolder.ID, Name: "1.9.0.0版本"}, owner)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := data.CreateVersion(store.CreateVersionInput{ProjectID: 1, Name: "1.8.0.0"}, owner); err != nil {
		t.Fatal(err)
	}
	if _, err := data.CreateVersion(store.CreateVersionInput{ProjectID: 1, Name: "1.9.0.0"}, owner); err != nil {
		t.Fatal(err)
	}

	send := func(id, text string) string { return sendBoundFeishuCommand(t, app, id, text) }

	// 1. Bare empty command returns structured help
	if help := send("bare-at", "   "); !strings.Contains(help, "Q-FORGE 群机器人指令速查") || !strings.Contains(help, "我的待办") {
		t.Fatalf("expected bare @bot help, got: %s", help)
	}

	// 2. One-shot multi-line bug create with name-based list + fields
	prompt := send("oneshot-bug", "新建缺陷 【背包】- 切换页签闪退\n清单=1.8.0.0\n优先级=紧急\n严重程度=致命\n是否必现=是\n负责人="+member.DisplayName)
	for _, want := range []string{
		"待确认：新建缺陷「【背包】- 切换页签闪退」",
		"优先级：紧急",
		"严重程度：致命",
		"是否必现：是",
		"负责人：" + member.DisplayName,
		"确认【0】，取消【1】，更改字段【2】",
	} {
		if !strings.Contains(prompt, want) {
			t.Fatalf("one-shot prompt missing %q:\n%s", want, prompt)
		}
	}

	// 3. Invalid option error includes actual allowed choices
	invalidOpt := send("bad-prio", "优先级=超高")
	if !strings.Contains(invalidOpt, "可选值") || !strings.Contains(invalidOpt, "紧急") {
		t.Fatalf("expected invalid option hint with valid choices, got: %s", invalidOpt)
	}

	// 4. Switch list by name via 选择清单 1.9.0.0
	switched := send("switch-list-name", "选择清单 1.9.0.0")
	if !strings.Contains(switched, "已选择清单") || !strings.Contains(switched, "1.9.0.0") {
		t.Fatalf("name-based list selection failed: %s", switched)
	}

	// 5. Pending-conflict error describes WHAT is pending
	conflict := send("conflict-new", "新建任务 另一个任务")
	if !strings.Contains(conflict, "已有待确认的操作") || !strings.Contains(conflict, "【背包】- 切换页签闪退") {
		t.Fatalf("expected descriptive pending conflict, got: %s", conflict)
	}

	// 6. Confirm with natural alias "ok"
	created := send("confirm-ok", "ok")
	bugs := data.ListBugs(1)
	if len(bugs) != 1 || bugs[0].BugListID != bugListB.ID || bugs[0].Priority != "P0" || !bugs[0].IsReproducible || bugs[0].AssigneeID != member.ID {
		t.Fatalf("unexpected persisted bug: %+v (reply=%s)", bugs, created)
	}
	_ = bugListA
	bugCode := bugs[0].BugCode

	// 7. Direct lookup by #code
	direct := send("direct-lookup", "#"+bugCode)
	if !strings.Contains(direct, "【背包】- 切换页签闪退") || !strings.Contains(direct, "优先级：紧急") {
		t.Fatalf("direct #code lookup failed: %s", direct)
	}

	// 8. Quick comment with @Chinese display name (confirm mode -> 0)
	beforeNotifs := len(data.ListNotifications(member.ID))
	commentPrompt := send("comment-ask", "评论 #"+bugCode+" 已定位原因，@"+member.DisplayName+" 请复测")
	if !strings.Contains(commentPrompt, "待确认：给缺陷 #"+bugCode) || !strings.Contains(commentPrompt, "已定位原因") {
		t.Fatalf("unexpected comment confirmation prompt: %s", commentPrompt)
	}
	commentDone := send("comment-confirm", "0")
	if !strings.Contains(commentDone, "已添加评论到缺陷 #"+bugCode) || !strings.Contains(commentDone, "https://pm.example.test?bug=") {
		t.Fatalf("unexpected comment receipt: %s", commentDone)
	}
	comments := data.ListComments("bug", bugs[0].ID)
	if len(comments) != 1 || !strings.Contains(comments[0].Content, "@"+member.DisplayName) {
		t.Fatalf("expected persisted comment, got: %+v", comments)
	}
	if len(data.ListNotifications(member.ID)) <= beforeNotifs {
		t.Fatalf("expected @mention notification to be delivered to %s", member.DisplayName)
	}

	// 9. Quick reassign in auto mode (指派 #code 成员)
	if err := data.PatchProjectAPISettings(1, map[string]string{"fs_submit_mode": "auto"}); err != nil {
		t.Fatal(err)
	}
	assignReply := send("assign-owner", "指派 #"+bugCode+" "+owner.DisplayName)
	if !strings.Contains(assignReply, "已指派缺陷 #"+bugCode+" 给 "+owner.DisplayName) {
		t.Fatalf("unexpected assign receipt: %s", assignReply)
	}
	updatedBug, _ := data.BugByID(bugs[0].ID)
	if updatedBug.AssigneeID != owner.ID {
		t.Fatalf("expected bug assignee=%d, got %d", owner.ID, updatedBug.AssigneeID)
	}

	// 10. Relaxed status shortcut (#code 已解决)
	statusReply := send("short-status", "#"+bugCode+" 进行中")
	if !strings.Contains(statusReply, "缺陷 #"+bugCode+" 当前状态为「进行中」") {
		t.Fatalf("relaxed status syntax failed: %s", statusReply)
	}

	// 11. 我的待办 & 概览
	if _, err := data.CreateTask(store.CreateTaskInput{
		ProjectID: 1, TaskListID: taskListID, Title: "整理发版清单", Status: domain.TaskStatusInProgress, Priority: "P1", AssigneeID: owner.ID, StartDate: "2020-01-01", DueDate: "2020-01-01",
	}, owner); err != nil {
		t.Fatal(err)
	}
	myWork := send("my-work", "我的待办")
	for _, want := range []string{"我的待办", "整理发版清单", "【背包】- 切换页签闪退", "截止：2020-01-01"} {
		if !strings.Contains(myWork, want) {
			t.Fatalf("my_work missing %q:\n%s", want, myWork)
		}
	}
	if strings.Contains(myWork, "已逾期") || strings.Contains(myWork, groupOverdueMark) {
		t.Fatalf("plain deadlines must not repeat the overdue warning: %s", myWork)
	}
	overview := send("overview", "概览")
	for _, want := range []string{"项目概览", "【任务统计】", "【缺陷统计】", "【我的待办】", "致命 1", "已逾期 1"} {
		if !strings.Contains(overview, want) {
			t.Fatalf("overview missing %q:\n%s", want, overview)
		}
	}

	// 12. Multi-item query shows compact scannable rows with #code hint
	if _, err := data.CreateTask(store.CreateTaskInput{
		ProjectID: 1, TaskListID: taskListID, Title: "回归支付接口", Status: domain.TaskStatusNew, Priority: "P2", AssigneeID: member.ID,
	}, owner); err != nil {
		t.Fatal(err)
	}
	multiQuery := send("multi-query", "查询所有任务")
	if !strings.Contains(multiQuery, "整理发版清单") || !strings.Contains(multiQuery, "回归支付接口") || !strings.Contains(multiQuery, "查看完整详情") {
		t.Fatalf("expected compact multi-item query output, got:\n%s", multiQuery)
	}
	if strings.Contains(multiQuery, "预估工时：未填写") {
		t.Fatalf("multi-item query should be compact, not full verbose wall:\n%s", multiQuery)
	}

	// 13. Task draft & single-task query display only the concise requested field set
	taskDraft := send("task-concise-draft", "新建任务 【登录】- 新手引导异常崩溃")
	for _, want := range []string{
		"所属项目：",
		"ID：待生成",
		"所属清单：",
		"标题：【登录】- 新手引导异常崩溃",
		"状态：待开始",
		"父任务：无",
		"优先级：中",
		"负责人：" + owner.DisplayName,
		"截止时间：",
		"附件：0",
		"评论数：0",
		"关注者：1",
		"创建人：" + owner.DisplayName,
	} {
		if !strings.Contains(taskDraft, want) {
			t.Fatalf("task draft missing %q:\n%s", want, taskDraft)
		}
	}
	for _, unwanted := range []string{"类型：", "版本：", "模块：", "描述：", "预估工时：", "实际工时：", "进度：", "阻塞原因：", "取消原因：", "关闭原因：", "报告人：", "更新人："} {
		if strings.Contains(taskDraft, unwanted) {
			t.Fatalf("task draft should not contain %q:\n%s", unwanted, taskDraft)
		}
	}
	taskCreated := send("task-concise-confirm", "0")
	tasksAfter := data.ListTasks(1)
	newestTaskID := tasksAfter[len(tasksAfter)-1].ID
	for _, want := range []string{"所属项目：", fmt.Sprintf("ID：%d", newestTaskID), "所属清单：", "标题：【登录】- 新手引导异常崩溃", "状态：待开始", "父任务：无", "附件：0", "评论数：0", "关注者：1", "创建时间：", "更新时间："} {
		if !strings.Contains(taskCreated, want) {
			t.Fatalf("task receipt missing %q:\n%s", want, taskCreated)
		}
	}
	for _, unwanted := range []string{"预估工时：", "实际工时：", "进度：", "阻塞原因：", "报告人：", "更新人："} {
		if strings.Contains(taskCreated, unwanted) {
			t.Fatalf("task receipt should not contain %q:\n%s", unwanted, taskCreated)
		}
	}

	// 14. Web-created bug with structured HTML description renders in requested bug format without 测试环境
	webBug, err := data.CreateBug(store.CreateBugInput{
		ProjectID:   1,
		BugListID:   bugListA.ID,
		Title:       "【装备】- 装备与当前职业不符，需要置灰处理",
		Type:        "功能",
		Priority:    "P2",
		Severity:    domain.BugSeverityMajor,
		Platforms:   []string{"iOS", "Android", "PC"},
		AssigneeID:  owner.ID,
		StartDate:   "2026-12-08",
		DueDate:     "2026-12-15",
		Description: `<div data-pm-rich-text="1"><p>复现步骤:</p><p>1、打开背包查看非本职业装备</p><p><br></p><p>预期结果:</p><p>1、图标置灰显示</p><p><br></p><p>实际结果:</p><p>1、仍高亮显示</p></div>`,
	}, owner)
	if err != nil {
		t.Fatal(err)
	}
	webBugReply := send("web-bug-lookup", "查询缺陷 #"+webBug.BugCode)
	for _, want := range []string{
		"所属项目：",
		"ID：" + webBug.BugCode,
		"所属清单：2026年版本 / 1.8.0.0版本",
		"类型：功能",
		"缺陷名称：【装备】- 装备与当前职业不符，需要置灰处理",
		"当前状态：待开始",
		"优先级：中",
		"平台：iOS、Android、PC",
		"复现步骤：\n1、打开背包查看非本职业装备",
		"预期结果：\n1、图标置灰显示",
		"实际结果：\n1、仍高亮显示",
		"创建人：" + owner.DisplayName,
		"关注人：" + owner.DisplayName,
		"创建时间：",
		"更新时间：",
	} {
		if !strings.Contains(webBugReply, want) {
			t.Fatalf("web bug query missing %q:\n%s", want, webBugReply)
		}
	}
	if strings.Contains(webBugReply, "测试环境：") {
		t.Fatalf("web bug query should not display 测试环境:\n%s", webBugReply)
	}

	// 15. Combined status + optional assignee update
	// 15a. Status only -> assignee unchanged
	taskBefore, _ := data.TaskByID(newestTaskID)
	statusOnly := send("task-status-only", fmt.Sprintf("更改%d，状态进行中", newestTaskID))
	if !strings.Contains(statusOnly, "当前状态为「进行中」") {
		t.Fatalf("expected status-only update, got:\n%s", statusOnly)
	}
	taskMid, _ := data.TaskByID(newestTaskID)
	if taskMid.AssigneeID != taskBefore.AssigneeID {
		t.Fatalf("assignee should remain unchanged when omitted: got %d want %d", taskMid.AssigneeID, taskBefore.AssigneeID)
	}
	// 15b. Status + assignee together on task (更改ID，状态待开始，负责人XXX)
	combinedTask := send("task-status-assignee", fmt.Sprintf("更改%d，状态待开始，负责人%s", newestTaskID, member.DisplayName))
	if !strings.Contains(combinedTask, "当前状态为「待开始」") || !strings.Contains(combinedTask, "负责人已改为「"+member.DisplayName+"」") || !strings.Contains(combinedTask, "负责人："+member.DisplayName) {
		t.Fatalf("combined task status+assignee failed:\n%s", combinedTask)
	}
	taskUpdated, _ := data.TaskByID(newestTaskID)
	if taskUpdated.Status != domain.TaskStatusNew || taskUpdated.AssigneeID != member.ID {
		t.Fatalf("task not updated atomically: status=%s assignee=%d", taskUpdated.Status, taskUpdated.AssigneeID)
	}
	// 15c. Status + assignee together on bug (#code 已解决，负责人XXX) in confirm mode
	if err := data.PatchProjectAPISettings(1, map[string]string{"fs_submit_mode": "confirm"}); err != nil {
		t.Fatal(err)
	}
	combinedBugAsk := send("bug-status-assignee-ask", "#"+webBug.BugCode+" 已解决，负责人"+member.DisplayName)
	if !strings.Contains(combinedBugAsk, "状态改为「已解决」，负责人改为「"+member.DisplayName+"」") {
		t.Fatalf("expected combined confirm prompt, got:\n%s", combinedBugAsk)
	}
	combinedBugDone := send("bug-status-assignee-ok", "0")
	if !strings.Contains(combinedBugDone, "当前状态为「已解决」，负责人已改为「"+member.DisplayName+"」") {
		t.Fatalf("combined bug status+assignee confirm failed:\n%s", combinedBugDone)
	}
	bugUpdated, _ := data.BugByID(webBug.ID)
	if bugUpdated.Status != domain.BugStatusFixed || bugUpdated.AssigneeID != member.ID {
		t.Fatalf("bug not updated atomically: status=%s assignee=%d", bugUpdated.Status, bugUpdated.AssigneeID)
	}
	// 15d. Help mentions combined status+assignee & update-fields instructions
	if help := send("help-check-combined", "帮助"); !strings.Contains(help, "更改100015，状态待开始，负责人张三") || !strings.Contains(help, "修改缺陷 #100004 严重程度=致命") {
		t.Fatalf("help missing combined/update-fields syntax:\n%s", help)
	}

	// 16. Modify arbitrary fields on existing bug (confirm mode -> 0) and task (auto mode)
	bugEditAsk := send("edit-bug-fields-ask", "修改 #"+webBug.BugCode+" 优先级=紧急，严重程度=致命，是否必现=是，平台=iOS、PC\n复现步骤=1、进入装备界面，2、点击其他职业武器")
	for _, want := range []string{"待确认：修改缺陷 #" + webBug.BugCode, "优先级：紧急", "严重程度：致命", "是否必现：是", "平台：iOS、PC"} {
		if !strings.Contains(bugEditAsk, want) {
			t.Fatalf("bug field edit confirm prompt missing %q:\n%s", want, bugEditAsk)
		}
	}
	bugEditDone := send("edit-bug-fields-ok", "0")
	for _, want := range []string{"已修改缺陷 #" + webBug.BugCode, "优先级：紧急", "严重程度：致命", "是否必现：是", "平台：iOS、PC", "复现步骤：\n1、进入装备界面，\n2、点击其他职业武器"} {
		if !strings.Contains(bugEditDone, want) {
			t.Fatalf("bug field edit receipt missing %q:\n%s", want, bugEditDone)
		}
	}
	bugAfterEdit, _ := data.BugByID(webBug.ID)
	if bugAfterEdit.Priority != "P0" || bugAfterEdit.Severity != domain.BugSeverityBlocker || !bugAfterEdit.IsReproducible {
		t.Fatalf("persisted bug did not retain updated fields: %+v", bugAfterEdit)
	}

	if err := data.PatchProjectAPISettings(1, map[string]string{"fs_submit_mode": "auto"}); err != nil {
		t.Fatal(err)
	}
	taskEditDone := send("edit-task-fields", fmt.Sprintf("修改 #%d 标题=更新后的新手引导任务，优先级=高，截止时间=2026-12-30", newestTaskID))
	for _, want := range []string{fmt.Sprintf("已修改任务 #%d 更新后的新手引导任务", newestTaskID), "优先级：高", "截止时间：2026-12-30"} {
		if !strings.Contains(taskEditDone, want) {
			t.Fatalf("task field edit receipt missing %q:\n%s", want, taskEditDone)
		}
	}
	taskAfterEdit, _ := data.TaskByID(newestTaskID)
	if taskAfterEdit.Title != "更新后的新手引导任务" || taskAfterEdit.Priority != "P1" || taskAfterEdit.DueDate != "2026-12-30" {
		t.Fatalf("persisted task did not retain updated fields: %+v", taskAfterEdit)
	}
}

func TestFeishuGroupAttachmentAllThreeModes(t *testing.T) {
	t.Setenv("UPLOAD_DIR", t.TempDir())
	data := store.NewMemoryStore()
	owner, _ := data.UserByID(2)
	folder, err := data.CreateTaskList(store.CreateTaskListInput{ProjectID: 1, Name: "版本"}, owner)
	if err != nil {
		t.Fatal(err)
	}
	taskList, err := data.CreateTaskList(store.CreateTaskListInput{ProjectID: 1, ParentID: folder.ID, Name: "1.8.0.0"}, owner)
	if err != nil {
		t.Fatal(err)
	}
	task, err := data.CreateTask(store.CreateTaskInput{ProjectID: 1, TaskListID: taskList.ID, Title: "附件测试任务"}, owner)
	if err != nil {
		t.Fatal(err)
	}
	bugFolder, err := data.CreateBugList(store.CreateTaskListInput{ProjectID: 1, Name: "缺陷目录"}, owner)
	if err != nil {
		t.Fatal(err)
	}
	bugList, err := data.CreateBugList(store.CreateTaskListInput{ProjectID: 1, ParentID: bugFolder.ID, Name: "1.8.0.0"}, owner)
	if err != nil {
		t.Fatal(err)
	}
	bug, err := data.CreateBug(store.CreateBugInput{ProjectID: 1, BugListID: bugList.ID, Title: "附件测试缺陷"}, owner)
	if err != nil {
		t.Fatal(err)
	}

	keys := auth.NewTokenService("fixture-attach-key")
	secret, err := keys.SealIntegrationSecret("1/fs_app_secret", "fixture-secret")
	if err != nil {
		t.Fatal(err)
	}
	if err := data.PatchProjectAPISettings(1, map[string]string{
		"fs_enabled":      "1",
		"fs_transport":    "long_connection",
		"fs_app_id":       "cli_attach",
		"fs_app_secret":   secret,
		"fs_room_id":      "oc_attach",
		"fs_sender_id":    "ou_attach",
		"fs_submitter_id": strconv.FormatInt(owner.ID, 10),
	}); err != nil {
		t.Fatal(err)
	}

	app := New(data, keys, "", nil, nil)
	pngBytes := []byte("\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDRfake-png-bytes")
	mp4Bytes := []byte("\x00\x00\x00\x18ftypmp42fake-video-bytes")
	logBytes := []byte("2026-12-08 ERROR crash log")

	var replies []string
	app.feishu.transport = feishuTestTransport(func(r *http.Request) (*http.Response, error) {
		switch {
		case r.URL.Path == "/open-apis/auth/v3/tenant_access_token/internal":
			return &http.Response{StatusCode: 200, Header: make(http.Header), Body: io.NopCloser(strings.NewReader(`{"code":0,"tenant_access_token":"tok","expire":7200}`))}, nil
		case r.URL.Path == "/open-apis/bot/v3/info":
			return &http.Response{StatusCode: 200, Header: make(http.Header), Body: io.NopCloser(strings.NewReader(`{"code":0,"bot":{"open_id":"ou_bot"}}`))}, nil
		case r.URL.Path == "/open-apis/im/v1/messages/om_parent_video":
			resp := `{"code":0,"data":{"items":[{"msg_type":"media","body":{"content":"{\"file_key\":\"file_vid_1\",\"file_name\":\"复现录屏.mp4\"}"}}]}}`
			return &http.Response{StatusCode: 200, Header: make(http.Header), Body: io.NopCloser(strings.NewReader(resp))}, nil
		case r.URL.Path == "/open-apis/im/v1/messages/om_post_bug/resources/img_post_1":
			return &http.Response{StatusCode: 200, Header: make(http.Header), Body: io.NopCloser(strings.NewReader(string(pngBytes)))}, nil
		case r.URL.Path == "/open-apis/im/v1/messages/om_parent_video/resources/file_vid_1":
			return &http.Response{StatusCode: 200, Header: make(http.Header), Body: io.NopCloser(strings.NewReader(string(mp4Bytes)))}, nil
		case r.URL.Path == "/open-apis/im/v1/messages/om_step2_img/resources/img_step2_1":
			return &http.Response{StatusCode: 200, Header: make(http.Header), Body: io.NopCloser(strings.NewReader(string(pngBytes)))}, nil
		case r.URL.Path == "/open-apis/im/v1/messages/om_step2_file/resources/file_step2_1":
			return &http.Response{StatusCode: 200, Header: make(http.Header), Body: io.NopCloser(strings.NewReader(string(logBytes)))}, nil
		case strings.HasPrefix(r.URL.Path, "/open-apis/im/v1/messages/") && strings.HasSuffix(r.URL.Path, "/reply"):
			var body map[string]string
			_ = json.NewDecoder(r.Body).Decode(&body)
			var card feishuCard
			_ = json.Unmarshal([]byte(body["content"]), &card)
			var parts []string
			if card.Header != nil {
				parts = append(parts, card.Header.Title.Content)
			}
			for _, e := range card.Elements {
				if e.Content != "" {
					parts = append(parts, e.Content)
				}
			}
			replies = append(replies, strings.Join(parts, "\n"))
			return &http.Response{StatusCode: 200, Header: make(http.Header), Body: io.NopCloser(strings.NewReader(`{"code":0,"data":{"message_id":"om_reply"}}`))}, nil
		default:
			return nil, fmt.Errorf("unexpected request %s %s?%s", r.Method, r.URL.Path, r.URL.RawQuery)
		}
	})

	deliver := func(ev feishuEvent) {
		t.Helper()
		ev.Schema = "2.0"
		ev.Header.AppID = "cli_attach"
		ev.Header.Type = "im.message.receive_v1"
		ev.Event.Sender.Type = "user"
		ev.Event.Sender.ID.OpenID = "ou_attach"
		ev.Event.Message.ChatID = "oc_attach"
		ev.Event.Message.ChatType = "group"
		if err := app.handleFeishuSocketEvent(t.Context(), 1, "cli_attach", &ev); err != nil {
			t.Fatal(err)
		}
	}

	// 0. Unrelated standalone image without active session is silently ignored
	var stray feishuEvent
	stray.Event.Message.ID = "om_stray_img"
	stray.Event.Message.Type = "image"
	stray.Event.Message.Content = `{"image_key":"img_stray"}`
	deliver(stray)
	if len(replies) != 0 {
		t.Fatalf("stray image without attach session should be ignored, got replies: %v", replies)
	}

	// 1. Method A: Rich-text post with @bot + typed command (缺陷<code >附件) + embedded screenshot in one shot
	var postEv feishuEvent
	postEv.Event.Message.ID = "om_post_bug"
	postEv.Event.Message.Type = "post"
	postEv.Event.Message.Content = fmt.Sprintf(`{"title":"","content":[[{"tag":"at","user_id":"ou_bot"},{"tag":"text","text":" 缺陷%s附件"}],[{"tag":"img","image_key":"img_post_1"}]]}`, bug.BugCode)
	deliver(postEv)
	bugAtts := data.ListAttachments("bug", bug.ID)
	if len(bugAtts) != 1 || !strings.HasSuffix(bugAtts[0].FileName, ".png") {
		t.Fatalf("expected 1 PNG attachment on bug from post, got: %+v (replies=%v)", bugAtts, replies)
	}

	// 1b. Untyped 附件 #code prompts user to specify 任务 or 缺陷
	var untypedEv feishuEvent
	untypedEv.Event.Message.ID = "om_untyped_attach"
	untypedEv.Event.Message.Type = "text"
	untypedEv.Event.Message.Content = fmt.Sprintf(`{"text":"@_user_1 附件 #%s"}`, bug.BugCode)
	untypedEv.Event.Message.Mentions = []struct {
		Key string `json:"key"`
		ID  struct {
			OpenID string `json:"open_id"`
		} `json:"id"`
	}{{Key: "@_user_1", ID: struct {
		OpenID string `json:"open_id"`
	}{OpenID: "ou_bot"}}}
	deliver(untypedEv)
	if !strings.Contains(replies[len(replies)-1], "缺陷"+bug.BugCode+"附件") {
		t.Fatalf("expected typed attach hint for untyped command, got: %s", replies[len(replies)-1])
	}

	// 2. Method B: Reply to a video message in the group with @bot 缺陷<code>附件
	var quoteEv feishuEvent
	quoteEv.Event.Message.ID = "om_quote_video"
	quoteEv.Event.Message.ParentID = "om_parent_video"
	quoteEv.Event.Message.Type = "text"
	quoteEv.Event.Message.Content = fmt.Sprintf(`{"text":"@_user_1 缺陷%s附件"}`, bug.BugCode)
	quoteEv.Event.Message.Mentions = untypedEv.Event.Message.Mentions
	deliver(quoteEv)
	bugAtts = data.ListAttachments("bug", bug.ID)
	if len(bugAtts) != 2 || bugAtts[1].FileName != "复现录屏.mp4" {
		t.Fatalf("expected quoted MP4 video attached to bug, got: %+v", bugAtts)
	}

	// 3. Method C: Two-step batch upload to task (任务<id>附件 -> image + file -> 完成)
	var startEv feishuEvent
	startEv.Event.Message.ID = "om_start_attach"
	startEv.Event.Message.Type = "text"
	startEv.Event.Message.Content = fmt.Sprintf(`{"text":"@_user_1 任务%d附件"}`, task.ID)
	startEv.Event.Message.Mentions = quoteEv.Event.Message.Mentions
	deliver(startEv)
	if !strings.Contains(replies[len(replies)-1], "等待上传附件") {
		t.Fatalf("expected attach session prompt, got: %s", replies[len(replies)-1])
	}

	var imgEv feishuEvent
	imgEv.Event.Message.ID = "om_step2_img"
	imgEv.Event.Message.Type = "image"
	imgEv.Event.Message.Content = `{"image_key":"img_step2_1"}`
	deliver(imgEv)

	var fileEv feishuEvent
	fileEv.Event.Message.ID = "om_step2_file"
	fileEv.Event.Message.Type = "file"
	fileEv.Event.Message.Content = `{"file_key":"file_step2_1","file_name":"crash.log"}`
	deliver(fileEv)

	taskAtts := data.ListAttachments("task", task.ID)
	if len(taskAtts) != 2 || taskAtts[1].FileName != "crash.log" {
		t.Fatalf("expected 2 attachments on task from 2-step upload, got: %+v", taskAtts)
	}

	var finishEv feishuEvent
	finishEv.Event.Message.ID = "om_finish_attach"
	finishEv.Event.Message.Type = "text"
	finishEv.Event.Message.Content = `{"text":"@_user_1 完成"}`
	finishEv.Event.Message.Mentions = quoteEv.Event.Message.Mentions
	deliver(finishEv)
	if !strings.Contains(replies[len(replies)-1], "共上传 2 个附件") {
		t.Fatalf("expected finish summary with count 2, got: %s", replies[len(replies)-1])
	}

	// Post-finish standalone image is ignored again
	beforeCount := len(replies)
	var afterStray feishuEvent
	afterStray.Event.Message.ID = "om_stray_after"
	afterStray.Event.Message.Type = "image"
	afterStray.Event.Message.Content = `{"image_key":"img_stray_2"}`
	deliver(afterStray)
	if len(replies) != beforeCount {
		t.Fatalf("image after finish should be ignored, got extra replies: %v", replies[beforeCount:])
	}
}

func TestFeishuDuplicateAndStaleQueryNeverReplays(t *testing.T) {
	data := store.NewMemoryStore()
	owner, _ := data.UserByID(2)
	folder, err := data.CreateTaskList(store.CreateTaskListInput{ProjectID: 1, Name: "版本"}, owner)
	if err != nil {
		t.Fatal(err)
	}
	list, err := data.CreateTaskList(store.CreateTaskListInput{ProjectID: 1, ParentID: folder.ID, Name: "1.8.0.0"}, owner)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := data.CreateTask(store.CreateTaskInput{ProjectID: 1, TaskListID: list.ID, Title: "防重发验证任务", AssigneeID: owner.ID}, owner); err != nil {
		t.Fatal(err)
	}

	keys := auth.NewTokenService("fixture-dedup-key")
	secret, err := keys.SealIntegrationSecret("1/fs_app_secret", "fixture-secret")
	if err != nil {
		t.Fatal(err)
	}
	if err := data.PatchProjectAPISettings(1, map[string]string{
		"fs_enabled":      "1",
		"fs_transport":    "long_connection",
		"fs_app_id":       "cli_dedup",
		"fs_app_secret":   secret,
		"fs_room_id":      "oc_dedup",
		"fs_sender_id":    "ou_dedup",
		"fs_submitter_id": strconv.FormatInt(owner.ID, 10),
	}); err != nil {
		t.Fatal(err)
	}

	app := New(data, keys, "", nil, nil)
	replyCount := 0
	app.feishu.transport = feishuTestTransport(func(r *http.Request) (*http.Response, error) {
		switch {
		case r.URL.Path == "/open-apis/auth/v3/tenant_access_token/internal":
			return &http.Response{StatusCode: 200, Header: make(http.Header), Body: io.NopCloser(strings.NewReader(`{"code":0,"tenant_access_token":"tok","expire":7200}`))}, nil
		case r.URL.Path == "/open-apis/bot/v3/info":
			return &http.Response{StatusCode: 200, Header: make(http.Header), Body: io.NopCloser(strings.NewReader(`{"code":0,"bot":{"open_id":"ou_bot"}}`))}, nil
		case strings.HasSuffix(r.URL.Path, "/reply"):
			replyCount++
			return &http.Response{StatusCode: 200, Header: make(http.Header), Body: io.NopCloser(strings.NewReader(`{"code":0,"data":{"message_id":"om_reply"}}`))}, nil
		default:
			return nil, fmt.Errorf("unexpected %s", r.URL.Path)
		}
	})

	makeQuery := func(msgID string, createdAt time.Time) *feishuEvent {
		var ev feishuEvent
		ev.Schema = "2.0"
		ev.Header.AppID = "cli_dedup"
		ev.Header.Type = "im.message.receive_v1"
		ev.Event.Sender.Type = "user"
		ev.Event.Sender.ID.OpenID = "ou_dedup"
		ev.Event.Message.ID = msgID
		ev.Event.Message.CreateTime = strconv.FormatInt(createdAt.UnixMilli(), 10)
		ev.Event.Message.ChatID = "oc_dedup"
		ev.Event.Message.ChatType = "group"
		ev.Event.Message.Type = "text"
		ev.Event.Message.Content = `{"text":"@_user_1 查询所有任务"}`
		ev.Event.Message.Mentions = []struct {
			Key string `json:"key"`
			ID  struct {
				OpenID string `json:"open_id"`
			} `json:"id"`
		}{{Key: "@_user_1", ID: struct {
			OpenID string `json:"open_id"`
		}{OpenID: "ou_bot"}}}
		return &ev
	}

	// 1. Stale retry from 10 minutes ago is silently dropped
	if err := app.handleFeishuSocketEvent(t.Context(), 1, "cli_dedup", makeQuery("om_old_query", time.Now().Add(-10*time.Minute))); err != nil {
		t.Fatal(err)
	}
	if replyCount != 0 {
		t.Fatalf("stale query should not reply, got %d replies", replyCount)
	}

	// 2. Fresh query replies once; repeated redelivery of the exact same message_id is suppressed
	fresh := makeQuery("om_fresh_query", time.Now().Add(-5*time.Second))
	if err := app.handleFeishuSocketEvent(t.Context(), 1, "cli_dedup", fresh); err != nil {
		t.Fatal(err)
	}
	if err := app.handleFeishuSocketEvent(t.Context(), 1, "cli_dedup", fresh); err != nil {
		t.Fatal(err)
	}
	if replyCount != 1 {
		t.Fatalf("duplicate query redelivery should send 1 reply total, got %d", replyCount)
	}
}
