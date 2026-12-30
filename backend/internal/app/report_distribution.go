package app

import (
	"slices"
	"sort"
	"strconv"
	"strings"
	"unicode"

	"project-management-system/backend/internal/domain"
	"project-management-system/backend/internal/store"
)

type reportGroup struct {
	listID int64
	id     int64
	name   string
}

// Use the same group for the chart and completion rate. A label shared by
// two statuses may combine their bars, but must not change their meanings.
func reportStatuses(raw map[domain.ReportStatus]int, groups []reportGroup, completed func(string) bool) (map[string]int, map[string]int, int) {
	meanings := make(map[listGroupKey]string, len(groups))
	for _, group := range groups {
		meanings[listGroupKey{group.listID, group.id}] = store.ListGroupStatus(group.id, group.name)
	}
	buckets, statuses := make(map[string]int), make(map[string]int)
	done := 0
	for row, n := range raw {
		key, status := row.Status, row.Status
		if meaning, ok := meanings[listGroupKey{row.ListID, row.GroupID}]; ok {
			key = "group:" + strconv.FormatInt(row.GroupID, 10)
			status = meaning
		} else if strings.HasPrefix(key, "group:") {
			// An obsolete group code must not resolve to a different list.
			key = "group:0"
		}
		buckets[key] += n
		statuses[status] += n
		if completed(status) {
			done += n
		}
	}
	return buckets, statuses, done
}

// Current names followed by obsolete defaults, matching workbench-status.js.
var reportStatusLabels = map[string][]string{
	"new": {"待开始", "新建", "未开始"}, "todo": {"待开始", "新建", "待处理"},
	"in_progress": {"进行中", "处理中"}, "fixed": {"已解决", "已修复"},
	"deferred": {"延期中", "延期", "已延期"}, "verified": {"已验收", "已验证"},
	"closed": {"已关闭"}, "done": {"已完成"}, "assigned": {"已指派"},
	"reopened": {"重新激活"}, "rejected": {"已驳回"}, "cancelled": {"已取消"},
	"ready_for_test": {"待验证"}, "review": {"待验收"}, "blocked": {"阻塞"},
}

func reportStatusLabel(id, label string) string {
	if names := reportStatusLabels[id]; len(names) > 0 && (label == "" || label == id || slices.Contains(names, label)) {
		return names[0]
	}
	return label
}

// Keep the same leading-icon treatment as groupStatusLabel in task-group-status.js.
func listGroupDisplayName(name string) string {
	return strings.TrimSpace(strings.TrimLeftFunc(name, func(r rune) bool { return !unicode.IsLetter(r) && !unicode.IsNumber(r) }))
}

// A list item is counted under its visible group. Items outside lists use
// the project's system field options. Identical display names share a bar.
func reportDistribution(key, title string, raw map[string]int, options []domain.ProjectFieldOption, groups []reportGroup) projectReportSection {
	counts := make(map[string]int)
	total, systemCount := 0, 0
	for status, count := range raw {
		if !strings.HasPrefix(status, "group:") {
			systemCount += count
		}
		counts[status] += count
		total += count
	}
	items := make([]projectReportItem, 0)
	byLabel := make(map[string]int)
	add := func(id, label string, showEmpty bool) {
		n := counts[id]
		delete(counts, id)
		if n == 0 && !showEmpty {
			return
		}
		if index, ok := byLabel[label]; ok {
			items[index].Count += n
			return
		}
		byLabel[label] = len(items)
		items = append(items, projectReportItem{Key: id, Label: label, Count: n})
	}
	for _, group := range groups {
		label := listGroupDisplayName(group.name)
		if label == "" {
			label = "未分组"
		}
		add("group:"+strconv.FormatInt(group.id, 10), label, true)
	}
	for _, option := range options {
		label, active := option.Label, option.Active
		if key == "task_status" || key == "bug_status" {
			label = reportStatusLabel(option.ID, label)
		}
		if key == "task_status" {
			switch option.ID {
			case "fixed", "review", "reopened", "rejected":
				active = false
			}
		}
		if key == "bug_status" && option.ID == "ready_for_test" {
			active = false
		}
		add(option.ID, label, active && (len(groups) == 0 || systemCount > 0))
	}
	// Keep historical values in the total even after their option was removed.
	var remaining []string
	for id := range counts {
		remaining = append(remaining, id)
	}
	sort.Strings(remaining)
	for _, id := range remaining {
		label := id
		if key == "task_status" || key == "bug_status" {
			label = reportStatusLabel(id, id)
		}
		if strings.HasPrefix(id, "group:") {
			label = "未分组"
		}
		if id == "" {
			label = "未设置"
		}
		add(id, label, false)
	}
	if total > 0 {
		for i := range items {
			items[i].Percent = float64(items[i].Count) * 100 / float64(total)
		}
	}
	return projectReportSection{Key: key, Title: title, Items: items}
}
