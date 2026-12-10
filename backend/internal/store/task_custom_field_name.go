package store

import "strings"

func normalizeTaskCustomFieldName(title string) string {
	return strings.ToLower(strings.TrimSpace(title))
}

func reservedTaskCustomFieldName(title string) bool {
	switch normalizeTaskCustomFieldName(title) {
	case "任务标题", "标题", "缺陷名称", "编号", "任务 id", "任务id", "版本", "状态", "类型", "优先级", "严重程度", "是否必现", "平台", "附件", "负责人", "创建人", "开始时间", "截止时间", "结束时间", "子任务进度", "所属清单", "任务来源", "分配人", "关注人", "创建时间", "完成时间", "更新时间":
		return true
	}
	return false
}

func (store *MemoryStore) taskCustomFieldNameExistsLocked(projectID int64, title, excludingFieldID string) bool {
	name := normalizeTaskCustomFieldName(title)
	for _, definition := range store.taskCustomFieldDefinitions {
		if definition.ProjectID == projectID && definition.DeletedAt == nil && definition.FieldID != excludingFieldID && normalizeTaskCustomFieldName(definition.Title) == name {
			return true
		}
	}
	return false
}

// Binary comparison after lowercasing avoids inheriting accent-insensitive
// database collations. The regexp also trims legacy tabs and Unicode spaces.
func normalizedTaskCustomFieldNameSQL(expression string) string {
	return "CAST(LOWER(REGEXP_REPLACE(" + expression + ", '^[[:space:]]+|[[:space:]]+$', '')) AS BINARY)"
}
