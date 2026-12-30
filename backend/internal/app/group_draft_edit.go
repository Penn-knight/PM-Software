package app

import (
	"math"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"project-management-system/backend/internal/domain"
	"project-management-system/backend/internal/store"
)

func (app *App) groupEditMemberID(projectID int64, value string) (int64, string, error) {
	directory, err := app.store.ProjectMemberDirectory([]int64{projectID})
	if err != nil {
		return 0, "", err
	}
	value = strings.TrimSpace(strings.TrimPrefix(strings.TrimSuffix(strings.TrimPrefix(value, "【"), "】"), "@"))
	id, explicit := groupEditID(value)
	var choices []groupEditChoice
	for _, user := range directory.Users {
		if user.Status != "active" || user.CompanyRole == domain.CompanyRoleSuperAdmin {
			continue
		}
		number := strconv.FormatInt(user.ID, 10)
		if (explicit && id != user.ID) || (!explicit && !(strings.EqualFold(user.Username, value) || strings.EqualFold(user.DisplayName, value) || number == value)) {
			continue
		}
		if app.store.CanViewProject(user, projectID) {
			choices = append(choices, groupEditChoice{number, value})
		}
	}
	resolved, problem := groupEditPickID(choices, value)
	return resolved, problem, nil
}

func (app *App) groupEditReferenceID(projectID int64, actor domain.User, key, value string) (int64, string, error) {
	var choices []groupEditChoice
	switch key {
	case "module":
		for _, m := range app.store.ListModules(projectID) {
			choices = append(choices, groupEditChoice{strconv.FormatInt(m.ID, 10), m.Name})
		}
	case "version", "fixed_version", "found_version":
		var fields []domain.TaskCustomFieldDefinition
		if key == "found_version" {
			var err error
			fields, err = app.store.ListTaskCustomFieldDefinitions(projectID, actor)
			if err != nil {
				return 0, "", err
			}
		}
		for _, v := range app.store.ListVersions(projectID) {
			if v.Status == domain.ProjectStatusArchived || (key == "found_version" && !selectableBugVersion(v, fields)) {
				continue
			}
			choices = append(choices, groupEditChoice{strconv.FormatInt(v.ID, 10), v.Name})
		}
	case "parent", "related_task":
		number, err := strconv.ParseInt(strings.TrimLeft(value, "#＃"), 10, 64)
		if err != nil || number <= 0 {
			return 0, "请填写任务编号，例如 #100000。", nil
		}
		item, found, err := app.groupWorkByNumber(projectID, actor, "task", number)
		if err != nil {
			return 0, "", err
		}
		if !found {
			return 0, "找不到当前项目内可见的该条任务。", nil
		}
		return item.ID, "", nil
	case "related_test_case":
		value = strings.TrimLeft(value, "#＃")
		for _, testCase := range app.visibleTestCases(projectID, actor.ID) {
			choices = append(choices, groupEditChoice{strconv.FormatInt(testCase.ID, 10), testCase.CaseCode})
		}
	}
	resolved, problem := groupEditPickID(choices, value)
	return resolved, problem, nil
}

func groupEditTokens(value string) []string {
	return strings.FieldsFunc(value, func(r rune) bool { return strings.ContainsRune("、,，", r) })
}

func groupEditMultiValues(field groupEditableField, value string) ([]string, bool) {
	// Option names may themselves contain punctuation (including a slash).
	if single, ok := groupEditSelected(field.options, value); ok {
		return []string{single}, true
	}
	if field.key == "platforms" && !strings.ContainsAny(value, "、,，") {
		value = strings.ReplaceAll(value, "/", "、")
	}
	var selected []string
	for _, token := range groupEditTokens(value) {
		option, ok := groupEditSelected(field.options, strings.TrimSpace(token))
		if !ok {
			return nil, false
		}
		if !slices.Contains(selected, option) {
			selected = append(selected, option)
		}
	}
	return selected, len(selected) > 0
}

func (field groupEditableField) invalidChoice() string {
	message := "「" + field.label + "」选项无效"
	if names := groupEditOptionNames(field.options); names != "" {
		message += "，可选值：" + names
	}
	return message + "。"
}

