package app

import (
	"fmt"
	"sort"
	"strconv"
	"strings"

	"project-management-system/backend/internal/domain"
	"project-management-system/backend/internal/store"
)

type groupEditChoice struct {
	id    string
	label string
}

type groupEditableField struct {
	key, label, hint string
	options          []groupEditChoice
	custom           *domain.TaskCustomFieldDefinition
	statuses         *groupWorkStatuses
}

var groupTaskTypes = []groupEditChoice{
	{domain.TaskTypeRequirement, "需求"}, {domain.TaskTypeDevelopment, "开发"},
	{domain.TaskTypeTesting, "测试"}, {domain.TaskTypeDocumentation, "文档"},
	{domain.TaskTypeDeployment, "部署"}, {domain.TaskTypeOther, "其他"},
}

func (app *App) groupEditableFields(projectID int64, actor domain.User, kind string, listID int64) ([]groupEditableField, error) {
	grants, err := app.store.ProjectPermissions(actor, projectID)
	if err != nil {
		return nil, err
	}
	configs, err := app.store.ListProjectFieldConfigurations(projectID, actor)
	if err != nil {
		return nil, err
	}
	options := map[string][]groupEditChoice{}
	for _, config := range configs {
		if config.Target != kind {
			continue
		}
		for _, option := range config.Options {
			if option.Active {
				options[config.FieldKey] = append(options[config.FieldKey], groupEditChoice{option.ID, option.Label})
			}
		}
	}
	statuses, err := app.groupWorkStatusesFromConfigs(projectID, actor, kind, configs)
	if err != nil {
		return nil, err
	}
	options["status"] = statuses.options[listID]
	if kind == "task" {
		options["type"] = groupTaskTypes
	}
	fields := []groupEditableField{
		{key: "title", label: "标题"}, {key: "description", label: "描述"},
		{key: "type", label: "类型", options: options["type"]},
		{key: "status", label: "状态", options: options["status"], statuses: &statuses},
		{key: "priority", label: "优先级", options: options["priority"]},
		{key: "start_date", label: "开始时间", hint: "YYYY-MM-DD"},
		{key: "due_date", label: "截止时间", hint: "YYYY-MM-DD"},
		{key: "module", label: "模块", hint: "项目模块名或 #编号"},
	}
	if grants[kind+":assign"] {
		fields = append(fields, groupEditableField{key: "assignee", label: "负责人", hint: "项目成员姓名、账号或 #成员编号"})
	}
	if kind == "bug" {
		return append(fields,
			groupEditableField{key: "severity", label: "严重程度", options: options["severity"]},
			groupEditableField{key: "platforms", label: "平台", options: options["platforms"]},
			groupEditableField{key: "reproducible", label: "是否必现", options: options["reproducible"]},
			groupEditableField{key: "found_version", label: "发现版本", hint: "版本名或 #编号"},
			groupEditableField{key: "fixed_version", label: "修复版本", hint: "版本名或 #编号"},
			groupEditableField{key: "related_task", label: "关联任务", hint: "#任务编号"},
			groupEditableField{key: "related_test_case", label: "关联用例", hint: "#用例编号"},
			groupEditableField{key: "reproduce_steps", label: "复现步骤"},
			groupEditableField{key: "expected_result", label: "预期结果"},
			groupEditableField{key: "actual_result", label: "实际结果"},
			groupEditableField{key: "environment", label: "测试环境"},
			groupEditableField{key: "followers", label: "关注人", hint: "多个成员用顿号分隔"},
		), nil
	}
	fields = append(fields,
		groupEditableField{key: "version", label: "版本", hint: "版本名或 #编号"},
		groupEditableField{key: "parent", label: "父任务", hint: "#任务编号"},
		groupEditableField{key: "estimate", label: "预估工时", hint: "小时"},
		groupEditableField{key: "followers", label: "关注人", hint: "多个成员用顿号分隔"},
	)
	if grants["field:update"] {
		defs, err := app.store.ListTaskCustomFieldDefinitions(projectID, actor)
		if err != nil {
			return nil, err
		}
		for i := range defs {
			d := &defs[i]
			f := groupEditableField{key: "custom." + d.FieldID, label: "自定义." + d.Title, custom: d}
			for _, option := range d.Options {
				f.options = append(f.options, groupEditChoice{option, option})
			}
			switch d.FieldType {
			case "person":
				f.hint = "成员姓名、账号或 #编号"
			case "number":
				f.hint = "数字"
			case "date":
				f.hint = "YYYY-MM-DD"
			}
			fields = append(fields, f)
		}
	}
	return fields, nil
}

