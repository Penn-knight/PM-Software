package app

import (
	"fmt"
	"maps"
	"regexp"
	"slices"
	"strings"

	"project-management-system/backend/internal/domain"
	"project-management-system/backend/internal/store"
)

var groupUpdateFieldsPrefixSyntax = regexp.MustCompile(`(?s)^(?:修改|更改|编辑)\s*[:：]?\s*(任务|缺陷)?\s*[#＃]?([0-9]+)\s*(?:[，,；;\s]+(.+))$`)
var groupUpdateFieldsShortSyntax = regexp.MustCompile(`(?s)^(任务|缺陷)?\s*[#＃]([0-9]+)\s*(?:[，,；;\s]+(.+))$`)

func parseGroupUpdateFieldsCommand(text string) (groupWorkCommand, bool) {
	m := groupUpdateFieldsPrefixSyntax.FindStringSubmatch(text)
	if m == nil {
		m = groupUpdateFieldsShortSyntax.FindStringSubmatch(text)
	}
	if m == nil {
		return groupWorkCommand{}, false
	}
	n, err := parsePositiveInt64(m[2])
	if err != nil {
		return groupWorkCommand{}, false
	}
	edits, ok := splitGroupUpdateFieldPairs(m[3])
	if !ok || len(edits) == 0 {
		return groupWorkCommand{}, false
	}
	kind := "both"
	if m[1] != "" {
		kind = groupCommandKind(m[1])
	}
	return groupWorkCommand{
		Action:      "update_fields",
		Kind:        kind,
		Number:      n,
		InlineEdits: strings.Join(edits, "\n"),
	}, true
}

func parsePositiveInt64(raw string) (int64, error) {
	var n int64
	for _, r := range raw {
		if r < '0' || r > '9' {
			return 0, fmt.Errorf("invalid number")
		}
		if n > (1<<62)/10 {
			return 0, fmt.Errorf("overflow")
		}
		n = n*10 + int64(r-'0')
	}
	if n <= 0 {
		return 0, fmt.Errorf("non-positive")
	}
	return n, nil
}

// splitGroupUpdateFieldPairs splits multiline or comma/semicolon/space-separated
// "字段=新值" edits while preserving commas inside values such as "复现步骤=1、A，2、B".
func splitGroupUpdateFieldPairs(body string) ([]string, bool) {
	body = strings.TrimSpace(strings.ReplaceAll(body, "\r\n", "\n"))
	if body == "" {
		return nil, false
	}
	var pairs []string
	for _, rawLine := range strings.Split(body, "\n") {
		line := strings.TrimSpace(rawLine)
		if line == "" {
			continue
		}
		linePairs, ok := splitSingleLineGroupFieldPairs(line)
		if !ok {
			return nil, false
		}
		pairs = append(pairs, linePairs...)
	}
	return pairs, len(pairs) > 0
}

func isValidGroupFieldPairHead(segment string) bool {
	key, val, ok := splitGroupFieldEdit(segment)
	if !ok || key == "" || val == "" {
		return false
	}
	if strings.ContainsAny(key, " \t#＃") || len([]rune(key)) > 16 {
		return false
	}
	switch key {
	case "更改", "修改", "编辑", "查询", "新建", "创建", "确认", "取消", "状态为", "评论", "备注":
		return false
	}
	return true
}

func splitSingleLineGroupFieldPairs(line string) ([]string, bool) {
	// First split on comma/semicolon boundaries only when the right side begins a new key=val pair.
	var segments []string
	var buf strings.Builder
	runes := []rune(line)
	for i := 0; i < len(runes); i++ {
		r := runes[i]
		if r == '，' || r == ',' || r == '；' || r == ';' {
			rest := strings.TrimSpace(string(runes[i+1:]))
			if isValidGroupFieldPairHead(rest) && isValidGroupFieldPairHead(strings.TrimSpace(buf.String())) {
				segments = append(segments, strings.TrimSpace(buf.String()))
				buf.Reset()
				continue
			}
		}
		buf.WriteRune(r)
	}
	if tail := strings.TrimSpace(buf.String()); tail != "" {
		segments = append(segments, tail)
	}

	// Next split whitespace-separated key=val pairs (e.g. "优先级=高 截止时间=2026-12-20").
	var result []string
	for _, seg := range segments {
		expanded := splitSpaceSeparatedFieldPairs(seg)
		for _, item := range expanded {
			if !isValidGroupFieldPairHead(item) {
				return nil, false
			}
			result = append(result, item)
		}
	}
	return result, len(result) > 0
}