// Resolve the displayed name and the stored ID together, using the same
// active options for new drafts and edits to existing work items.
func (app *App) applyGroupFieldEdit(projectID int64, actor domain.User, kind string, draft *groupCreateDraft, field groupEditableField, value string) (groupEditChoice, string, error) {
	if field.key == "status" {
		choice, problem := groupStatusChoice(field.options, value)
		if problem != "" {
			return groupEditChoice{}, problem, nil
		}
		draft.StatusLabel = choice.label
		var groupID int64
		if id, ok := strings.CutPrefix(choice.id, "group:"); ok {
			groupID, _ = strconv.ParseInt(id, 10, 64)
		}
		if kind == "task" {
			draft.Task.TaskGroupID, draft.Task.Status = groupID, choice.id
		} else {
			draft.Bug.BugGroupID = groupID
		}
		return choice, "", nil
	}
	if field.key == "priority" || field.key == "severity" {
		choice, ok := groupLevelChoice(field.key, field.options, value)
		if !ok {
			return groupEditChoice{}, field.invalidChoice(), nil
		}
		if field.key == "severity" {
			draft.Bug.Severity = choice.id
		} else if kind == "task" {
			draft.Task.Priority = choice.id
		} else {
			draft.Bug.Priority = choice.id
		}
		return choice, "", nil
	}
	problem, err := app.editGroupDraftField(projectID, actor, kind, draft, field, value)
	return groupEditChoice{label: value}, problem, err
}

func (app *App) editGroupDraftField(projectID int64, actor domain.User, kind string, draft *groupCreateDraft, field groupEditableField, value string) (string, error) {
	clear := value == "清空"
	if field.custom != nil {
		return app.editGroupCustomField(projectID, field, draft.Task, value, clear)
	}
	task, bug := draft.Task, draft.Bug
	var err error
	switch field.key {
	case "type", "reproducible":
		option, valid := groupEditSelected(field.options, value)
		if clear && field.key == "type" && kind == "bug" {
			option, valid = "", true
		}
		if !valid {
			return field.invalidChoice(), nil
		}
		switch field.key {
		case "type":
			if kind == "task" {
				task.Type = option
			} else {
				bug.Type = option
			}
		case "reproducible":
			bug.IsReproducible = option == "true"
		}
	case "platforms":
		if clear {
			bug.Platforms = []string{}
		} else if values, valid := groupEditMultiValues(field, value); valid {
			bug.Platforms = values
		} else {
			return field.invalidChoice(), nil
		}
	case "assignee", "module", "version", "found_version", "fixed_version", "parent", "related_task", "related_test_case":
		var id int64
		if !clear {
			var problem string
			if field.key == "assignee" {
				id, problem, err = app.groupEditMemberID(projectID, value)
			} else {
				id, problem, err = app.groupEditReferenceID(projectID, actor, field.key, value)
			}
			if err != nil || problem != "" {
				return problem, err
			}
		}
		switch field.key {
		case "assignee":
			if kind == "task" {
				task.AssigneeID = id
			} else {
				bug.AssigneeID = id
			}
		case "module":
			if kind == "task" {
				task.ModuleID = id
			} else {
				bug.ModuleID = id
			}
		case "version":
			task.VersionID = id
		case "found_version":
			bug.FoundVersionID = id
			draft.BugVersionEdited = true
		case "fixed_version":
			bug.FixedVersionID = id
		case "parent":
			task.ParentTaskID = id
		case "related_task":
			bug.RelatedTaskID = id
		case "related_test_case":
			bug.RelatedTestCaseID = id
		}
	case "followers":
		var ids []int64
		if !clear {
			for _, token := range groupEditTokens(value) {
				id, problem, err := app.groupEditMemberID(projectID, strings.TrimSpace(token))
				if problem != "" || err != nil {
					return problem, err
				}
				if !slices.Contains(ids, id) {
					ids = append(ids, id)
				}
			}
			if len(ids) == 0 {
				return "请输入有效的成员姓名、账号或 #成员编号。", nil
			}
		}
		if kind == "task" {
			task.FollowerIDs = ids
		} else {
			if actor.ID > 0 && !slices.Contains(ids, actor.ID) {
				ids = append([]int64{actor.ID}, ids...)
			}
			draft.BugFollowers = ids
		}
	case "estimate":
		hours, err := strconv.ParseFloat(value, 64)
		if clear {
			hours, err = 0, nil
		}
		if err != nil || math.IsNaN(hours) || math.IsInf(hours, 0) || hours < 0 || hours > 999999.99 || math.Abs(hours*100-math.Round(hours*100)) > 0.000001 {
			return "请填写 0 至 999999.99 之间的工时，最多两位小数。", nil
		}
		task.EstimateHours = hours
	case "start_date", "due_date":
		if clear {
			value = ""
		} else if _, err := time.Parse(time.DateOnly, value); err != nil {
			return "日期请使用 YYYY-MM-DD 格式，例如 2026-12-14。", nil
		}
		var start, due *string
		if kind == "task" {
			start, due = &task.StartDate, &task.DueDate
		} else {
			start, due = &bug.StartDate, &bug.DueDate
		}
		if !clear && ((field.key == "start_date" && *due != "" && value > *due) || (field.key == "due_date" && *start != "" && value < *start)) {
			return "截止时间不能早于开始时间，请先调整另一个日期。", nil
		}
		if field.key == "start_date" {
			*start = value
		} else {
			*due = value
		}
		if kind == "task" {
			delete(task.DateSettings, field.key)
			if clear && field.key == "start_date" {
				if task.DateSettings == nil {
					task.DateSettings = make(map[string]store.CreateDateSettingInput)
				}
				task.DateSettings[field.key] = store.CreateDateSettingInput{}
			}
		}
	default:
		if clear {
			value = ""
		}
		if len(value) > 65535 {
			return "文本过长，请缩短内容后重试。", nil
		}
		switch field.key {
		case "title":
			if value == "" || utf8.RuneCountInString(value) > 255 {
				return "标题需要 1 至 255 个字符。", nil
			}
			if kind == "task" {
				task.Title = value
			} else {
				bug.Title = value
			}
		case "description":
			if kind == "task" {
				task.Description = value
			} else {
				bug.Description = value
			}
		case "reproduce_steps":
			bug.ReproduceSteps = value
		case "expected_result":
			bug.ExpectedResult = value
		case "actual_result":
			bug.ActualResult = value
		case "environment":
			if utf8.RuneCountInString(value) > 255 {
				return "测试环境最多可填写 255 个字符。", nil
			}
			bug.Environment = value
		default:
			return "该字段无法更改。", nil
		}
	}
	return "", nil
}

