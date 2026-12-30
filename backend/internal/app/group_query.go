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

type groupQueryPeople struct {
	creators, assignees map[int64]bool
}

// A nil set omits the filter. A supplied field matches any of its values.
type groupQuerySet map[string]bool

func groupQueryValues(text string) groupQuerySet {
	if text == "" {
		return nil
	}
	values := make(groupQuerySet)
	for value := range strings.SplitSeq(text, "、") {
		values[value] = true
	}
	return values
}

func (values groupQuerySet) matches(value string) bool {
	return values == nil || values[value]
}

func (values groupQuerySet) matchesTitle(title string) bool {
	if values == nil {
		return true
	}
	title = strings.ToLower(title)
	for part := range values {
		if strings.Contains(title, part) {
			return true
		}
	}
	return false
}

// Only compare these IDs against records visible to the bound project member.
func groupQueryReferences(query string) (map[int64]bool, groupQuerySet) {
	ids := make(map[int64]bool)
	names := groupQueryValues(strings.ToLower(query))
	for name := range names {
		if id, explicit := groupEditID(name); explicit {
			delete(names, name)
			if id > 0 {
				ids[id] = true
			}
		}
	}
	return ids, names
}

// Resolve names and paths only within the actor's visible lists.
func groupQueryListIDs(lists []domain.TaskList, query string) map[int64]bool {
	ids := make(map[int64]bool, len(lists))
	if query == "" {
		ids[0] = true // Project-level items do not have a list.
		for _, list := range lists {
			ids[list.ID] = true
		}
		return ids
	}
	wanted, names := groupQueryReferences(query)
	var byID map[int64]domain.TaskList
	if strings.Contains(query, "/") {
		byID = make(map[int64]domain.TaskList, len(lists))
		for _, list := range lists {
			byID[list.ID] = list
		}
	}
	for _, list := range lists {
		if wanted[list.ID] || names[strings.ToLower(list.Name)] ||
			(byID != nil && names[strings.ToLower(groupCreateListPath(list, byID))]) {
			ids[list.ID] = true
		}
	}
	return ids
}

func (app *App) groupQueryPeople(creator, assignee string) (groupQueryPeople, error) {
	var people groupQueryPeople
	if creator == "" && assignee == "" {
		return people, nil
	}
	creators := groupQueryValues(strings.ToLower(creator))
	assignees := groupQueryValues(strings.ToLower(assignee))
	if creators != nil {
		people.creators = make(map[int64]bool)
	}
	if assignees != nil {
		people.assignees = make(map[int64]bool)
	}
	users := app.store.ListUserSummaries()
	if users == nil {
		return people, errors.New("无法读取成员姓名")
	}
	for _, user := range users {
		username, displayName := strings.ToLower(user.Username), strings.ToLower(user.DisplayName)
		if creators[username] || creators[displayName] {
			people.creators[user.ID] = true
		}
		if assignees[username] || assignees[displayName] {
			people.assignees[user.ID] = true
		}
	}
	return people, nil
}

