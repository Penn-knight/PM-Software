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
		"查询任务 优先级按钮":                          {Kind: "task", Text: "优先级按钮"},
		"查询缺陷 严重程度下拉框":                        {Kind: "bug", Text: "严重程度下拉框"},
		"查询严重程度为【一般】":                         {Kind: "bug", Severity: "一般"},
		"查询严重级别为【轻微】的缺陷":                      {Kind: "bug", Severity: "轻微"},
		"查询任务和缺陷 严重性=建议":                      {Kind: "bug", Severity: "建议"},
		"查询任务或者缺陷 负责人=李四、状态=待开始、进行中　优先级=高，第2页": {
			Kind: "both", Assignee: "李四", Status: "待开始、进行中", Priority: "高", Page: 2,
		},
		"查询缺陷 负责人=张三、李四、优先级=紧急、高，严重程度=致命、严重 第2页": {
			Kind: "bug", Assignee: "张三、李四", Priority: "紧急、高", Severity: "致命、严重", Page: 2,
		},
		"查询任务 负责人为【张三】、 [Alice Wu] 创建人=【李四、王五】 优先级=紧急, 高 状态=待开始，进行中": {
			Kind: "task", Assignee: "张三、Alice Wu", Creator: "李四、王五", Priority: "紧急、高", Status: "待开始、进行中",
		},
		"查询任务 编号=＃100012、#100018 标题=登录、注册": {Kind: "task", Numbers: "100012、100018", Title: "登录、注册"},
		"查询任务 标题=【修复 状态=已关闭】 负责人=李四":       {Kind: "task", Title: "修复 状态=已关闭", Assignee: "李四"},
		"查询任务\n所属清单=1.8.0.1\n标题=【登录 页面】\n类型=测试\n开始日期=2026-12-17 截止时间=2026-12-24": {
			Kind: "task", ListQuery: "1.8.0.1", Title: "登录 页面", WorkType: "测试", StartDate: "2026-12-17", DueDate: "2026-12-24",
		},
		"查询标题=登录任务":              {Kind: "both", Title: "登录任务"},
		"查询任务 标题=进行中 ID=100012":  {Kind: "task", Title: "进行中", Number: 100012},
		"查询缺陷 编号=＃100012 标题=123": {Kind: "bug", Title: "123", Number: 100012},
		"查询发现版本=1.8.0.1 是否必现=否":  {Kind: "bug", FoundVersion: "1.8.0.1", Reproducible: "否"},
		"查询缺陷 严重程度＝致命，优先级：紧急 负责人=李四 状态=进行中 登录 第2页": {
			Kind: "bug", Severity: "致命", Priority: "紧急", Assignee: "李四", Status: "进行中", Text: "登录", Page: 2,
		},
		"查询任务 负责人=李四 优先级=紧急":               {Kind: "task", Assignee: "李四", Priority: "紧急"},
		"查询优先级为【紧急】":                       {Kind: "both", Priority: "紧急"},
		"查询缺陷 优先级别=低 严重级别=致命":              {Kind: "bug", Priority: "低", Severity: "致命"},
		"查询缺陷 优先级＝P0，负责人：李四 状态=待开始 登录 第2页": {Kind: "bug", Priority: "P0", Assignee: "李四", Status: "待开始", Text: "登录", Page: 2},
		"查询任务 修复状态为红色":                     {Kind: "task", Text: "修复状态为红色"},
		"查询全部任务第3页":                        {Kind: "task", Page: 3},
	} {
		want.Action = "query"
		got, err := parseGroupCommand(text)
		if err != nil || got != want {
			t.Errorf("%q: got %+v, %v; want %+v", text, got, err, want)
		}
	}
}

func TestGroupQueryParseCustomStatuses(t *testing.T) {
	for text, want := range map[string]groupWorkCommand{
		"查询缺陷 状态=【产品 / QA 复核】": {Kind: "bug", Status: "产品 / QA 复核"},
		"查询任务 状态=产品或运营复核":      {Kind: "task", Status: "产品或运营复核"},
		"查询任务 当前状态=UI/UE联调":    {Kind: "task", Status: "UI/UE联调"},
		"查询任务 清单=1.8.0.1 状态=【联调中】、【等待 QA】 优先级=高": {
			Kind: "task", ListQuery: "1.8.0.1", Status: "联调中、等待 QA", Priority: "高",
		},
		"查询任务和缺陷 状态=【产品或者 QA 复核】、[UI / UE]、待开始或进行中 负责人=张三 第2页": {
			Kind: "both", Status: "产品或者 QA 复核、UI / UE、待开始、进行中", Assignee: "张三", Page: 2,
		},
		"查询任务 状态=【待开始 / 进行中】": {Kind: "task", Status: "待开始、进行中"},
		"查询待开始或者已解决的缺陷":       {Kind: "bug", Status: "待开始、已解决"},
	} {
		want.Action = "query"
		if got, err := parseGroupCommand(text); err != nil || got != want {
			t.Errorf("%q: got %+v, %v; want %+v", text, got, err, want)
		}
	}
}

func TestGroupQueryRejectsIncompleteConditions(t *testing.T) {
	for _, text := range []string{
		"查询", "查询任务 #abc", "查询任务 第0页", "查询任务 第99999999999999999999999页",
		"查询缺陷 创建者为", "查询缺陷 创建者为【】", "查询创建者为【张三的任务",
		"查询任务 负责人为 负责人为【李四】", "查询任务 负责人为【张三】 负责人为【李四】",
		"查询任务 优先级=", "查询缺陷 优先级为【】", "查询任务 优先级=高 优先级=紧急",
		"查询缺陷 严重程度=", "查询缺陷 严重程度=严重 严重级别=一般", "查询任务 严重程度=致命",
		"查询任务 清单=一 所属清单=二", "查询任务 标题= 负责人=李四", "查询任务 id=0", "查询任务 #123 编号=456",
		"查询任务 开始日期=2026-02-30", "查询任务 截止日期=下周", "查询任务 是否必现=是",
		"查询任务 开始时间=2026-12-17、无效", "查询缺陷 编号=100018、abc", "查询任务 负责人=张三、、李四",
		"查询任务 优先级=高、", "查询缺陷 严重程度=【致命】、【】",
	} {
		if got, err := parseGroupCommand(text); err == nil {
			t.Errorf("%q was interpreted as %+v", text, got)
		}
	}
}