func (app *App) groupDraftEditMenu(projectID int64, actor domain.User, kind string, listID int64, draft *groupCreateDraft) (string, error) {
	fields, err := app.groupEditableFields(projectID, actor, kind, listID)
	if err != nil {
		return "", err
	}
	if kind == "bug" {
		return app.groupBugDraftEditMenu(projectID, actor, listID, fields, draft)
	}
	return app.groupTaskDraftEditMenu(projectID, actor, listID, fields, draft)
}

func groupDraftStatusLabel(choices []groupEditChoice, groupID int64, key string) string {
	if groupID > 0 {
		key = fmt.Sprintf("group:%d", groupID)
	}
	for _, choice := range choices {
		if choice.id == key {
			return choice.label
		}
	}
	return "未分组"
}

func groupDraftStatusOptions(listID int64, choices []groupEditChoice) string {
	if listID == 0 {
		return "选择清单后可查看"
	}
	return groupEditOptionNames(choices)
}

func groupDraftFieldHint(priorities []groupEditChoice) string {
	example := "标题=验证登录流程"
	for i, option := range priorities {
		if i == 0 || option.id == "P1" {
			example = "优先级=" + option.label
		}
	}
	return "\n发送「字段名=新值」，例如「" + example + "」。多选值用顿号分隔，可选字段可填「清空」。"
}

func (app *App) groupTaskDraftEditMenu(projectID int64, actor domain.User, listID int64, fields []groupEditableField, draft *groupCreateDraft) (string, error) {
	byKey := make(map[string]groupEditableField, len(fields))
	for _, field := range fields {
		byKey[field.key] = field
	}
	var task *store.CreateTaskInput
	if draft != nil {
		task = draft.Task
	}
	title := ""
	statusLabel := "请先选择清单"
	parentLabel := "无"
	dueDate := ""
	if task != nil {
		title = task.Title
		dueDate = task.DueDate
		if task.ParentTaskID > 0 {
			parentLabel = groupRecordID(task.ParentTaskID)
		}
		if listID > 0 {
			statusLabel = groupDraftStatusLabel(byKey["status"].options, task.TaskGroupID, task.Status)
		}
	}
	creatorName := app.groupMemberDisplayName(projectID, actor.ID, actor.Username)
	lines := []string{
		"标题：" + title,
		"状态：" + statusLabel,
		"可选状态：" + groupDraftStatusOptions(listID, byKey["status"].options),
		"父任务：" + parentLabel + "（#任务编号，可填「清空」）",
		"优先级：（" + groupEditOptionNames(byKey["priority"].options) + "）",
	}
	if _, canAssign := byKey["assignee"]; canAssign {
		lines = append(lines, "负责人：（项目成员姓名、账号或 #成员编号）")
	}
	dueHint := "YYYY-MM-DD"
	if dueDate != "" {
		dueHint = dueDate + " / YYYY-MM-DD"
	}
	lines = append(lines,
		"截止时间：（"+dueHint+"）",
		"关注者：（多个成员用顿号分隔）",
		"创建人："+creatorName,
	)
	return "可更改的任务字段\n" + strings.Join(lines, "\n") +
		groupDraftFieldHint(byKey["priority"].options) + "\n更换清单请发送「选择清单 #编号」或「选择清单 清单名」。确认【0】 / 取消【1】 / 更改字段【2】。", nil
}

