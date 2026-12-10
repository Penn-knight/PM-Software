package app

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"project-management-system/backend/internal/domain"
	"project-management-system/backend/internal/store"
)

// Group messages use the numbers shown in the task and defect tables.
func groupWorkNumber(kind string, id int64, bugCode string) string {
	if kind == "bug" {
		if code := strings.TrimSpace(bugCode); code != "" {
			return code
		}
		id += 99999
	}
	return strconv.FormatInt(id, 10)
}

func groupWorkStoreError(err error) (string, error) {
	switch {
	case errors.Is(err, store.ErrUnauthorized):
		return "绑定成员没有执行此操作的权限。", nil
	case errors.Is(err, store.ErrNotFound):
		return "未找到对应记录，可能已被移除。", nil
	case errors.Is(err, store.ErrStateTransition), errors.Is(err, store.ErrInvalidState):
		return "操作未执行，请检查清单设置、状态名称及允许的流转。", nil
	default:
		return "", err
	}
}

// Fields are used by older items without a group. Groups have their own
// identity and status label within a list, including project-defined names.
type groupWorkStatuses struct {
	groups map[int64]map[int64]string
	fields []domain.ProjectFieldOption
}

func (s groupWorkStatuses) label(listID, groupID int64, status string) string {
	if name := s.groups[listID][groupID]; name != "" {
		return name
	}
	for _, option := range s.fields {
		if option.ID == status {
			return option.Label
		}
	}
	return status
}

func (s groupWorkStatuses) target(listID int64, text string) string {
	for id, name := range s.groups[listID] {
		if name == text {
			return fmt.Sprintf("group:%d", id)
		}
	}
	for _, option := range s.fields {
		if option.Active && option.Label == text {
			return option.ID
		}
	}
	if key := groupStandardStatus[text]; key != "" {
		return key
	}
	// Store methods validate raw status keys and group IDs against the
	// item's project, list and transition matrix.
	return text
}

func (app *App) groupWorkStatuses(projectID int64, actor domain.User, kind string) (groupWorkStatuses, error) {
	s := groupWorkStatuses{groups: make(map[int64]map[int64]string)}
	configs, err := app.store.ListProjectFieldConfigurations(projectID, actor)
	if err != nil {
		return s, err
	}
	for _, config := range configs {
		if config.Target == kind && config.FieldKey == "status" {
			s.fields = config.Options
			break
		}
	}
	add := func(listID, id int64, name string) {
		if s.groups[listID] == nil {
			s.groups[listID] = make(map[int64]string)
		}
		s.groups[listID][id] = name
	}
	if kind == "task" {
		groups, err := app.store.ListTaskGroups(projectID, actor)
		if err != nil {
			return s, err
		}
		for _, group := range groups {
			add(group.TaskListID, group.ID, group.Name)
		}
	} else {
		groups, err := app.store.ListBugGroups(projectID, actor)
		if err != nil {
			return s, err
		}
		for _, group := range groups {
			add(group.BugListID, group.ID, group.Name)
		}
	}
	return s, nil
}

func groupDraftSuppliedFields(keys ...string) workCreateFields {
	fields := make(workCreateFields, len(keys))
	for _, key := range keys {
		fields[key] = []byte("true")
	}
	return fields
}

