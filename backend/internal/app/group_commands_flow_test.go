package app

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync"
	"testing"

	"project-management-system/backend/internal/auth"
	"project-management-system/backend/internal/domain"
	"project-management-system/backend/internal/store"
)

func TestGroupStatusCommandSyntax(t *testing.T) {
	for text, want := range map[string]groupWorkCommand{
		"更改任务状态 100000 进行中":  {Action: "status", Kind: "task", Number: 100000, Text: "进行中"},
		"任务 #100001 状态 已关闭":  {Action: "status", Kind: "task", Number: 100001, Text: "已关闭"},
		"更改缺陷状态 100002 联调阶段": {Action: "status", Kind: "bug", Number: 100002, Text: "联调阶段"},
		"缺陷 ＃100003 状态 等待复测": {Action: "status", Kind: "bug", Number: 100003, Text: "等待复测"},
	} {
		got, err := parseGroupCommand(text)
		if err != nil || got != want {
			t.Errorf("%q: got %+v, err=%v", text, got, err)
		}
	}
}

func groupFlowFixture(t *testing.T) (*App, *store.MemoryStore, int64) {
	t.Helper()
	data := store.NewMemoryStore()
	tokens := auth.NewTokenService("group-bot-fixture")
	app := New(data, tokens, "", nil, nil)
	owner, _ := data.UserByID(2)
	folder, err := data.CreateTaskList(store.CreateTaskListInput{ProjectID: 1, Name: "版本"}, owner)
	if err != nil {
		t.Fatal(err)
	}
	leaf, err := data.CreateTaskList(store.CreateTaskListInput{ProjectID: 1, ParentID: folder.ID, Name: "迭代一"}, owner)
	if err != nil {
		t.Fatal(err)
	}
	member, err := data.AddProjectMember(store.AddProjectMemberInput{ProjectID: 1, UserID: 3, Role: domain.ProjectRoleDeveloper})
	if err != nil {
		t.Fatal(err)
	}
	token, err := tokens.SealIntegrationSecret("1/gateway_callback_token", "test-callback-token")
	if err != nil {
		t.Fatal(err)
	}
	settings := map[string]string{
		"intake_channel": "wechat_gateway", "gateway_callback_token": token, "gateway_bot_id": "bot",
		"room_id": "room", "sender_id": "sender", "submitter_id": "3", "task_list_id": strconv.FormatInt(leaf.ID, 10),
	}
	for _, prefix := range []string{"dt_", "fs_"} {
		settings[prefix+"enabled"] = "1"
		settings[prefix+"app_id"] = "bot"
		for _, key := range []string{"room_id", "sender_id", "submitter_id", "task_list_id"} {
			settings[prefix+key] = settings[key]
		}
	}
	if err := data.PatchProjectAPISettings(1, settings); err != nil {
		t.Fatal(err)
	}
	return app, data, member.ID
}

