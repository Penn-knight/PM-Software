package app

import (
	"strings"
	"testing"

	"project-management-system/backend/internal/domain"
)

func TestGroupCreateListPathRequiresVisibleAncestors(t *testing.T) {
	visible := map[int64]domain.TaskList{
		1: {ID: 1, Name: "版本"},
		2: {ID: 2, ParentID: 1, Name: "迭代"},
		3: {ID: 3, ParentID: 2, Name: "联调"},
	}
	if path := groupCreateListPath(visible[3], visible); path != "版本 / 迭代 / 联调" {
		t.Fatalf("unexpected full path %q", path)
	}
	delete(visible, 1)
	if path := groupCreateListPath(visible[3], visible); path != "" {
		t.Errorf("exposed a partially visible path %q", path)
	}
	visible[2] = domain.TaskList{ID: 2, ParentID: 3, Name: "迭代"}
	if path := groupCreateListPath(visible[3], visible); path != "" {
		t.Errorf("offered a cyclic path %q", path)
	}
}

func TestGroupCreatePromptRecommendsOnlyVisibleChoices(t *testing.T) {
	lists := []groupCreateList{{ID: 12, Path: "版本 / 测试"}, {ID: 23, Path: "版本 / 开发"}}
	cmd := groupWorkCommand{Action: "create", Kind: "task", Text: "核查安装流程"}
	got := groupCreatePrompt(cmd, lists, 1, 23)
	if !strings.Contains(got, "#23 版本 / 开发（推荐）") || strings.Contains(got, "#12 版本 / 测试（推荐）") {
		t.Fatalf("wrong candidate marked as preferred: %s", got)
	}
	got = groupCreatePrompt(cmd, lists, 1, 42)
	if strings.Contains(got, "#42") || strings.Contains(got, "推荐") {
		t.Fatalf("exposed unavailable recommendation: %s", got)
	}
}