func (app *App) createGroupWorkItem(projectID int64, actor domain.User, command groupWorkCommand, destination groupCreateList) (string, error) {
	if command.Kind == "task" {
		var input store.CreateTaskInput
		var supplied workCreateFields
		if command.Draft != nil && command.Draft.Task != nil {
			input = *command.Draft.Task
			input.ProjectID = projectID
			input.TaskListID = destination.ID
			supplied = groupDraftSuppliedFields("assignee_id", "start_date", "due_date")
		} else {
			title := strings.TrimSpace(command.Text)
			if title == "" || utf8.RuneCountInString(title) > 255 {
				return "请输入 1 至 255 个字符的标题。", nil
			}
			input = store.CreateTaskInput{ProjectID: projectID, TaskListID: destination.ID, Title: title}
		}
		input.Title = strings.TrimSpace(input.Title)
		if input.Title == "" || utf8.RuneCountInString(input.Title) > 255 {
			return "请输入 1 至 255 个字符的标题。", nil
		}
		task, err := app.createTaskWithDefaults(input, actor, supplied)
		if err != nil {
			return groupWorkStoreError(err)
		}
		return app.groupWorkReceipt(actor, &task, nil, destination.Path, "已创建"), nil
	}
	var input store.CreateBugInput
	var supplied workCreateFields
	if command.Draft != nil && command.Draft.Bug != nil {
		input = *command.Draft.Bug
		input.ProjectID = projectID
		input.BugListID = destination.ID
		supplied = groupDraftSuppliedFields("type", "platforms", "priority", "severity", "is_reproducible", "found_version_id", "assignee_id", "start_date", "due_date")
	} else {
		title := strings.TrimSpace(command.Text)
		if title == "" || utf8.RuneCountInString(title) > 255 {
			return "请输入 1 至 255 个字符的标题。", nil
		}
		input = store.CreateBugInput{ProjectID: projectID, BugListID: destination.ID, Title: title}
	}
	input.Title = strings.TrimSpace(input.Title)
	if input.Title == "" || utf8.RuneCountInString(input.Title) > 255 {
		return "请输入 1 至 255 个字符的标题。", nil
	}
	if strings.TrimSpace(bugRichTextPlainText(input.Description)) == "" {
		input.Description = buildBugStructuredDescriptionHTML(input.ReproduceSteps, input.ExpectedResult, input.ActualResult)
	}
	bug, err := app.createBugWithDefaults(input, actor, supplied, destination.Name)
	if err != nil {
		return groupWorkStoreError(err)
	}
	if command.Draft != nil && len(command.Draft.BugFollowers) > 0 {
		_ = app.store.UpdateBugFollowers(bug.ID, command.Draft.BugFollowers, actor)
	}
	return app.groupWorkReceipt(actor, nil, &bug, destination.Path, "已创建"), nil
}

func (app *App) changeGroupWorkStatus(actor domain.User, command groupWorkCommand, item store.InstrumentItem, statuses groupWorkStatuses) (string, error) {
	var assigneeID *int64
	var assigneeName string
	if strings.TrimSpace(command.Assignee) != "" {
		memberID, problem, err := app.groupEditMemberID(item.ProjectID, command.Assignee)
		if err != nil {
			return groupWorkStoreError(err)
		}
		if problem != "" {
			return problem, nil
		}
		assigneeID = &memberID
		assigneeName = app.groupMemberDisplayName(item.ProjectID, memberID, command.Assignee)
	}
	if command.Kind == "task" {
		if assigneeID != nil {
			grants, err := app.store.ProjectPermissions(actor, item.ProjectID)
			if err != nil {
				return groupWorkStoreError(err)
			}
			if !grants["task:assign"] {
				return groupWorkStoreError(store.ErrUnauthorized)
			}
		}
		task, err := app.store.UpdateTaskStatus(item.ID, statuses.target(item.TaskListID, command.Text), actor)
		if err != nil {
			return groupWorkStoreError(err)
		}
		if assigneeID != nil {
			task, err = app.store.UpdateTaskAssignee(item.ID, *assigneeID, actor)
			if err != nil {
				return groupWorkStoreError(err)
			}
		}
		header := fmt.Sprintf("任务 #%d 当前状态为「%s」。", task.ID, statuses.label(task.TaskListID, task.TaskGroupID, task.Status))
		if assigneeID != nil {
			header = fmt.Sprintf("任务 #%d 当前状态为「%s」，负责人已改为「%s」。", task.ID, statuses.label(task.TaskListID, task.TaskGroupID, task.Status), assigneeName)
		}
		if fields, err := app.groupWorkRecordFields(task.ProjectID, actor, &task, nil, ""); err == nil {
			return groupRecordPage(header+"\n"+fields, "任务", groupWorkNumber("task", task.ID, ""), 1), nil
		}
		return header, nil
	}
	bug, err := app.store.UpdateBugStatusAndAssignee(item.ID, statuses.target(item.BugListID, command.Text), assigneeID, actor)
	if err != nil {
		return groupWorkStoreError(err)
	}
	number := groupWorkNumber("bug", bug.ID, bug.BugCode)
	header := fmt.Sprintf("缺陷 #%s 当前状态为「%s」。", number, statuses.label(bug.BugListID, bug.BugGroupID, bug.Status))
	if assigneeID != nil {
		header = fmt.Sprintf("缺陷 #%s 当前状态为「%s」，负责人已改为「%s」。", number, statuses.label(bug.BugListID, bug.BugGroupID, bug.Status), assigneeName)
	}
	if fields, err := app.groupWorkRecordFields(bug.ProjectID, actor, nil, &bug, ""); err == nil {
		return groupRecordPage(header+"\n"+fields, "缺陷", number, 1), nil
	}
	return header, nil
}

