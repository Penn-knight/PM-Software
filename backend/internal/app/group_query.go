package app

import (
	"errors"
	"fmt"
	"strconv"
	"strings"

	"project-management-system/backend/internal/domain"
	"project-management-system/backend/internal/store"
)

const groupQueryPageSize = 6

// Older project-level items have a status key but no list group. The field
// label can differ from the default list label (e.g. 新建 and 待开始).
var groupStandardStatus = map[string]string{
	"待开始": "new", "进行中": "in_progress", "已解决": "fixed", "延期中": "deferred", "已关闭": "closed",
}

type groupQueryPeople struct {
	creators, assignees map[int64]bool
}

func (app *App) groupQueryPeople(creator, assignee string) (groupQueryPeople, error) {
	var people groupQueryPeople
	if creator == "" && assignee == "" {
		return people, nil
	}
	if creator != "" {
		people.creators = make(map[int64]bool)
	}
	if assignee != "" {
		people.assignees = make(map[int64]bool)
	}
	users := app.store.ListUserSummaries()
	if users == nil {
		return people, errors.New("无法读取成员姓名")
	}
	for _, user := range users {
		if creator != "" && (strings.EqualFold(user.Username, creator) || strings.EqualFold(user.DisplayName, creator)) {
			people.creators[user.ID] = true
		}
		if assignee != "" && (strings.EqualFold(user.Username, assignee) || strings.EqualFold(user.DisplayName, assignee)) {
			people.assignees[user.ID] = true
		}
	}
	return people, nil
}

func matchesGroupQueryStatus(wanted []string, label, raw string, hasGroup bool) bool {
	if len(wanted) == 0 {
		return true
	}
	for _, name := range wanted {
		if label == name {
			return true
		}
		if !hasGroup {
			if key := groupStandardStatus[name]; key != "" && (key == raw || (key == "new" && raw == "todo")) {
				return true
			}
		}
	}
	return false
}

type groupMatchedItem struct {
	kind         string
	id           int64
	publicNumber string
	title        string
	status       string
	priority     string
	severity     string
	assigneeID   int64
	dueDate      string
	done         bool
}

func (app *App) formatGroupCompactItem(projectID int64, showKind bool, rec groupMatchedItem, configs []domain.ProjectFieldConfiguration, users map[int64]string, today string) string {
	optionLabel := func(kind, field, val string) string {
		if val == "" {
			return ""
		}
		if o, ok := store.ResolveProjectFieldOption(configs, kind, field, val, true); ok && o.Label != "" {
			return o.Label
		}
		return val
	}
	prefix := "#" + rec.publicNumber + " " + rec.title
	if showKind {
		prefix = groupWorkNames[rec.kind] + " " + prefix
	}
	var meta []string
	if rec.status != "" {
		meta = append(meta, "状态："+rec.status)
	}
	if p := optionLabel(rec.kind, "priority", rec.priority); p != "" {
		meta = append(meta, "优先级："+p)
	}
	if rec.kind == "bug" {
		if sev := optionLabel("bug", "severity", rec.severity); sev != "" {
			meta = append(meta, "严重程度："+sev)
		}
	}
	if name := users[rec.assigneeID]; name != "" {
		meta = append(meta, "负责人："+name)
	}
	if rec.dueDate != "" {
		due := rec.dueDate
		if !rec.done && rec.dueDate < today {
			due += "（已逾期）"
		}
		meta = append(meta, "截止："+due)
	}
	if len(meta) == 0 {
		return prefix
	}
	return prefix + "\n" + strings.Join(meta, " · ")
}

func (app *App) groupQueryMetaMaps(projectID int64, actor domain.User) ([]domain.ProjectFieldConfiguration, map[int64]string) {
	configs, _ := app.store.ListProjectFieldConfigurations(projectID, actor)
	users := make(map[int64]string)
	if dir, err := app.store.ProjectMemberDirectory([]int64{projectID}); err == nil {
		for _, user := range dir.Users {
			name := strings.TrimSpace(user.DisplayName)
			if name == "" {
				name = strings.TrimSpace(user.Username)
			}
			users[user.ID] = name
		}
	}
	return configs, users
}