func (app *App) groupBugDraftEditMenu(projectID int64, actor domain.User, listID int64, fields []groupEditableField, draft *groupCreateDraft) (string, error) {
	byKey := make(map[string]groupEditableField, len(fields))
	for _, field := range fields {
		byKey[field.key] = field
	}
	optionNames := func(key string) string {
		return groupEditOptionNames(byKey[key].options)
	}
	var bug *store.CreateBugInput
	if draft != nil {
		bug = draft.Bug
	}
	title := ""
	statusLabel := "请先选择清单"
	versionLabel := "-空-"
	reproduceSteps, expectedResult, actualResult := "", "", ""
	if bug != nil {
		title = bug.Title
		reproduceSteps = bug.ReproduceSteps
		expectedResult = bug.ExpectedResult
		actualResult = bug.ActualResult
		if listID > 0 {
			statusLabel = groupDraftStatusLabel(byKey["status"].options, bug.BugGroupID, "")
		}
		if bug.FoundVersionID > 0 {
			for _, v := range app.store.ListVersions(projectID) {
				if v.ID == bug.FoundVersionID {
					versionLabel = v.Name
					if !draft.BugVersionEdited {
						versionLabel += "（根据清单自动读取）"
					}
					break
				}
			}
		}
	}
	users := make(map[int64]string)
	if directory, err := app.store.ProjectMemberDirectory([]int64{projectID}); err == nil {
		for _, user := range directory.Users {
			name := user.DisplayName
			if name == "" {
				name = user.Username
			}
			users[user.ID] = name
		}
	}
	creatorName := users[actor.ID]
	if creatorName == "" {
		creatorName = actor.DisplayName
	}
	if creatorName == "" {
		creatorName = actor.Username
	}
	followerNames := []string{}
	if draft != nil && len(draft.BugFollowers) > 0 {
		for _, uid := range draft.BugFollowers {
			if name := groupRecordName(users, uid); name != "" {
				followerNames = append(followerNames, name)
			}
		}
	}
	if len(followerNames) == 0 && creatorName != "" {
		followerNames = append(followerNames, creatorName)
	}
	lines := []string{
		"类型：（" + optionNames("type") + "）",
		"标题：" + title,
		"状态：" + statusLabel,
		"可选状态：" + groupDraftStatusOptions(listID, byKey["status"].options),
		"版本：" + versionLabel,
		"优先级：（" + optionNames("priority") + "）",
		"严重程度：（" + optionNames("severity") + "）",
		"平台：（" + optionNames("platforms") + "）",
		"是否必现：（" + optionNames("reproducible") + "）",
	}
	if _, canAssign := byKey["assignee"]; canAssign {
		lines = append(lines, "负责人：（项目成员姓名、账号或 #成员编号）")
	}
	lines = append(lines,
		"开始时间：（YYYY-MM-DD）",
		"截止时间：（YYYY-MM-DD）",
		"复现步骤："+reproduceSteps,
		"预期结果："+expectedResult,
		"实际结果："+actualResult,
		"创建人："+creatorName,
		"关注人："+strings.Join(followerNames, "、")+"（自动添加创建者人为关注人）",
	)
	return "可更改的缺陷字段\n" + strings.Join(lines, "\n") +
		groupDraftFieldHint(byKey["priority"].options) + "\n更换清单请发送「选择清单 #编号」。确认【0】 / 取消【1】 / 更改字段【2】。", nil
}

func splitGroupFieldEdit(text string) (string, string, bool) {
	text = strings.TrimSpace(text)
	index := strings.IndexAny(text, "=:：＝")
	if index < 0 {
		return "", "", false
	}
	delimiter := []rune(text[index:])[0]
	key := strings.TrimSpace(text[:index])
	key = strings.TrimSpace(strings.TrimPrefix(key, "更改字段"))
	value := strings.TrimSpace(text[index+len(string(delimiter)):])
	return key, value, key != ""
}