func (app *App) groupWorkLists(projectID int64, actor domain.User, kind string) ([]domain.TaskList, error) {
	switch kind {
	case "task":
		return app.store.ListVisibleTaskLists(projectID, actor.ID)
	case "bug":
		return app.store.ListBugLists(projectID, actor)
	default:
		return nil, store.ErrInvalidState
	}
}

func groupListAndStatusGroup(kind string, item store.InstrumentItem) (int64, int64) {
	if kind == "task" {
		return item.TaskListID, item.TaskGroupID
	}
	return item.BugListID, item.BugGroupID
}

func (app *App) visibleGroupWorkItems(projectID int64, actor domain.User, kind string) ([]store.InstrumentItem, error) {
	lists, err := app.groupWorkLists(projectID, actor, kind)
	if err != nil {
		return nil, err
	}
	visible := map[int64]bool{0: true} // Project-level items do not have a list.
	for _, list := range lists {
		visible[list.ID] = true
	}
	items, err := app.store.InstrumentItems(context.Background(), projectID, kind+"s")
	if err != nil {
		return nil, err
	}
	return slices.DeleteFunc(items, func(item store.InstrumentItem) bool {
		listID, _ := groupListAndStatusGroup(kind, item)
		return item.ProjectID != projectID || !visible[listID]
	}), nil
}

var groupWorkNames = map[string]string{"task": "任务", "bug": "缺陷", "both": "任务和缺陷"}

func (app *App) groupWorkByNumber(projectID int64, actor domain.User, kind string, number int64) (store.InstrumentItem, bool, error) {
	items, err := app.visibleGroupWorkItems(projectID, actor, kind)
	if err != nil {
		return store.InstrumentItem{}, false, err
	}
	target := strconv.FormatInt(number, 10)
	for _, item := range items {
		if groupWorkNumber(kind, item.ID, item.BugCode) == target {
			return item, true, nil
		}
	}
	return store.InstrumentItem{}, false, nil
}