func (app *App) queryMyGroupWork(projectID int64, actor domain.User, command groupWorkCommand) (string, error) {
	kinds := []string{command.Kind}
	if command.Kind == "both" {
		kinds = []string{"task", "bug"}
	}
	today := groupTodayChina()
	var active, doneList []groupMatchedItem
	for _, kind := range kinds {
		items, err := app.visibleGroupWorkItems(projectID, actor, kind)
		if err != nil {
			return groupWorkStoreError(err)
		}
		if len(items) == 0 {
			continue
		}
		statuses, err := app.groupWorkStatuses(projectID, actor, kind)
		if err != nil {
			return groupWorkStoreError(err)
		}
		for i := len(items) - 1; i >= 0; i-- {
			item := items[i]
			if item.AssigneeID != actor.ID {
				continue
			}
			listID, groupID := groupListAndStatusGroup(kind, item)
			status := statuses.label(listID, groupID, item.Status)
			done := groupItemIsDone(item.Status, status)
			rec := groupMatchedItem{
				kind:         kind,
				id:           item.ID,
				publicNumber: groupWorkNumber(kind, item.ID, item.BugCode),
				title:        strings.Join(strings.Fields(item.Title), " "),
				status:       status,
				priority:     item.Priority,
				severity:     item.Severity,
				assigneeID:   item.AssigneeID,
				dueDate:      item.DueDate,
				done:         done,
			}
			if done {
				doneList = append(doneList, rec)
			} else {
				active = append(active, rec)
			}
		}
	}
	headerLabel := "我的待办"
	if command.Kind == "task" {
		headerLabel = "我的任务"
	} else if command.Kind == "bug" {
		headerLabel = "我的缺陷"
	}
	if len(active) == 0 {
		if len(doneList) > 0 {
			return fmt.Sprintf("%s · 当前暂无未完成项（另有 %d 条已解决/关闭）。", headerLabel, len(doneList)), nil
		}
		return fmt.Sprintf("当前没有分配给你的%s。", groupWorkNames[command.Kind]), nil
	}
	page := max(command.Page, 1)
	count := len(active)
	pages := 1 + (count-1)/groupQueryPageSize
	if page > pages {
		return fmt.Sprintf("%s共 %d 条未完成项，只有 %d 页。请发送「%s 第1页」查看。", headerLabel, count, pages, headerLabel), nil
	}
	start := (page - 1) * groupQueryPageSize
	slice := active[start:min(start+groupQueryPageSize, count)]
	configs, users := app.groupQueryMetaMaps(projectID, actor)
	blocks := make([]string, 0, len(slice)+2)
	title := fmt.Sprintf("%s（未完成 %d 条）", headerLabel, count)
	if len(doneList) > 0 {
		title = fmt.Sprintf("%s（未完成 %d 条 · 已完成 %d 条）", headerLabel, count, len(doneList))
	}
	blocks = append(blocks, title)
	for _, rec := range slice {
		blocks = append(blocks, app.formatGroupCompactItem(projectID, command.Kind == "both", rec, configs, users, today))
	}
	footer := fmt.Sprintf("共 %d 条 · 第%d页 / 共%d页。", count, page, pages)
	if page < pages {
		footer += fmt.Sprintf("发送「%s 第%d页」翻页，", headerLabel, page+1)
	}
	footer += fmt.Sprintf("发送「#%s」查看单条完整详情。", slice[0].publicNumber)
	blocks = append(blocks, footer)
	return strings.Join(blocks, "\n\n"), nil
}

