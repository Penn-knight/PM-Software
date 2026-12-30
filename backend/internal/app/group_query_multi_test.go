package app

import (
	"fmt"
	"slices"
	"strings"
	"testing"

	"project-management-system/backend/internal/store"
)

func TestGroupQueryMultipleValuesPerField(t *testing.T) {
	app, data, _ := groupFlowFixture(t)
	zhang, err := data.UpdateUserDisplayName(2, "张三")
	if err != nil {
		t.Fatal(err)
	}
	li, err := data.UpdateUserDisplayName(3, "李四")
	if err != nil {
		t.Fatal(err)
	}
	listID := boundFeishuTaskList(t, data)
	// Cross the choices so matching by position instead of by field cannot pass.
	items := []struct {
		title, priority, severity string
		assignee                  int64
	}{
		{"检查登录", "P1", "", zhang.ID},
		{"验证充值", "P0", "", li.ID},
		{"校验存档", "P0", "", zhang.ID},
		{"评审副本", "P0", "", 0},
		{"测试背包", "P2", "", li.ID},
		{"登录闪退", "P1", "blocker", zhang.ID},
		{"充值超时", "P0", "critical", li.ID},
		{"存档错位", "P0", "major", zhang.ID},
		{"副本卡死", "P1", "critical", 0},
		{"背包丢失", "P2", "blocker", li.ID},
	}
	for _, item := range items {
		if item.severity == "" {
			_, err = data.CreateTask(store.CreateTaskInput{
				ProjectID: 1, TaskListID: listID, Title: item.title, Priority: item.priority, AssigneeID: item.assignee,
			}, zhang)
		} else {
			_, err = data.CreateBug(store.CreateBugInput{
				ProjectID: 1, Title: item.title, Priority: item.priority, Severity: item.severity, AssigneeID: item.assignee,
			}, zhang)
		}
		if err != nil {
			t.Fatalf("create %s: %v", item.title, err)
		}
	}
	check := func(command string, want ...string) {
		t.Helper()
		reply := sendBoundFeishuCommand(t, app, command, command)
		for _, item := range items {
			expected := 0
			if slices.Contains(want, item.title) {
				expected = 1
			}
			if got := strings.Count(reply, item.title); got != expected {
				t.Fatalf("%q: %q appeared %d times, want %d in %q", command, item.title, got, expected, reply)
			}
		}
	}
	const common = " 负责人=张三、李四 优先级=紧急、高"
	check("查询任务"+common, "检查登录", "验证充值", "校验存档")
	check("查询缺陷"+common+" 严重程度=致命、严重", "登录闪退", "充值超时")
	check("查询任务或者缺陷"+common, "检查登录", "验证充值", "校验存档", "登录闪退", "充值超时", "存档错位")
	legacy := sendBoundFeishuCommand(t, app, "legacy-severity", "查询缺陷"+common+" 严重程度=阻塞")
	if !strings.Contains(legacy, "登录闪退") || !strings.Contains(legacy, "严重程度：致命") || strings.Contains(legacy, "严重程度：阻塞") {
		t.Fatalf("legacy query should return the current severity label: %q", legacy)
	}

	renameGroupQueryOption(t, data, "task", "priority", "P1", "优先排期")
	renameGroupQueryOption(t, data, "bug", "priority", "P0", "立即处理")
	renameGroupQueryOption(t, data, "bug", "severity", "blocker", "无法使用")
	check("查询任务和缺陷 优先级=优先排期、立即处理 负责人=张三、李四", "检查登录", "充值超时", "存档错位")
	check("查询缺陷 严重程度=无法使用、严重 负责人=张三、李四 优先级=高、立即处理", "登录闪退", "充值超时")
	if overview := sendBoundFeishuCommand(t, app, "custom-overview", "概览"); !strings.Contains(overview, "无法使用 2") {
		t.Fatalf("overview should use the project's severity label: %q", overview)
	}
	renameGroupQueryOption(t, data, "bug", "severity", "critical", "阻塞")
	check("查询缺陷 严重程度=阻塞", "充值超时", "副本卡死")
}

func TestGroupQueryMultipleValuesCountOnceAcrossPages(t *testing.T) {
	app, data, _ := groupFlowFixture(t)
	owner, _ := data.UserByID(2)
	titles := make([]string, groupQueryPageSize+1)
	for i := range titles {
		titles[i] = fmt.Sprintf("跨页测试%02d", i)
		if _, err := data.CreateTask(store.CreateTaskInput{
			ProjectID: 1, Title: titles[i], Priority: fmt.Sprintf("P%d", i%2),
		}, owner); err != nil {
			t.Fatal(err)
		}
	}
	// Each stored ID also matches its display label.
	const query = "查询任务 优先级=紧急、高、P0、P1"
	first := sendBoundFeishuCommand(t, app, "multi-first", query)
	second := sendBoundFeishuCommand(t, app, "multi-second", query+" 第2页")
	for i, reply := range []string{first, second} {
		if !strings.Contains(reply, fmt.Sprintf("共 %d 条 · 第%d页 / 共2页", len(titles), i+1)) {
			t.Fatalf("unexpected page summary: %q", reply)
		}
	}
	for _, title := range titles {
		if strings.Count(first+second, title) != 1 {
			t.Errorf("expected %q exactly once across pages: %q / %q", title, first, second)
		}
	}
}