// Untyped numbers can exist in both collections. Pin the kind before saving
// a confirmation so a later change cannot switch its target.
func (app *App) resolveGroupStatusItem(projectID int64, actor domain.User, command *groupWorkCommand) (store.InstrumentItem, string, error) {
	kinds := []string{command.Kind}
	if command.Kind == "both" {
		kinds = []string{"task", "bug"}
	}
	var matched store.InstrumentItem
	for _, kind := range kinds {
		item, found, err := app.groupWorkByNumber(projectID, actor, kind, command.Number)
		if err != nil {
			reply, err := groupWorkStoreError(err)
			return store.InstrumentItem{}, reply, err
		}
		if !found {
			continue
		}
		if matched.ID != 0 {
			switch command.Action {
			case "comment":
				return store.InstrumentItem{}, fmt.Sprintf("任务和缺陷都有编号 #%d。请选择其中一条指令\n任务 #%d 评论 %s\n缺陷 #%d 评论 %s", command.Number, command.Number, command.Text, command.Number, command.Text), nil
			case "assign":
				return store.InstrumentItem{}, fmt.Sprintf("任务和缺陷都有编号 #%d。请选择其中一条指令\n任务 #%d 负责人 %s\n缺陷 #%d 负责人 %s", command.Number, command.Number, command.Assignee, command.Number, command.Assignee), nil
			case "update_fields":
				edits := strings.ReplaceAll(command.InlineEdits, "\n", "，")
				return store.InstrumentItem{}, fmt.Sprintf("任务和缺陷都有编号 #%d。请选择其中一条指令\n修改 任务 #%d %s\n修改 缺陷 #%d %s", command.Number, command.Number, edits, command.Number, edits), nil
			case "attach":
				return store.InstrumentItem{}, fmt.Sprintf("任务和缺陷都有编号 #%d。请选择其中一条指令\n附件 任务 #%d\n附件 缺陷 #%d", command.Number, command.Number, command.Number), nil
			default:
				if command.Assignee != "" {
					return store.InstrumentItem{}, fmt.Sprintf("任务和缺陷都有编号 #%d。请选择其中一条指令\n任务 #%d 状态 %s，负责人 %s\n缺陷 #%d 状态 %s，负责人 %s", command.Number, command.Number, command.Text, command.Assignee, command.Number, command.Text, command.Assignee), nil
				}
				return store.InstrumentItem{}, fmt.Sprintf("任务和缺陷都有编号 #%d。请选择其中一条指令\n任务 #%d 状态 %s\n缺陷 #%d 状态 %s", command.Number, command.Number, command.Text, command.Number, command.Text), nil
			}
		}
		matched, command.Kind = item, kind
	}
	if matched.ID == 0 {
		return matched, fmt.Sprintf("没有找到编号为 #%d 的%s。", command.Number, groupWorkNames[command.Kind]), nil
	}
	return matched, "", nil
}

func (app *App) groupMemberDisplayName(projectID, memberID int64, fallback string) string {
	if memberID > 0 {
		if user, ok := app.store.UserByID(memberID); ok {
			if name := strings.TrimSpace(user.DisplayName); name != "" {
				return name
			}
			if name := strings.TrimSpace(user.Username); name != "" {
				return name
			}
		}
		if dir, err := app.store.ProjectMemberDirectory([]int64{projectID}); err == nil {
			for _, user := range dir.Users {
				if user.ID == memberID {
					if name := strings.TrimSpace(user.DisplayName); name != "" {
						return name
					}
					if name := strings.TrimSpace(user.Username); name != "" {
						return name
					}
				}
			}
		}
	}
	return strings.TrimSpace(fallback)
}

func (app *App) commentGroupWorkItem(projectID int64, actor domain.User, command groupWorkCommand, item store.InstrumentItem) (string, error) {
	content := strings.TrimSpace(command.Text)
	if content == "" {
		return "评论内容不能为空。", nil
	}
	if utf8.RuneCountInString(content) > 2000 {
		return "评论内容过长，请控制在 2000 字以内。", nil
	}
	_, err := app.store.CreateComment(store.CreateCommentInput{
		ProjectID:  projectID,
		TargetType: command.Kind,
		TargetID:   item.ID,
		Content:    content,
	}, actor)
	if err != nil {
		return groupWorkStoreError(err)
	}
	number := groupWorkNumber(command.Kind, item.ID, item.BugCode)
	kindName := groupWorkNames[command.Kind]
	title := strings.Join(strings.Fields(item.Title), " ")
	var lines []string
	lines = append(lines, fmt.Sprintf("已添加评论到%s #%s %s", kindName, number, title))
	lines = append(lines, "评论人："+app.groupMemberDisplayName(projectID, actor.ID, actor.Username))
	lines = append(lines, "评论内容："+content)
	if link := app.groupWorkItemURL(command.Kind, item.ID); link != "" {
		lines = append(lines, "查看"+kindName+"："+link)
	}
	return strings.Join(lines, "\n"), nil
}

