package app

import (
	"sort"
	"strconv"
	"strings"
	"unicode"

	"project-management-system/backend/internal/domain"
)

type reportGroup struct {
	id   int64
	name string
}

// A list item is counted under its visible group. Items outside lists use
// the project's system field options. Identical display names share a bar.
func reportDistribution(key, title string, raw map[string]int, options []domain.ProjectFieldOption, groups []reportGroup) projectReportSection {
	counts := make(map[string]int)
	total, systemCount := 0, 0
	for status, count := range raw {
		if !strings.HasPrefix(status, "group:") {
			systemCount += count
			if key == "task_status" {
				status = canonicalTaskCenterStatus(status)
			}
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
		label := strings.TrimSpace(strings.TrimLeftFunc(group.name, func(r rune) bool { return !unicode.IsLetter(r) && !unicode.IsNumber(r) }))
		if label == "" {
			label = "未分组"
		}
		add("group:"+strconv.FormatInt(group.id, 10), label, true)
	}
	for _, option := range options {
		label, active := option.Label, option.Active
		if key == "task_status" {
			if option.ID == "in_progress" && label == "处理中" {
				label = "进行中"
			}
			switch option.ID {
			case "fixed", "review", "reopened", "rejected":
				active = false
			}
		}
		if key == "bug_status" {
			if option.ID == "deferred" && label == "延期" {
				label = "延期中"
			}
			if option.ID == "ready_for_test" {
				active = false
			}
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
