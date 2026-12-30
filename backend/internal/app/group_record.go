package app

import (
	"fmt"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"project-management-system/backend/internal/domain"
	"project-management-system/backend/internal/store"
)

// Leave room after the content for the record/page and command instructions.
const groupTextPageBytes = 1600

// Keep the completion decision with the record when rendering the different
// channels. A list's custom status label alone cannot tell a card whether an
// item is finished. Only the card renderer consumes this internal separator.
const groupOverdueMark = "\x1f"

func groupDeadline(due string, done bool, today string) string {
	if !done && due != "" && due < today {
		return due + groupOverdueMark
	}
	return due
}

func groupPlainReply(reply string) string {
	return strings.ReplaceAll(reply, groupOverdueMark, "")
}

func groupTextPage(body string, page int) (string, int) {
	var result string
	count := 0
	for len(body) > 0 {
		end := min(len(body), groupTextPageBytes)
		if end < len(body) {
			for !utf8.RuneStart(body[end]) {
				end--
			}
			if line := strings.LastIndexByte(body[:end], '\n'); line >= end/2 {
				end = line + 1
			}
		}
		count++
		if count == page {
			result = body[:end]
		}
		body = body[end:]
	}
	return result, max(count, 1)
}

type groupRecordLines []string

func (lines *groupRecordLines) add(label, value string) {
	if value == "" {
		value = "未填写"
	}
	*lines = append(*lines, label+"："+value)
}

func groupRecordID(id int64) string {
	if id <= 0 {
		return ""
	}
	return "#" + strconv.FormatInt(id, 10)
}

func groupRecordName(names map[int64]string, id int64) string {
	if name := names[id]; name != "" {
		return name
	}
	return groupRecordID(id)
}

func groupRecordTime(t *time.Time) string {
	if t == nil || t.IsZero() {
		return ""
	}
	loc, err := domain.ChinaLocation()
	if err != nil {
		return t.Format(time.RFC3339)
	}
	return t.In(loc).Format(time.DateTime)
}