func (app *App) assignGroupWorkItem(projectID int64, actor domain.User, command groupWorkCommand, item store.InstrumentItem) (string, error) {
	memberID, problem, err := app.groupEditMemberID(projectID, command.Assignee)
	if err != nil {
		return groupWorkStoreError(err)
	}
	if problem != "" {
		return problem, nil
	}
	memberName := app.groupMemberDisplayName(projectID, memberID, command.Assignee)
	if command.Kind == "task" {
		task, err := app.store.UpdateTaskAssignee(item.ID, memberID, actor)
		if err != nil {
			return groupWorkStoreError(err)
		}
		number := groupWorkNumber("task", task.ID, "")
		header := fmt.Sprintf("已指派任务 #%s 给 %s", number, memberName)
		if fields, err := app.groupWorkRecordFields(task.ProjectID, actor, &task, nil, ""); err == nil {
			return groupRecordPage(header+"\n"+fields, "任务", number, 1), nil
		}
		return header, nil
	}
	bug, err := app.store.UpdateBugAssignee(item.ID, memberID, actor)
	if err != nil {
		return groupWorkStoreError(err)
	}
	number := groupWorkNumber("bug", bug.ID, bug.BugCode)
	header := fmt.Sprintf("已指派缺陷 #%s 给 %s", number, memberName)
	if fields, err := app.groupWorkRecordFields(bug.ProjectID, actor, nil, &bug, ""); err == nil {
		return groupRecordPage(header+"\n"+fields, "缺陷", number, 1), nil
	}
	return header, nil
}

func groupItemIsDone(status, label string) bool {
	switch status {
	case domain.TaskStatusFixed, domain.TaskStatusClosed, domain.TaskStatusDone:
		return true
	}
	switch strings.TrimSpace(label) {
	case "已解决", "已关闭", "已完成", "已拒绝":
		return true
	}
	return false
}

func groupTodayChina() string {
	loc, err := domain.ChinaLocation()
	if err != nil {
		return time.Now().Format(time.DateOnly)
	}
	return time.Now().In(loc).Format(time.DateOnly)
}

func (app *App) overviewGroupProject(projectID int64, actor domain.User) (string, error) {
	projectName := fmt.Sprintf("项目 #%d", projectID)
	if project, ok := app.store.ProjectByID(projectID); ok && strings.TrimSpace(project.Name) != "" {
		projectName = strings.TrimSpace(project.Name)
	}
	today := groupTodayChina()
	tasks, err := app.visibleGroupWorkItems(projectID, actor, "task")
	if err != nil {
		return groupWorkStoreError(err)
	}
	taskStatuses, err := app.groupWorkStatuses(projectID, actor, "task")
	if err != nil {
		return groupWorkStoreError(err)
	}
	bugs, err := app.visibleGroupWorkItems(projectID, actor, "bug")
	if err != nil {
		return groupWorkStoreError(err)
	}
	bugStatuses, err := app.groupWorkStatuses(projectID, actor, "bug")
	if err != nil {
		return groupWorkStoreError(err)
	}

	var taskTodo, taskDoing, taskDeferred, taskDone, taskOverdue, myTasks int
	for _, item := range tasks {
		label := taskStatuses.label(item.TaskListID, item.TaskGroupID, item.Status)
		done := groupItemIsDone(item.Status, label)
		switch {
		case done:
			taskDone++
		case label == "进行中" || item.Status == domain.TaskStatusInProgress:
			taskDoing++
		case label == "延期中" || item.Status == domain.TaskStatusDeferred:
			taskDeferred++
		default:
			taskTodo++
		}
		if !done {
			if item.DueDate != "" && item.DueDate < today {
				taskOverdue++
			}
			if item.AssigneeID == actor.ID {
				myTasks++
			}
		}
	}

	var bugOpen, bugBlocker, bugCritical, bugDone, bugOverdue, myBugs int
	for _, item := range bugs {
		label := bugStatuses.label(item.BugListID, item.BugGroupID, item.Status)
		done := groupItemIsDone(item.Status, label)
		if done {
			bugDone++
			continue
		}
		bugOpen++
		switch item.Severity {
		case domain.BugSeverityBlocker:
			bugBlocker++
		case domain.BugSeverityCritical:
			bugCritical++
		}
		if item.DueDate != "" && item.DueDate < today {
			bugOverdue++
		}
		if item.AssigneeID == actor.ID {
			myBugs++
		}
	}

	var lines []string
	lines = append(lines, "项目概览 · "+projectName)
	lines = append(lines, "【任务统计】")
	lines = append(lines, fmt.Sprintf("任务总数：%d 条（未完成 %d / 已完成 %d）", len(tasks), len(tasks)-taskDone, taskDone))
	lines = append(lines, fmt.Sprintf("状态分布：待开始 %d · 进行中 %d · 延期中 %d · 已逾期 %d", taskTodo, taskDoing, taskDeferred, taskOverdue))
	lines = append(lines, "")
	lines = append(lines, "【缺陷统计】")
	lines = append(lines, fmt.Sprintf("缺陷总数：%d 条（未关闭 %d / 已解决·关闭 %d）", len(bugs), bugOpen, bugDone))
	lines = append(lines, fmt.Sprintf("风险分布：阻塞 %d · 严重 %d · 已逾期 %d", bugBlocker, bugCritical, bugOverdue))
	lines = append(lines, "")
	lines = append(lines, "【我的待办】")
	lines = append(lines, fmt.Sprintf("我负责的未完成项：任务 %d 条 · 缺陷 %d 条", myTasks, myBugs))
	lines = append(lines, "提示：发送「我的待办」查看待办清单，或发送「#编号」查看单条详情。")
	return strings.Join(lines, "\n"), nil
}

