package app

import "testing"

func TestCompactGroupStatusSyntax(t *testing.T) {
	for input, kind := range map[string]string{
		"更改：100000状态为：已解决":        "both",
		"更改: 任务 #100000 状态为: 已解决": "task",
		"更改：缺陷 #100000 状态为：已解决":   "bug",
	} {
		got, err := parseGroupCommand(input)
		want := groupWorkCommand{Action: "status", Kind: kind, Number: 100000, Text: "已解决"}
		if err != nil || got != want {
			t.Errorf("%q: got %+v, %v; want %+v", input, got, err, want)
		}
	}
	for _, text := range []string{"更改：100000状态为：", "更改：0状态为：已解决", "更改：编号待定状态为：已解决"} {
		if _, err := parseGroupCommand(text); err == nil {
			t.Errorf("accepted invalid update %q", text)
		}
	}
}

func TestGroupQuerySyntax(t *testing.T) {
	for text, want := range map[string]groupWorkCommand{
		"查询所有任务":        {Kind: "task"},
		"查询所有缺陷":        {Kind: "bug"},
		"查询创建者为【王小明】":   {Kind: "both", Creator: "王小明"},
		"查询负责人为【李四】的缺陷": {Kind: "bug", Assignee: "李四"},
		"查询任务 状态为：已解决":  {Kind: "task", Status: "已解决"},
		"查询创建人为王小明的任务":  {Kind: "task", Creator: "王小明"},
		"查询进行中的任务和缺陷":   {Kind: "both", Status: "进行中"},
		"查询所有待开始、进行中、已解决、延期中、已关闭的任务以及缺陷":      {Kind: "both", Status: "待开始、进行中、已解决、延期中、已关闭"},
		"查询任务 创建者为【张三】 负责人为【李四】 状态为【进行中】 第2页": {Kind: "task", Creator: "张三", Assignee: "李四", Status: "进行中", Page: 2},
		"查询负责人为【李四】的进行中的任务":                   {Kind: "task", Assignee: "李四", Status: "进行中"},
		"查询进行中的任务 负责人为【李四】":                   {Kind: "task", Assignee: "李四", Status: "进行中"},
		"查询缺陷 状态为【待复测】":                       {Kind: "bug", Status: "待复测"},
		"查询任务 状态为【待开始或已解决】":                   {Kind: "task", Status: "待开始、已解决"},
		"查询任务 负责人：[Alice Wu]":                 {Kind: "task", Assignee: "Alice Wu"},
		"查询缺陷 ＃100012":                        {Kind: "bug", Number: 100012},
		"查询缺陷 100012":                         {Kind: "bug", Number: 100012},
		"查询任务 登录任务":                           {Kind: "task", Text: "登录任务"},
		"查询任务 负责人按钮":                          {Kind: "task", Text: "负责人按钮"},
		"查询任务 修复状态为红色":                        {Kind: "task", Text: "修复状态为红色"},
		"查询全部任务第3页":                           {Kind: "task", Page: 3},
	} {
		want.Action = "query"
		got, err := parseGroupCommand(text)
		if err != nil || got != want {
			t.Errorf("%q: got %+v, %v; want %+v", text, got, err, want)
		}
	}
}

func TestGroupQueryRejectsIncompleteConditions(t *testing.T) {
	for _, text := range []string{"查询", "查询任务 #abc", "查询任务 第0页", "查询任务 第99999999999999999999999页", "查询缺陷 创建者为", "查询缺陷 创建者为【】", "查询创建者为【张三的任务", "查询任务 负责人为 负责人为【李四】", "查询任务 负责人为【张三】 负责人为【李四】"} {
		if got, err := parseGroupCommand(text); err == nil {
			t.Errorf("%q was interpreted as %+v", text, got)
		}
	}
}