func (app *App) queryGroupWork(projectID int64, actor domain.User, command groupWorkCommand) (string, error) {
	people, err := app.groupQueryPeople(command.Creator, command.Assignee)
	if err != nil {
		return "", err
	}
	kinds := []string{command.Kind}
	if command.Kind == "both" {
		kinds = []string{"task", "bug"}
	}
	var states []string
	if command.Status != "" {
		states = strings.Split(command.Status, "、")
	}
	page := max(command.Page, 1)
	keyword := strings.ToLower(command.Text)
	number := strconv.FormatInt(command.Number, 10)
	count := 0
	var matched []groupMatchedItem
	for _, kind := range kinds {
		items, err := app.visibleGroupWorkItems(projectID, actor, kind)
		if err != nil {
			return groupWorkStoreError(err)
		}
		if len(items) == 0 {
			continue
		}
		statuses, err := app.groupWorkStatuses(projectID, actor, kind)
		if err != nil {
			return groupWorkStoreError(err)
		}
		// Use descending IDs within each kind.
		for i := len(items) - 1; i >= 0; i-- {
			item := items[i]
			if (people.creators != nil && !people.creators[item.CreatedBy]) ||
				(people.assignees != nil && !people.assignees[item.AssigneeID]) {
				continue
			}
			publicNumber := groupWorkNumber(kind, item.ID, item.BugCode)
			if command.Number > 0 && publicNumber != number {
				continue
			}
			listID, groupID := groupListAndStatusGroup(kind, item)
			status := statuses.label(listID, groupID, item.Status)
			_, hasGroup := statuses.groups[listID][groupID]
			if !matchesGroupQueryStatus(states, status, item.Status, hasGroup) ||
				(keyword != "" && !containsKeyword(item.Title, status, keyword)) {
				continue
			}
			count++
			if command.Number > 0 || (count-1)/groupQueryPageSize+1 == page {
				matched = append(matched, groupMatchedItem{
					kind:         kind,
					id:           item.ID,
					publicNumber: publicNumber,
					title:        strings.Join(strings.Fields(item.Title), " "),
					status:       status,
					priority:     item.Priority,
					severity:     item.Severity,
					assigneeID:   item.AssigneeID,
					dueDate:      item.DueDate,
					done:         groupItemIsDone(item.Status, status),
				})
			}
		}
	}
	if count == 0 {
		return "没有找到匹配的" + groupWorkNames[command.Kind] + "。", nil
	}
	formatFullRecord := func(rec groupMatchedItem) string {
		prefix := "#" + rec.publicNumber + " " + rec.title
		if command.Kind == "both" || command.Number > 0 {
			prefix = groupWorkNames[rec.kind] + " " + prefix
		}
		var task *domain.Task
		var bug *domain.Bug
		if rec.kind == "task" {
			if full, ok := app.store.TaskByID(rec.id); ok && full.ProjectID == projectID {
				task = &full
			}
		} else {
			if full, ok := app.store.BugByID(rec.id); ok && full.ProjectID == projectID {
				bug = &full
			}
		}
		if task != nil || bug != nil {
			if fields, err := app.groupWorkRecordFields(projectID, actor, task, bug, ""); err == nil {
				return prefix + "\n" + fields
			}
		}
		return prefix + " · " + rec.status
	}
	if command.Number > 0 && len(matched) == 1 {
		rec := matched[0]
		return groupRecordPage(formatFullRecord(rec), groupWorkNames[rec.kind], rec.publicNumber, page), nil
	}
	pages := 1 + (count-1)/groupQueryPageSize
	if page > pages {
		return fmt.Sprintf("共 %d 条，只有 %d 页。请在原查询末尾指定第1页至第%d页。", count, pages, pages), nil
	}
	// Single match shows full fields; multi-item queries show scannable compact summaries.
	if count == 1 && len(matched) == 1 {
		return formatFullRecord(matched[0]), nil
	}
	configs, users := app.groupQueryMetaMaps(projectID, actor)
	today := groupTodayChina()
	blocks := make([]string, 0, len(matched)+1)
	for _, rec := range matched {
		blocks = append(blocks, app.formatGroupCompactItem(projectID, command.Kind == "both" || command.Number > 0, rec, configs, users, today))
	}
	footer := fmt.Sprintf("共 %d 条 · 第%d页 / 共%d页", count, page, pages)
	if page < pages {
		footer += fmt.Sprintf("。继续查看请在原查询末尾指定「第%d页」", page+1)
	}
	if len(matched) > 0 {
		footer += fmt.Sprintf("；发送「#%s」可查看完整详情。", matched[0].publicNumber)
	}
	blocks = append(blocks, footer)
	return strings.Join(blocks, "\n\n"), nil
}