func (app *App) runGroupWorkCommand(projectID int64, actor domain.User, settings map[string]string, command groupWorkCommand) (string, error) {
	if actor.Status != "active" || !app.store.CanViewProject(actor, projectID) {
		return groupWorkStoreError(store.ErrUnauthorized)
	}
	if command.Action == "overview" {
		return app.overviewGroupProject(projectID, actor)
	}
	name := groupWorkNames[command.Kind]
	if name == "" {
		return "请选择任务或缺陷。", nil
	}
	command.Text = strings.TrimSpace(command.Text)
	switch command.Action {
	case "query":
		return app.queryGroupWork(projectID, actor, command)
	case "my_work":
		return app.queryMyGroupWork(projectID, actor, command)
	case "create":
		lists, err := app.groupCreateLists(projectID, actor, command.Kind)
		if err != nil {
			return groupWorkStoreError(err)
		}
		listID := command.ListID
		if listID == 0 {
			listID = queryInt64(settings[command.Kind+"_list_id"])
		}
		for _, list := range lists {
			if list.ID == listID {
				return app.createGroupWorkItem(projectID, actor, command, list)
			}
		}
		return "请重新选择绑定成员可用的" + name + "写入清单。", nil
	case "status":
		if command.Number <= 0 || command.Text == "" {
			return "请输入" + name + "编号和目标状态。", nil
		}
		item, reply, err := app.resolveGroupStatusItem(projectID, actor, &command)
		if reply != "" || err != nil {
			return reply, err
		}
		statuses, err := app.groupWorkStatuses(projectID, actor, command.Kind)
		if err != nil {
			return groupWorkStoreError(err)
		}
		return app.changeGroupWorkStatus(actor, command, item, statuses)
	case "comment":
		if command.Number <= 0 || command.Text == "" {
			return "请输入" + name + "编号和评论内容。", nil
		}
		item, reply, err := app.resolveGroupStatusItem(projectID, actor, &command)
		if reply != "" || err != nil {
			return reply, err
		}
		return app.commentGroupWorkItem(projectID, actor, command, item)
	case "assign":
		if command.Number <= 0 || strings.TrimSpace(command.Assignee) == "" {
			return "请输入" + name + "编号和目标负责人。", nil
		}
		item, reply, err := app.resolveGroupStatusItem(projectID, actor, &command)
		if reply != "" || err != nil {
			return reply, err
		}
		return app.assignGroupWorkItem(projectID, actor, command, item)
	case "update_fields":
		if command.Number <= 0 || strings.TrimSpace(command.InlineEdits) == "" {
			return "请输入" + name + "编号和要修改的字段，例如「修改 #100004 优先级=高」。", nil
		}
		item, reply, err := app.resolveGroupStatusItem(projectID, actor, &command)
		if reply != "" || err != nil {
			return reply, err
		}
		return app.updateGroupWorkFields(projectID, actor, command, item)
	default:
		return "指令无法识别，请发送「帮助」。", nil
	}
}