func splitSpaceSeparatedFieldPairs(segment string) []string {
	tokens := strings.Fields(segment)
	if len(tokens) <= 1 {
		return []string{segment}
	}
	var out []string
	cur := tokens[0]
	for _, tok := range tokens[1:] {
		if isValidGroupFieldPairHead(tok) && isValidGroupFieldPairHead(cur) {
			out = append(out, cur)
			cur = tok
		} else {
			cur += " " + tok
		}
	}
	out = append(out, cur)
	return out
}

type groupExistingFieldUpdate struct {
	draft       *groupCreateDraft
	changedKeys map[string]bool
	summary     []string
	newListID   int64
	newStatus   string
}

func (app *App) prepareGroupExistingFieldUpdate(projectID int64, actor domain.User, kind string, item store.InstrumentItem, editText string) (*groupExistingFieldUpdate, string, error) {
	lines := strings.Split(strings.ReplaceAll(editText, "\r\n", "\n"), "\n")
	changed := map[string]bool{}
	var summary []string
	var draft *groupCreateDraft
	var listID int64
	var newListID int64

	if kind == "task" {
		task, ok := app.store.TaskByID(item.ID)
		if !ok || task.ProjectID != projectID {
			return nil, "", store.ErrNotFound
		}
		listID = task.TaskListID
		followers := slices.Clone(task.FollowerIDs)
		if f, err := app.store.WorkItemFollowers("task", task.ID, actor); err == nil {
			followers = f.FollowerIDs
		}
		customCopy := make(map[string]any, len(task.CustomFields))
		maps.Copy(customCopy, task.CustomFields)
		input := store.CreateTaskInput{
			ProjectID:     task.ProjectID,
			ParentTaskID:  task.ParentTaskID,
			ModuleID:      task.ModuleID,
			VersionID:     task.VersionID,
			TaskListID:    task.TaskListID,
			TaskGroupID:   task.TaskGroupID,
			Title:         task.Title,
			Description:   task.Description,
			Type:          task.Type,
			Status:        task.Status,
			Priority:      task.Priority,
			AssigneeID:    task.AssigneeID,
			StartDate:     task.StartDate,
			DueDate:       task.DueDate,
			EstimateHours: task.EstimateHours,
			FollowerIDs:   followers,
			CustomFields:  customCopy,
		}
		draft = &groupCreateDraft{Task: &input}
	} else {
		bug, ok := app.store.BugByID(item.ID)
		if !ok || bug.ProjectID != projectID {
			return nil, "", store.ErrNotFound
		}
		listID = bug.BugListID
		followers := slices.Clone(bug.FollowerIDs)
		if f, err := app.store.WorkItemFollowers("bug", bug.ID, actor); err == nil {
			followers = f.FollowerIDs
		}
		repro, expect, actual := bug.ReproduceSteps, bug.ExpectedResult, bug.ActualResult
		dRepro, dExpect, dActual := parseBugStructuredDescriptionSections(bug.Description)
		if strings.TrimSpace(bugRichTextPlainText(repro)) == "" {
			repro = dRepro
		}
		if strings.TrimSpace(bugRichTextPlainText(expect)) == "" {
			expect = dExpect
		}
		if strings.TrimSpace(bugRichTextPlainText(actual)) == "" {
			actual = dActual
		}
		input := store.CreateBugInput{
			ProjectID:         bug.ProjectID,
			BugListID:         bug.BugListID,
			BugGroupID:        bug.BugGroupID,
			ModuleID:          bug.ModuleID,
			FoundVersionID:    bug.FoundVersionID,
			FixedVersionID:    bug.FixedVersionID,
			RelatedTaskID:     bug.RelatedTaskID,
			RelatedTestCaseID: bug.RelatedTestCaseID,
			Title:             bug.Title,
			Description:       bug.Description,
			Type:              bug.Type,
			IsReproducible:    bug.IsReproducible,
			Platforms:         slices.Clone(bug.Platforms),
			Severity:          bug.Severity,
			Priority:          bug.Priority,
			AssigneeID:        bug.AssigneeID,
			StartDate:         bug.StartDate,
			DueDate:           bug.DueDate,
			ReproduceSteps:    repro,
			ExpectedResult:    expect,
			ActualResult:      actual,
			Environment:       bug.Environment,
		}
		draft = &groupCreateDraft{Bug: &input, BugFollowers: followers}
	}

	fields, err := app.groupEditableFields(projectID, actor, kind, listID)
	if err != nil {
		return nil, "", err
	}
	var newStatus string
	for _, rawLine := range lines {
		line := strings.TrimSpace(rawLine)
		if line == "" {
			continue
		}
		key, val, ok := splitGroupFieldEdit(line)
		if !ok || val == "" {
			return nil, "请使用「字段名=新值」格式，例如「修改 #100004 优先级=高，截止时间=2026-12-20」。", nil
		}
		if isGroupListEditKey(key) {
			if kind != "task" {
				return nil, "暂不支持在群内更改已有缺陷的所属清单。", nil
			}
			lists, err := app.groupCreateLists(projectID, actor, "task")
			if err != nil {
				return nil, "", err
			}
			chosen, problem := matchGroupCreateList(lists, 0, val)
			if problem != "" {
				return nil, problem, nil
			}
			newListID = chosen.ID
			draft.Task.TaskListID = chosen.ID
			changed["list"] = true
			summary = append(summary, "所属清单："+chosen.Path)
			continue
		}
		field, found := findGroupDraftField(fields, kind, key)
		if !found {
			return nil, fmt.Sprintf("「%s」不是可修改的%s字段，请检查字段名称。", key, groupWorkNames[kind]), nil
		}
		if kind == "task" && field.key == "parent" {
			return nil, "暂不支持在群内修改已有任务的父任务。", nil
		}
		if field.key == "status" {
			option, valid := groupEditSelected(field.options, val)
			if !valid {
				msg := "「状态」选项无效"
				if names := groupEditOptionNames(field.options); names != "" {
					msg += "，可选值：" + names
				}
				return nil, msg + "。", nil
			}
			newStatus = option
		}
		problem, err := app.editGroupDraftField(projectID, actor, kind, draft, line)
		if err != nil {
			return nil, "", err
		}
		if problem != "" {
			return nil, problem, nil
		}
		changed[field.key] = true
		displayLabel := field.label
		if field.custom != nil {
			displayLabel = field.custom.Title
		}
		summary = append(summary, displayLabel+"："+val)
	}
	if len(changed) == 0 {
		return nil, "请指定要修改的字段，例如「修改 #100004 优先级=高」。", nil
	}
	return &groupExistingFieldUpdate{
		draft:       draft,
		changedKeys: changed,
		summary:     summary,
		newListID:   newListID,
		newStatus:   newStatus,
	}, "", nil
}