func TestGatewayGroupCommandsBindConfirmCancelAndRetry(t *testing.T) {
	app, data, memberID := groupFlowFixture(t)
	base := groupMessage{BotID: "bot", SenderID: "sender", RoomID: "room", Mentioned: true}
	send := func(msg groupMessage, authHeader string, wantStatus int) string {
		t.Helper()
		body, err := json.Marshal(msg)
		if err != nil {
			t.Fatal(err)
		}
		req := httptest.NewRequest(http.MethodPost, "/api/v1/group-bot/1/messages", strings.NewReader(string(body)))
		req.Header.Set("Authorization", authHeader)
		w := httptest.NewRecorder()
		app.Routes().ServeHTTP(w, req)
		if w.Code != wantStatus {
			t.Fatalf("got HTTP %d; expected %d", w.Code, wantStatus)
		}
		var response struct{ Reply string }
		if err := json.Unmarshal(w.Body.Bytes(), &response); err != nil {
			t.Fatal(err)
		}
		return response.Reply
	}
	command := func(id, text string) string {
		t.Helper()
		msg := base
		msg.MessageID, msg.Text = id, text
		return send(msg, "Bearer test-callback-token", 200)
	}
	valid := base
	valid.Text, valid.MessageID = "新建任务 测试登录", "first"
	send(valid, "Bearer incorrect", 401)
	for _, alter := range []func(*groupMessage){
		func(m *groupMessage) { m.SenderID = "another" },
		func(m *groupMessage) { m.RoomID = "another" },
		func(m *groupMessage) { m.BotID = "another" },
		func(m *groupMessage) { m.Mentioned = false },
	} {
		msg := valid
		alter(&msg)
		if got := send(msg, "Bearer test-callback-token", 200); got != "" {
			t.Fatalf("invalid binding accepted: %s", got)
		}
	}
	prompt := command("first", "新建任务 测试登录")
	if !strings.Contains(prompt, "迭代一") || len(data.ListTasks(1)) != 0 {
		t.Fatalf("expected confirmation before writes: %s", prompt)
	}
	if got := command("first", "新建任务 测试登录"); got != prompt {
		t.Fatalf("redelivery changed response: %s", got)
	}
	if got := command("cancel", "取消"); !strings.Contains(got, "已取消") {
		t.Fatal(got)
	}
	command("cancelled-confirm", "确认")
	if len(data.ListTasks(1)) != 0 {
		t.Fatal("cancelled operation was executed")
	}
	command("new", "新建任务 测试登录")
	reply := command("confirm", "确认")
	if !strings.Contains(reply, "已创建任务") || command("confirm", "确认") != reply {
		t.Fatal(reply)
	}
	items := data.ListTasks(1)
	if len(items) != 1 || items[0].CreatedBy != 3 {
		t.Fatal("confirmation did not execute once as the bound user")
	}

	command("permission", "新建任务 检查权限")
	if _, err := data.UpdateProjectMemberRole(1, memberID, domain.ProjectRoleObserver); err != nil {
		t.Fatal(err)
	}
	if got := command("permission-confirm", "确认"); !strings.Contains(got, "权限") {
		t.Fatalf("confirmed operation ignored current permission: %s", got)
	}
	if _, err := data.RemoveProjectMember(1, memberID); err != nil {
		t.Fatal(err)
	}
	if got := command("removed", "查询任务"); got != "" {
		t.Fatalf("removed member got reply: %s", got)
	}
	if len(data.ListTasks(1)) != 1 {
		t.Fatal("permission change was ignored")
	}
}

func TestGroupChannelConfirmationAndDeliveryIsolation(t *testing.T) {
	app, data, _ := groupFlowFixture(t)
	deliver := func(channel, id, text string) string {
		t.Helper()
		reply, err := app.handleGroupMessage(1, groupMessage{Channel: channel, BotID: "bot", RoomID: "room", SenderID: "sender", Mentioned: true, MessageID: id, Text: text})
		if err != nil {
			t.Errorf("%s: %v", channel, err)
		}
		return reply
	}
	for _, channel := range []string{"wechat_gateway", "dingtalk", "feishu"} {
		if reply := deliver(channel, "identical-1", "新建任务 来自"+channel); !strings.Contains(reply, "迭代一") {
			t.Fatal(reply)
		}
	}
	if reply := deliver("dingtalk", "identical-2", "取消"); !strings.Contains(reply, "已取消") {
		t.Fatal(reply)
	}
	for _, channel := range []string{"wechat_gateway", "feishu"} {
		if reply := deliver(channel, "identical-2", "确认"); !strings.Contains(reply, "来自"+channel) {
			t.Fatal(reply)
		}
	}
	if items := data.ListTasks(1); len(items) != 2 {
		t.Fatalf("cross-channel operation count: %d", len(items))
	}
	if err := data.PatchProjectAPISettings(1, map[string]string{"dt_submit_mode": "auto"}); err != nil {
		t.Fatal(err)
	}
	var wg sync.WaitGroup
	for range 8 {
		wg.Add(1)
		go func() { defer wg.Done(); deliver("dingtalk", "concurrent", "新建任务 并发重试") }()
	}
	wg.Wait()
	if items := data.ListTasks(1); len(items) != 2 {
		t.Fatal("auto mode created a task before its list was confirmed")
	}
	for i := range 8 {
		wg.Add(1)
		go func() { defer wg.Done(); deliver("dingtalk", "confirm-"+strconv.Itoa(i), "确认") }()
	}
	wg.Wait()
	if items := data.ListTasks(1); len(items) != 3 {
		t.Fatalf("duplicates created under retry: %d", len(items))
	}
	if err := data.PatchProjectAPISettings(1, map[string]string{"fs_enabled": ""}); err != nil {
		t.Fatal(err)
	}
	if reply := deliver("feishu", "disabled", "查询任务"); reply != "" {
		t.Fatal("disabled binding replied", reply)
	}
}