// Resolve once per kind. Historical items can still display inactive options.
func groupQueryOptionIDs(configs []domain.ProjectFieldConfiguration, kind, field, query string) groupQuerySet {
	if query == "" {
		return nil
	}
	var choices []groupEditChoice
	if kind == "task" && field == "type" {
		choices = groupTaskTypes
	} else {
		for _, config := range configs {
			if config.Target != kind || config.FieldKey != field {
				continue
			}
			choices = make([]groupEditChoice, 0, len(config.Options))
			for _, option := range config.Options {
				choices = append(choices, groupEditChoice{option.ID, option.Label})
			}
			break
		}
	}
	ids := make(groupQuerySet)
	for value := range strings.SplitSeq(query, "、") {
		if field == "priority" || field == "severity" {
			if choice, ok := groupLevelChoice(field, choices, value); ok {
				value = choice.id
			}
		} else if id, ok := groupEditSelected(choices, value); ok {
			value = id
		}
		ids[value] = true
	}
	return ids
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

func groupOptionLabel(configs []domain.ProjectFieldConfiguration, kind, field, value string) string {
	if option, ok := store.ResolveProjectFieldOption(configs, kind, field, value, true); ok && option.Label != "" {
		return option.Label
	}
	return value
}

func (app *App) formatGroupCompactItem(projectID int64, showKind bool, rec groupMatchedItem, configs []domain.ProjectFieldConfiguration, users map[int64]string, today string) string {
	prefix := "#" + rec.publicNumber + " " + rec.title
	if showKind {
		prefix = groupWorkNames[rec.kind] + " " + prefix
	}
	var meta []string
	if rec.status != "" {
		meta = append(meta, "状态："+rec.status)
	}
	if p := groupOptionLabel(configs, rec.kind, "priority", rec.priority); p != "" {
		meta = append(meta, "优先级："+p)
	}
	if rec.kind == "bug" {
		if sev := groupOptionLabel(configs, "bug", "severity", rec.severity); sev != "" {
			meta = append(meta, "严重程度："+sev)
		}
	}
	if name := users[rec.assigneeID]; name != "" {
		meta = append(meta, "负责人："+name)
	}
	if rec.dueDate != "" {
		meta = append(meta, "截止："+groupDeadline(rec.dueDate, rec.done, today))
	}
	if len(meta) == 0 {
		return prefix
	}
	return prefix + "\n" + strings.Join(meta, " · ")
}

func (app *App) groupQueryUsers(projectID int64) map[int64]string {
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
	return users
}

func (app *App) queryMyGroupWork(projectID int64, actor domain.User, command groupWorkCommand) (string, error) {
	configs, err := app.store.ListProjectFieldConfigurations(projectID, actor)
	if err != nil {
		return groupWorkStoreError(err)
	}
	kinds := []string{command.Kind}
	if command.Kind == "both" {
		kinds = []string{"task", "bug"}
	}
	today := groupTodayChina()
	var active []groupMatchedItem
	doneCount := 0
	for _, kind := range kinds {
		items, err := app.visibleGroupWorkItems(projectID, actor, kind)
		if err != nil {
			return groupWorkStoreError(err)
		}
		if len(items) == 0 {
			continue
		}
		statuses, err := app.groupWorkStatusesFromConfigs(projectID, actor, kind, configs)
		if err != nil {
			return groupWorkStoreError(err)
		}
		for i := len(items) - 1; i >= 0; i-- {
			item := items[i]
			if item.AssigneeID != actor.ID {
				continue
			}
			listID, groupID := groupListAndStatusGroup(kind, item)
			status := statuses.current(listID, groupID, item.Status)
			if status.done(kind) {
				doneCount++
				continue
			}
			active = append(active, groupMatchedItem{
				kind:         kind,
				id:           item.ID,
				publicNumber: groupWorkNumber(kind, item.ID, item.BugCode),
				title:        strings.Join(strings.Fields(item.Title), " "),
				status:       status.label,
				priority:     item.Priority,
				severity:     item.Severity,
				assigneeID:   item.AssigneeID,
				dueDate:      item.DueDate,
			})
		}
	}
	headerLabel := "我的待办"
	if command.Kind == "task" {
		headerLabel = "我的任务"
	} else if command.Kind == "bug" {
		headerLabel = "我的缺陷"
	}
	if len(active) == 0 {
		if doneCount > 0 {
			return fmt.Sprintf("%s · 当前暂无未完成项（另有 %d 条已完成）。", headerLabel, doneCount), nil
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
	users := app.groupQueryUsers(projectID)
	blocks := make([]string, 0, len(slice)+2)
	title := fmt.Sprintf("%s（未完成 %d 条）", headerLabel, count)
	if doneCount > 0 {
		title = fmt.Sprintf("%s（未完成 %d 条 · 已完成 %d 条）", headerLabel, count, doneCount)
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
	configs, err := app.store.ListProjectFieldConfigurations(projectID, actor)
	if err != nil {
		return groupWorkStoreError(err)
	}
	kinds := []string{command.Kind}
	if command.Kind == "both" {
		kinds = []string{"task", "bug"}
	}
	states := groupQueryValues(strings.ToLower(command.Status))
	var foundVersions map[int64]bool
	if command.FoundVersion != "" {
		versions := app.store.ListVersions(projectID)
		if versions == nil {
			return "", errors.New("无法读取项目版本")
		}
		foundVersions = make(map[int64]bool)
		wanted, names := groupQueryReferences(command.FoundVersion)
		for _, version := range versions {
			if wanted[version.ID] || names[strings.ToLower(version.Name)] {
				foundVersions[version.ID] = true
			}
		}
	}
	page := max(command.Page, 1)
	keyword := strings.ToLower(command.Text)
	titles := groupQueryValues(strings.ToLower(command.Title))
	startDates := groupQueryValues(command.StartDate)
	dueDates := groupQueryValues(command.DueDate)
	numbers := groupQueryValues(command.Numbers)
	number := strconv.FormatInt(command.Number, 10)
	type querySource struct {
		kind     string
		items    []store.InstrumentItem
		statuses groupWorkStatuses
	}
	var sources []querySource
	for _, kind := range kinds {
		items, err := app.visibleGroupWorkItemsInList(projectID, actor, kind, command.ListQuery)
		if err != nil {
			return groupWorkStoreError(err)
		}
		if len(items) == 0 {
			continue
		}
		statuses, err := app.groupWorkStatusesFromConfigs(projectID, actor, kind, configs)
		if err != nil {
			return groupWorkStoreError(err)
		}
		sources = append(sources, querySource{kind, items, statuses})
		// Recognize “查询联调中、待复测的任务和缺陷” against the visible lists.
		// Decide once for both types so a title alone cannot match a status.
		if command.statusPhrase && states == nil {
			candidates := groupQueryValues(groupQueryStatusList.ReplaceAllString(keyword, "、"))
			if statuses.hasVisibleLabel(items, candidates) {
				states, keyword = candidates, ""
			}
		}
	}
	count := 0
	var matched []groupMatchedItem
	for _, source := range sources {
		kind, items, statuses := source.kind, source.items, source.statuses
		priorities := groupQueryOptionIDs(configs, kind, "priority", command.Priority)
		severities := groupQueryOptionIDs(configs, kind, "severity", command.Severity)
		types := groupQueryOptionIDs(configs, kind, "type", command.WorkType)
		reproducible := groupQueryOptionIDs(configs, kind, "reproducible", command.Reproducible)
		// Use descending IDs within each kind.
		for i := len(items) - 1; i >= 0; i-- {
			item := items[i]
			if (people.creators != nil && !people.creators[item.CreatedBy]) ||
				(people.assignees != nil && !people.assignees[item.AssigneeID]) ||
				!priorities.matches(item.Priority) ||
				!severities.matches(item.Severity) ||
				!types.matches(item.WorkType) ||
				!reproducible.matches(strconv.FormatBool(item.IsReproducible)) ||
				(foundVersions != nil && !foundVersions[item.FoundVersionID]) ||
				!startDates.matches(item.StartDate) || !dueDates.matches(item.DueDate) ||
				!titles.matchesTitle(item.Title) {
				continue
			}
			publicNumber := groupWorkNumber(kind, item.ID, item.BugCode)
			if (command.Number > 0 && publicNumber != number) || !numbers.matches(publicNumber) {
				continue
			}
			listID, groupID := groupListAndStatusGroup(kind, item)
			status := statuses.current(listID, groupID, item.Status)
			if !states.matches(strings.ToLower(status.label)) ||
				(keyword != "" && !containsKeyword(item.Title, status.label, keyword)) {
				continue
			}
			count++
			if command.Number > 0 || (count-1)/groupQueryPageSize+1 == page {
				matched = append(matched, groupMatchedItem{
					kind:         kind,
					id:           item.ID,
					publicNumber: publicNumber,
					title:        strings.Join(strings.Fields(item.Title), " "),
					status:       status.label,
					priority:     item.Priority,
					severity:     item.Severity,
					assigneeID:   item.AssigneeID,
					dueDate:      item.DueDate,
					done:         status.done(kind),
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
	users := app.groupQueryUsers(projectID)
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
