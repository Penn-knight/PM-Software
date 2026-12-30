package app

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"

	"project-management-system/backend/internal/store"
)

func TestGroupDeadlineCardAndText(t *testing.T) {
	app, data, _ := groupFlowFixture(t)
	owner, _ := data.UserByID(2)
	task, err := data.CreateTask(store.CreateTaskInput{
		ProjectID: 1, TaskListID: boundFeishuTaskList(t, data), Title: "发版核对", AssigneeID: 3,
		StartDate: "2000-01-01", DueDate: "2000-01-02",
	}, owner)
	if err != nil {
		t.Fatal(err)
	}
	bug, err := data.CreateBug(store.CreateBugInput{
		ProjectID: 1, Title: "登录回归", AssigneeID: 3, StartDate: "2000-01-01", DueDate: "2000-01-02",
	}, owner)
	if err != nil {
		t.Fatal(err)
	}
	settings, err := data.ProjectAPISettings(1)
	if err != nil {
		t.Fatal(err)
	}
	for command, count := range map[string]int{
		"我的待办": 2, "查询所有任务和缺陷": 2,
		fmt.Sprintf("查询任务 #%d", task.ID): 1, "查询缺陷 #" + bug.BugCode: 1,
	} {
		t.Run(command, func(t *testing.T) {
			msg := groupMessage{Channel: "feishu", BotID: "bot", RoomID: "room", SenderID: "sender", Mentioned: true, MessageID: command, Text: command}
			reply, err := app.processStyledGroupMessage(1, settings, msg)
			if err != nil {
				t.Fatal(err)
			}
			cardJSON, err := buildFeishuReplyCard(reply, nil)
			if err != nil {
				t.Fatal(err)
			}
			var card feishuCard
			if err := json.Unmarshal([]byte(cardJSON), &card); err != nil {
				t.Fatal(err)
			}
			var content string
			for _, element := range card.Elements {
				content += element.Content
			}
			if strings.Count(content, "<font color='red'>2000-01-02</font>") != count ||
				strings.Contains(content, "已逾期") || strings.Contains(content, groupOverdueMark) {
				t.Fatalf("unexpected date in card: %s", content)
			}
			msg.Channel = "dingtalk"
			plain, err := app.handleGroupMessage(1, msg)
			if err != nil || plain != groupPlainReply(reply) || strings.Contains(plain, "已逾期") ||
				strings.Contains(plain, groupOverdueMark) || strings.Contains(plain, "<font") {
				t.Fatalf("plain deadline: %q, %v", plain, err)
			}
		})
	}
}

func TestGroupDeadlineIgnoresFinishedAndCurrent(t *testing.T) {
	const today = "2026-11-30"
	for _, test := range []struct {
		date string
		done bool
	}{
		{"", false}, {"2026-11-29", true}, {today, false}, {"2026-12-01", false},
	} {
		if got := groupDeadline(test.date, test.done, today); got != test.date {
			t.Fatalf("unexpected overdue styling for %+v: %q", test, got)
		}
	}
	if got := formatFeishuMarkdownLines([]string{"标题：<font color='red'>2020-01-01</font>"}); strings.Contains(got, "<font") {
		t.Fatalf("did not escape user markup: %s", got)
	}
}