func findGroupDraftField(fields []groupEditableField, kind, key string) (groupEditableField, bool) {
	aliases := map[string]string{
		"缺陷名称": "标题", "任务名称": "标题", "名称": "标题", "开始日期": "开始时间", "截止日期": "截止时间",
		"当前状态": "状态", "任务类型": "类型", "缺陷类型": "类型", "出现平台": "平台",
		"严重性": "严重程度", "严重级别": "严重程度", "优先级别": "优先级",
		"重现步骤": "复现步骤", "期望结果": "预期结果", "环境": "测试环境", "预计工时": "预估工时", "估算工时": "预估工时",
		"关联测试用例": "关联用例", "父级任务": "父任务", "关注者": "关注人", "指派给": "负责人",
	}
	if kind == "bug" && key == "版本" {
		key = "发现版本"
	}
	if label := aliases[key]; label != "" {
		key = label
	}
	for _, field := range fields {
		if field.label == key || field.key == key {
			return field, true
		}
	}
	for _, field := range fields {
		if field.custom != nil && field.custom.Title == key {
			return field, true
		}
	}
	return groupEditableField{}, false
}

// Queries include historical options. Writes pass only the active choices.
// A project's visible label takes precedence over a legacy code with the same text.
func groupLevelChoice(field string, choices []groupEditChoice, value string) (groupEditChoice, bool) {
	if strings.HasPrefix(value, "【") || strings.HasPrefix(value, "[") {
		// The brackets might themselves be part of a custom label.
		for _, option := range choices {
			if strings.EqualFold(value, option.label) {
				return option, true
			}
		}
		if inner, rest, err := takeGroupQueryAtom(value); err == nil && rest == "" {
			value = inner
		}
	}
	var fallback groupEditChoice
	for _, option := range choices {
		if strings.EqualFold(value, option.label) {
			return option, true
		}
		if strings.EqualFold(value, option.id) ||
			(field == "severity" && value == "阻塞" && option.id == domain.BugSeverityBlocker && option.label == "致命") {
			fallback = option
		}
	}
	return fallback, fallback.id != ""
}

func groupEditSelected(choices []groupEditChoice, value string) (string, bool) {
	for _, option := range choices {
		if strings.EqualFold(value, option.id) {
			return option.id, true
		}
	}
	match := ""
	for _, option := range choices {
		if strings.EqualFold(value, option.label) {
			if match != "" {
				return "", false
			}
			match = option.id
		}
	}
	return match, match != ""
}

// User IDs, module IDs and version IDs live in different namespaces.
func groupEditID(value string) (id int64, explicit bool) {
	if strings.HasPrefix(value, "#") || strings.HasPrefix(value, "＃") {
		id, _ = strconv.ParseInt(strings.TrimSpace(strings.TrimLeft(value, "#＃")), 10, 64)
		return id, true
	}
	return 0, false
}

func groupEditPickID(choices []groupEditChoice, value string) (int64, string) {
	id, explicit := groupEditID(value)
	var ids []string
	for _, choice := range choices {
		if explicit && id > 0 && choice.id == strconv.FormatInt(id, 10) {
			return id, ""
		}
		if !explicit && (strings.EqualFold(value, choice.label) || value == choice.id) {
			ids = append(ids, choice.id)
		}
	}
	if len(ids) == 1 {
		id, _ := strconv.ParseInt(ids[0], 10, 64)
		return id, ""
	}
	if len(ids) > 1 {
		sort.Strings(ids)
		return 0, "名称或编号有多个匹配，请使用 #" + strings.Join(ids, "、#") + " 中的一个编号。"
	}
	return 0, "找不到对应的可用选项，请核对当前项目中的名称或编号。"
}