func (app *App) groupWorkRecordFields(projectID int64, actor domain.User, task *domain.Task, bug *domain.Bug, listPath string) (string, error) {
	if (task == nil) == (bug == nil) {
		return "", store.ErrInvalidState
	}
	kind := "task"
	var id, listID, groupID, creator, assignee int64
	var created, updated time.Time
	var status, priority, start, due string
	var followers []int64
	var comments int
	if task != nil {
		if task.ProjectID != projectID {
			return "", store.ErrNotFound
		}
		id, listID, groupID = task.ID, task.TaskListID, task.TaskGroupID
		creator, assignee = task.CreatedBy, task.AssigneeID
		status, priority, start, due = task.Status, task.Priority, task.StartDate, task.DueDate
		created, updated, comments, followers = task.CreatedAt, task.UpdatedAt, task.CommentCount, task.FollowerIDs
	} else {
		if bug.ProjectID != projectID {
			return "", store.ErrNotFound
		}
		kind = "bug"
		id, listID, groupID = bug.ID, bug.BugListID, bug.BugGroupID
		creator, assignee = bug.CreatedBy, bug.AssigneeID
		status, priority, start, due = bug.Status, bug.Priority, bug.StartDate, bug.DueDate
		created, updated, comments, followers = bug.CreatedAt, bug.UpdatedAt, bug.CommentCount, bug.FollowerIDs
	}
	if !app.store.CanViewProject(actor, projectID) {
		return "", store.ErrUnauthorized
	}
	if listID > 0 {
		lists, err := app.groupWorkLists(projectID, actor, kind)
		if err != nil {
			return "", err
		}
		visible := make(map[int64]domain.TaskList, len(lists))
		for _, list := range lists {
			if list.ProjectID == projectID {
				visible[list.ID] = list
			}
		}
		list, ok := visible[listID]
		if !ok {
			return "", store.ErrUnauthorized
		}
		listPath = groupCreateListPath(list, visible)
		if listPath == "" {
			listPath = list.Name
		}
	}
	configs, err := app.store.ListProjectFieldConfigurations(projectID, actor)
	if err != nil {
		return "", err
	}
	option := func(field, value string) string {
		if o, ok := store.ResolveProjectFieldOption(configs, kind, field, value, true); ok {
			return o.Label
		}
		return value
	}
	statuses, err := app.groupWorkStatusesFromConfigs(projectID, actor, kind, configs)
	if err != nil {
		return "", err
	}
	current := statuses.current(listID, groupID, status)
	statusName := current.label
	due = groupDeadline(due, current.done(kind), groupTodayChina())
	if id == 0 && listID == 0 {
		statusName = "请先选择清单"
	}
	users := make(map[int64]string)
	directory, err := app.store.ProjectMemberDirectory([]int64{projectID})
	if err != nil {
		return "", err
	}
	for _, user := range directory.Users {
		users[user.ID] = user.DisplayName
		if users[user.ID] == "" {
			users[user.ID] = user.Username
		}
	}
	versions := make(map[int64]string)
	if bug != nil && (bug.FoundVersionID != 0 || bug.FixedVersionID != 0) {
		for _, version := range app.store.ListVersions(projectID) {
			versions[version.ID] = version.Name
		}
	}
	projectName := groupRecordID(projectID)
	if p, ok := app.store.ProjectByID(projectID); ok && strings.TrimSpace(p.Name) != "" {
		projectName = strings.TrimSpace(p.Name)
	}
	var lines groupRecordLines
	if bug != nil {
		lines.add("所属项目", projectName)
		bugIDText := "待生成"
		if id > 0 {
			bugIDText = groupWorkNumber("bug", bug.ID, bug.BugCode)
		}
		lines.add("ID", bugIDText)
		lines.add("所属清单", listPath)
		if id > 0 {
			if link := app.groupWorkItemURL(kind, id); link != "" {
				lines.add("查看"+groupWorkNames[kind], link)
			}
		}
		lines.add("类型", option("type", bug.Type))
		lines.add("缺陷名称", bug.Title)
		lines.add("当前状态", statusName)
		foundVersion := groupRecordName(versions, bug.FoundVersionID)
		if foundVersion == "" {
			foundVersion = "-空-"
		}
		lines.add("发现版本", foundVersion)
		lines.add("优先级", option("priority", priority))
		lines.add("严重程度", option("severity", bug.Severity))
		lines.add("是否必现", option("reproducible", strconv.FormatBool(bug.IsReproducible)))
		platforms := make([]string, 0, len(bug.Platforms))
		for _, p := range bug.Platforms {
			platforms = append(platforms, option("platforms", p))
		}
		lines.add("平台", strings.Join(platforms, "、"))
		assigneeName := groupRecordName(users, assignee)
		if assigneeName == "" {
			lines = append(lines, "负责人：")
		} else {
			lines.add("负责人", assigneeName)
		}
		lines.add("开始时间", start)
		lines.add("截止时间", due)
		reproduceLines, expectedLines, actualLines := bugStructuredDisplaySections(bug.ReproduceSteps, bug.ExpectedResult, bug.ActualResult, bug.Description)
		lines = append(lines, "复现步骤：")
		lines = append(lines, reproduceLines...)
		lines = append(lines, "预期结果：")
		lines = append(lines, expectedLines...)
		lines = append(lines, "实际结果：")
		lines = append(lines, actualLines...)
		if id > 0 {
			if f, err := app.store.WorkItemFollowers(kind, id, actor); err == nil {
				followers = f.FollowerIDs
			}
		}
		lines.add("创建人", groupRecordName(users, creator))
		var followerNames []string
		for _, uid := range followers {
			followerNames = append(followerNames, groupRecordName(users, uid))
		}
		if len(followerNames) == 0 && creator > 0 {
			followerNames = append(followerNames, groupRecordName(users, creator))
		}
		lines.add("关注人", strings.Join(followerNames, "、"))
		if id > 0 {
			lines.add("创建时间", groupRecordTime(&created))
			lines.add("更新时间", groupRecordTime(&updated))
		}
		return strings.Join(lines, "\n"), nil
	}
	lines.add("所属项目", projectName)
	taskIDText := "待生成"
	if id > 0 {
		taskIDText = groupWorkNumber("task", task.ID, "")
	}
	lines.add("ID", taskIDText)
	lines.add("所属清单", listPath)
	if link := app.groupWorkItemURL(kind, id); link != "" {
		lines.add("查看"+groupWorkNames[kind], link)
	}
	lines.add("标题", task.Title)
	lines.add("状态", statusName)
	parentText := "无"
	if task.ParentTaskID > 0 {
		parentText = groupRecordID(task.ParentTaskID)
	}
	lines.add("父任务", parentText)
	lines.add("优先级", option("priority", priority))
	lines.add("负责人", groupRecordName(users, assignee))
	lines.add("截止时间", due)
	attachmentCount := 0
	if id > 0 {
		for _, a := range app.store.ListAttachments(kind, id) {
			if a.ProjectID == projectID {
				attachmentCount++
			}
		}
		if f, err := app.store.WorkItemFollowers(kind, id, actor); err == nil {
			followers = f.FollowerIDs
		}
	}
	lines.add("附件", strconv.Itoa(attachmentCount))
	lines.add("评论数", strconv.Itoa(comments))
	followerCount := len(followers)
	if followerCount == 0 && creator > 0 {
		followerCount = 1
	}
	lines.add("关注者", strconv.Itoa(followerCount))
	lines.add("创建人", groupRecordName(users, creator))
	if id > 0 {
		lines.add("创建时间", groupRecordTime(&created))
		lines.add("更新时间", groupRecordTime(&updated))
	}
	return strings.Join(lines, "\n"), nil
}

func groupRecordPage(body, name, number string, page int) string {
	part, pages := groupTextPage(body, page)
	if part == "" && page > pages {
		return fmt.Sprintf("%s #%s 的字段共 %d 页。", name, number, pages)
	}
	if pages > 1 {
		part = strings.TrimSuffix(part, "\n") + fmt.Sprintf("\n字段第%d页 / 共%d页", page, pages)
		if page < pages {
			part += fmt.Sprintf("，继续请发送「查询%s #%s 第%d页」。", name, number, page+1)
		}
	}
	return part
}

func (app *App) groupWorkReceipt(actor domain.User, task *domain.Task, bug *domain.Bug, listPath, prefix string) string {
	var name, number, title string
	var projectID int64
	if task != nil {
		name, number, title, projectID = "任务", groupWorkNumber("task", task.ID, ""), task.Title, task.ProjectID
	} else {
		name, number, title, projectID = "缺陷", groupWorkNumber("bug", bug.ID, bug.BugCode), bug.Title, bug.ProjectID
	}
	header := fmt.Sprintf("%s%s #%s %s", prefix, name, number, title)
	fields, err := app.groupWorkRecordFields(projectID, actor, task, bug, listPath)
	if err != nil {
		return header + fmt.Sprintf("\n完整字段暂时无法读取，请发送「查询%s #%s」。", name, number)
	}
	return groupRecordPage(header+"\n"+fields, name, number, 1)
}
