package app

import (
	"encoding/json"
	"slices"
	"strings"
	"testing"
)

func TestGroupHelpExamplesAreCommands(t *testing.T) {
	// Pin the intended operation too: a valid but misclassified command
	// (especially "选择清单" vs "确认清单") could submit a draft unexpectedly.
	want := [][]string{
		{"my_work", "my_work", "my_work", "overview", "query"},
		append(slices.Repeat([]string{"query"}, 12), "my_work"),
		slices.Repeat([]string{"query"}, 5),
		{"create", "create", "create"},
		{"list_page", "list_page", "choose_list", "choose_list", "edit_fields", "edit_field", "confirm", "cancel", "choose_list"},
		{"status", "status", "status", "status", "assign", "assign", "status", "comment"},
		{"update_fields", "update_fields", "choose_status", "choose_status", "update_fields", "update_fields"},
		slices.Repeat([]string{"update_fields"}, 9),
		{"attach", "attach", "finish_attach"},
	}
	if len(feishuHelpSections) != len(want) {
		t.Fatal("check the commands for each help section")
	}
	for i, section := range feishuHelpSections {
		if len(section.examples) != len(want[i]) {
			t.Fatalf("check the commands in %s", section.title)
		}
		for j, ex := range section.examples {
			cmd, err := parseGroupCommand(ex.command)
			if err != nil || cmd.Action != want[i][j] {
				t.Errorf("%q: got %+v, %v, want %s", ex.command, cmd, err, want[i][j])
			}
			if cmd.Action == "choose_list" && (cmd.Text == "confirm") != strings.HasPrefix(ex.command, "确认清单") {
				t.Errorf("unexpected submission mode for %q: %s", ex.command, cmd.Text)
			}
			line := ex.label + "　" + ex.command
			if strings.Contains(ex.command, "\n") {
				line = ex.label + "\n" + ex.command
			}
			if !strings.Contains(feishuGroupHelp, "\n"+line+"\n") || strings.Contains(groupHelp, "\n"+line+"\n") != (i < len(groupHelpSections)) {
				t.Errorf("incorrect plain-text help for %q", ex.command)
			}
			if ex.label == "任务筛选" && (cmd.Kind != "task" || cmd.ListQuery != "1.8.0.1" || cmd.Assignee != "张三、李四" || cmd.Priority != "紧急、高" || cmd.Text != "") {
				t.Errorf("combined filter is not applied: %+v", cmd)
			}
			if ex.label == "按优先级" && (cmd.Kind != "task" || cmd.Assignee != "李四" || cmd.Priority != "紧急" || cmd.Text != "") {
				t.Errorf("priority filter is not applied: %+v", cmd)
			}
			if ex.label == "缺陷筛选" && (cmd.Kind != "bug" || cmd.Assignee != "张三、李四" || cmd.Priority != "紧急、高" || cmd.Severity != "致命、严重" || cmd.Text != "") {
				t.Errorf("bug filters are not applied: %+v", cmd)
			}
			if ex.label == "新建任务" && (cmd.Text != "验证登录流程" || cmd.InlineEdits != "优先级=高") {
				t.Errorf("task priority was not parsed separately: %+v", cmd)
			}
			if ex.label == "新建缺陷" && (cmd.Text != "登录后白屏" || cmd.InlineEdits != "优先级=紧急\n严重程度=致命") {
				t.Errorf("bug fields were not parsed separately: %+v", cmd)
			}
			if ex.label == "移动任务" && (cmd.Kind != "task" || cmd.InlineEdits != "所属清单=1.8.0.1") {
				t.Errorf("task list-only move parsed incorrectly: %+v", cmd)
			}
			if ex.label == "移动缺陷" && (cmd.Kind != "bug" || cmd.InlineEdits != "所属清单=1.8.0.1") {
				t.Errorf("bug list-only move parsed incorrectly: %+v", cmd)
			}
			if ex.label == "移动任务并改状态" && (cmd.Kind != "task" || cmd.InlineEdits != "所属清单=1.8.0.1\n状态=联调中") {
				t.Errorf("task list and status were not parsed together: %+v", cmd)
			}
			if ex.label == "移动缺陷并改状态" && (cmd.Kind != "bug" || cmd.InlineEdits != "所属清单=1.8.0.1\n状态=待复测") {
				t.Errorf("bug list and status were not parsed together: %+v", cmd)
			}
		}
	}
}

func TestFeishuHelpPanels(t *testing.T) {
	for _, tc := range []struct {
		wake, submit, example, policy string
	}{
		{"mention", "confirm", "@机器人 我的待办", "10 分钟内"},
		{"keyword", "auto", "唤醒词 我的待办", "新建仍需确认"},
	} {
		body, err := buildFeishuReplyCard(feishuGroupHelp, map[string]string{
			"wake_mode": tc.wake, "submit_mode": tc.submit, "wake_word": "private-word",
		})
		if err != nil {
			t.Fatal(err)
		}
		var card feishuCard
		if err := json.Unmarshal([]byte(body), &card); err != nil {
			t.Fatal(err)
		}
		if len(card.Elements) != len(feishuHelpSections)+2 || strings.Contains(body, "private-word") {
			t.Fatal("expected intro, help panels and footer without private settings")
		}
		intro := card.Elements[0].Content
		if !strings.Contains(intro, tc.example) || !strings.Contains(intro, tc.policy) {
			t.Fatalf("wrong group instructions: %q", intro)
		}
		for _, labels := range []string{"紧急、高、中、低、最低", "缺陷优先级默认为紧急、高、中、低。", "致命、严重、一般、轻微、建议", "同名状态", "列出目标清单的最新状态"} {
			if !strings.Contains(body, labels) || !strings.Contains(groupHelp, labels) {
				t.Errorf("missing labels %q in help", labels)
			}
		}
		for i, section := range feishuHelpSections {
			panel := card.Elements[i+1]
			if panel.Tag != "collapsible_panel" || panel.Expanded != (i == 0) ||
				panel.Header == nil || !strings.Contains(panel.Header.Title.Content, section.title) ||
				len(panel.Elements) != len(section.examples)+1 {
				t.Fatalf("invalid panel for %s", section.title)
			}
			for j, ex := range section.examples {
				row := panel.Elements[j]
				if row.Tag != "markdown" || !strings.Contains(row.Content, ex.command) || !strings.Contains(row.Content, ex.label) {
					t.Errorf("missing command or label in %q", row.Content)
				}
				if strings.Contains(ex.command, "\n") && !strings.Contains(row.Content, "```\n"+ex.command+"\n```") {
					t.Errorf("multiline command split: %q", row.Content)
				}
			}
		}
	}
}