func (app *App) updateGroupWorkFields(projectID int64, actor domain.User, command groupWorkCommand, item store.InstrumentItem) (string, error) {
	prep, problem, err := app.prepareGroupExistingFieldUpdate(projectID, actor, command.Kind, item, command.InlineEdits)
	if err != nil {
		return groupWorkStoreError(err)
	}
	if problem != "" {
		return problem, nil
	}

	if command.Kind == "task" {
		task, ok := app.store.TaskByID(item.ID)
		if !ok || task.ProjectID != projectID {
			return groupWorkStoreError(store.ErrNotFound)
		}
		in := prep.draft.Task
		// 1. Title update
		if prep.changedKeys["title"] {
			task, err = app.store.UpdateTaskTitle(task.ID, in.Title, actor)
			if err != nil {
				return groupWorkStoreError(err)
			}
		}
		// 2. Fields supported by UpdateTask (type/module/version/estimate)
		if prep.changedKeys["type"] || prep.changedKeys["module"] || prep.changedKeys["version"] || prep.changedKeys["estimate"] {
			task, err = app.store.UpdateTask(task.ID, store.UpdateTaskInput{
				ModuleID:      in.ModuleID,
				VersionID:     in.VersionID,
				Title:         task.Title,
				Description:   task.Description,
				Type:          in.Type,
				Priority:      task.Priority,
				AssigneeID:    task.AssigneeID,
				DueDate:       task.DueDate,
				EstimateHours: in.EstimateHours,
				ActualHours:   task.ActualHours,
				Progress:      task.Progress,
			}, actor)
			if err != nil {
				return groupWorkStoreError(err)
			}
		}
		// 3. Inline field patch (priority/start_date/due_date/assignee/status/list/description/followers/custom)
		var patch store.UpdateTaskFieldsInput
		hasPatch := false
		if prep.changedKeys["priority"] {
			v := in.Priority
			patch.Priority = &v
			hasPatch = true
		}
		if prep.changedKeys["start_date"] {
			v := in.StartDate
			patch.StartDate = &v
			hasPatch = true
		}
		if prep.changedKeys["due_date"] {
			v := in.DueDate
			patch.DueDate = &v
			hasPatch = true
		}
		if prep.changedKeys["assignee"] {
			v := in.AssigneeID
			patch.AssigneeID = &v
			hasPatch = true
		}
		if prep.changedKeys["description"] {
			v := in.Description
			patch.Description = &v
			hasPatch = true
		}
		if prep.changedKeys["followers"] {
			v := in.FollowerIDs
			patch.FollowerIDs = &v
			hasPatch = true
		}
		if prep.changedKeys["list"] && prep.newListID > 0 {
			v := prep.newListID
			patch.TaskListID = &v
			hasPatch = true
		}
		if prep.changedKeys["status"] && prep.newStatus != "" {
			v := prep.newStatus
			patch.Status = &v
			hasPatch = true
		}
		for k := range prep.changedKeys {
			if strings.HasPrefix(k, "custom.") {
				v := in.CustomFields
				patch.CustomFields = &v
				hasPatch = true
				break
			}
		}
		if hasPatch {
			task, err = app.store.UpdateTaskFields(task.ID, patch, actor)
			if err != nil {
				return groupWorkStoreError(err)
			}
		}
		number := groupWorkNumber("task", task.ID, "")
		header := fmt.Sprintf("已修改任务 #%s %s", number, task.Title)
		if fields, err := app.groupWorkRecordFields(task.ProjectID, actor, &task, nil, ""); err == nil {
			return groupRecordPage(header+"\n"+fields, "任务", number, 1), nil
		}
		return header, nil
	}

	// Bug update
	bug, ok := app.store.BugByID(item.ID)
	if !ok || bug.ProjectID != projectID {
		return groupWorkStoreError(store.ErrNotFound)
	}
	in := prep.draft.Bug
	if prep.changedKeys["reproduce_steps"] || prep.changedKeys["expected_result"] || prep.changedKeys["actual_result"] {
		in.Description = buildBugStructuredDescriptionHTML(in.ReproduceSteps, in.ExpectedResult, in.ActualResult)
	}
	needsBugCoreUpdate := false
	for k := range prep.changedKeys {
		if k != "status" && k != "followers" {
			needsBugCoreUpdate = true
			break
		}
	}
	if needsBugCoreUpdate {
		startPtr := &in.StartDate
		duePtr := &in.DueDate
		bug, err = app.store.UpdateBug(bug.ID, store.UpdateBugInput{
			ModuleID:               in.ModuleID,
			FoundVersionID:         in.FoundVersionID,
			FixedVersionID:         in.FixedVersionID,
			RelatedTaskID:          in.RelatedTaskID,
			RelatedTestCaseID:      in.RelatedTestCaseID,
			RelatedTestRunResultID: bug.RelatedTestRunResultID,
			Title:                  in.Title,
			Description:            in.Description,
			Type:                   in.Type,
			IsReproducible:         in.IsReproducible,
			Platforms:              in.Platforms,
			Severity:               in.Severity,
			Priority:               in.Priority,
			AssigneeID:             in.AssigneeID,
			StartDate:              startPtr,
			DueDate:                duePtr,
			ReproduceSteps:         in.ReproduceSteps,
			ExpectedResult:         in.ExpectedResult,
			ActualResult:           in.ActualResult,
			Environment:            in.Environment,
			FixNote:                bug.FixNote,
		}, actor)
		if err != nil {
			return groupWorkStoreError(err)
		}
	}
	if prep.changedKeys["status"] && prep.newStatus != "" {
		bug, err = app.store.UpdateBugStatusAndAssignee(bug.ID, prep.newStatus, nil, actor)
		if err != nil {
			return groupWorkStoreError(err)
		}
	}
	if prep.changedKeys["followers"] {
		if err := app.store.UpdateBugFollowers(bug.ID, prep.draft.BugFollowers, actor); err != nil {
			return groupWorkStoreError(err)
		}
		if refreshed, ok := app.store.BugByID(bug.ID); ok {
			bug = refreshed
		}
	}
	number := groupWorkNumber("bug", bug.ID, bug.BugCode)
	header := fmt.Sprintf("已修改缺陷 #%s %s", number, bug.Title)
	if fields, err := app.groupWorkRecordFields(bug.ProjectID, actor, nil, &bug, ""); err == nil {
		return groupRecordPage(header+"\n"+fields, "缺陷", number, 1), nil
	}
	return header, nil
}