func (app *App) editGroupCustomField(projectID int64, field groupEditableField, task *store.CreateTaskInput, value string, clear bool) (string, error) {
	def := field.custom
	if clear {
		delete(task.CustomFields, def.FieldID)
		delete(task.DateSettings, "custom:"+def.FieldID)
		return "", nil
	}
	var result any = value
	switch def.FieldType {
	case "person":
		id, problem, err := app.groupEditMemberID(projectID, value)
		if err != nil || problem != "" {
			return problem, err
		}
		result = float64(id)
	case "number":
		number, err := strconv.ParseFloat(value, 64)
		if err != nil || math.IsNaN(number) || math.IsInf(number, 0) {
			return "请填写有效数字。", nil
		}
		result = number
	case "date":
		if _, err := time.Parse(time.DateOnly, value); err != nil {
			return "日期请使用 YYYY-MM-DD 格式。", nil
		}
		if task.DateSettings == nil {
			task.DateSettings = make(map[string]store.CreateDateSettingInput)
		}
		task.DateSettings["custom:"+def.FieldID] = store.CreateDateSettingInput{EndAt: value + "T00:00:00+08:00"}
	case "single-select", "radio":
		choice, ok := groupEditSelected(field.options, value)
		if !ok {
			if names := groupEditOptionNames(field.options); names != "" {
				return "「" + field.label + "」选项无效，可选值：" + names + "。", nil
			}
			return "该选项不可用，请按菜单中的选项填写。", nil
		}
		result = choice
	case "multi-select", "checkbox":
		choices, ok := groupEditMultiValues(field, value)
		if !ok {
			if names := groupEditOptionNames(field.options); names != "" {
				return "「" + field.label + "」包含无效选项，可选值：" + names + "（多选用顿号分隔）。", nil
			}
			return "包含不可用的选项；多个选项用顿号分隔。", nil
		}
		selected := make([]any, len(choices))
		for i, choice := range choices {
			selected[i] = choice
		}
		result = selected
	case "text", "multiline":
		if len(value) > 4096 {
			return "自定义文本字段最多支持 4096 字节。", nil
		}
	default:
		return "暂不支持此字段类型。", nil
	}
	if task.CustomFields == nil {
		task.CustomFields = make(map[string]any)
	}
	task.CustomFields[def.FieldID] = result
	return "", nil
}

func groupEditOptionNames(options []groupEditChoice) string {
	names := make([]string, 0, len(options))
	for _, opt := range options {
		label := strings.TrimSpace(opt.label)
		if label == "" {
			label = strings.TrimSpace(opt.id)
		}
		if label != "" {
			names = append(names, label)
		}
	}
	return strings.Join(names, "、")
}
