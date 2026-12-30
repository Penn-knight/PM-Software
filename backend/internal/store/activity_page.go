package store

import (
	"fmt"
	"slices"
	"sort"
	"strconv"
	"strings"
	"time"

	"project-management-system/backend/internal/domain"
)

type ActivityPageFilter struct {
	ViewerID    int64
	ProjectIDs  []int64
	TargetType  string
	TargetTypes []string
	From, Until time.Time // Until is exclusive, in the application's local timezone.
	BeforeID    int64
	Limit       int
}

func (s *MemoryStore) activityVisibleLocked(log domain.ActivityLog, viewerID int64) bool {
	if viewerID == 0 {
		return true
	}
	if log.TargetType != "document" {
		return s.testEventVisibleLocked(log.TargetType, log.TargetID, viewerID, log.ProjectID)
	}
	if log.Action != "document_uploaded" {
		// Older upload logs only identified the project. Never guess the file
		// by its name: different private folders may have identical filenames.
		return log.ActorID == viewerID
	}
	item := s.attachments[log.TargetID]
	return item.ProjectID == log.ProjectID && s.canReadDocumentLocked(viewerID, item)
}

func activityVisibleSQL(viewerID int64) string {
	if viewerID == 0 {
		return "1"
	}
	return fmt.Sprintf(`(activity_logs.target_type<>'document' OR
	(activity_logs.action<>'document_uploaded' AND activity_logs.actor_id=%d) OR
	(activity_logs.action='document_uploaded' AND EXISTS(SELECT 1 FROM attachments a
	WHERE a.id=activity_logs.target_id AND a.project_id=activity_logs.project_id AND %s))) AND %s`,
		viewerID, documentAccessSQL("a", strconv.FormatInt(viewerID, 10), "read"), testEventVisibleSQL("activity_logs", viewerID))
}

type ActivityPage struct {
	Logs       []domain.ActivityLog `json:"activity_logs"`
	NextCursor int64                `json:"next_cursor"`
	HasMore    bool                 `json:"has_more"`
}

// The dashboard's existing sort compares only CreatedAt and is unstable for
// equal times. Its input must stay ID-ordered and complete when a tie could
// affect the returned rows. Cursor-paginated history uses a different order.
func (s *MySQLCLIStore) DashboardActivityCandidates(projectID, viewerID int64, limit int) []domain.ActivityLog {
	return dashboardActivityCandidates(projectID, viewerID, limit, s.queryRows)
}

func dashboardActivityCandidates(projectID, viewerID int64, limit int, query func(string) ([]map[string]string, error)) []domain.ActivityLog {
	if limit < 1 {
		return nil
	}
	rows := readVisibleActivityLogs(projectID, viewerID, fmt.Sprintf("ORDER BY created_at DESC LIMIT %d", limit+1), query)
	if len(rows) <= limit {
		sort.Slice(rows, func(i, j int) bool { return rows[i].ID < rows[j].ID })
		return rows
	}
	// DATETIME stores local wall time. Historical imports from before Shanghai
	// settled on UTC+8 still need the full Go time comparison across DST changes.
	if rows[limit].CreatedAt.Year() >= 1992 {
		unique := true
		for i := 1; i <= limit; i++ {
			if !rows[i-1].CreatedAt.After(rows[i].CreatedAt) {
				unique = false
				break
			}
		}
		if unique {
			return rows[:limit]
		}
	}
	return readVisibleActivityLogs(projectID, viewerID, "ORDER BY id", query)
}

func activityPageSize(limit int) int {
	if limit < 1 || limit > 100 {
		return 50
	}
	return limit
}

func finishActivityPage(logs []domain.ActivityLog, limit int) ActivityPage {
	page := ActivityPage{Logs: logs, HasMore: len(logs) > limit}
	if page.HasMore {
		page.Logs = logs[:limit]
		page.NextCursor = page.Logs[len(page.Logs)-1].ID
	}
	return page
}

func (store *MemoryStore) ListActivityPage(filter ActivityPageFilter) (ActivityPage, error) {
	store.mu.RLock()
	defer store.mu.RUnlock()
	projects := make(map[int64]bool)
	for _, id := range filter.ProjectIDs {
		projects[id] = true
	}
	logs := make([]domain.ActivityLog, 0)
	for _, item := range store.activityLogs {
		if !store.activityVisibleLocked(item, filter.ViewerID) {
			continue
		}
		if len(filter.TargetTypes) > 0 && !slices.Contains(filter.TargetTypes, item.TargetType) {
			continue
		}
		if !projects[item.ProjectID] || (filter.BeforeID > 0 && item.ID >= filter.BeforeID) || (filter.TargetType != "" && item.TargetType != filter.TargetType) || (!filter.From.IsZero() && item.CreatedAt.Before(filter.From)) || (!filter.Until.IsZero() && !item.CreatedAt.Before(filter.Until)) {
			continue
		}
		logs = append(logs, item)
	}
	sort.Slice(logs, func(i, j int) bool { return logs[i].ID > logs[j].ID })
	return finishActivityPage(logs, activityPageSize(filter.Limit)), nil
}

func activityPageSQL(filter ActivityPageFilter) string {
	ids := make([]string, 0, len(filter.ProjectIDs))
	for _, id := range filter.ProjectIDs {
		if id > 0 {
			ids = append(ids, strconv.FormatInt(id, 10))
		}
	}
	if len(ids) == 0 {
		return ""
	}
	where := []string{"project_id IN (" + strings.Join(ids, ",") + ")"}
	if filter.ViewerID > 0 {
		where = append(where, activityVisibleSQL(filter.ViewerID))
	}
	if filter.TargetType != "" {
		where = append(where, "target_type = "+sqlString(filter.TargetType))
	}
	if len(filter.TargetTypes) > 0 {
		types := make([]string, 0, len(filter.TargetTypes))
		for _, kind := range filter.TargetTypes {
			types = append(types, sqlString(kind))
		}
		where = append(where, "target_type IN ("+strings.Join(types, ",")+")")
	}
	if filter.BeforeID > 0 {
		where = append(where, fmt.Sprintf("id < %d", filter.BeforeID))
	}
	if !filter.From.IsZero() {
		where = append(where, "created_at >= "+mysqlTime(filter.From))
	}
	if !filter.Until.IsZero() {
		where = append(where, "created_at < "+mysqlTime(filter.Until))
	}
	return fmt.Sprintf("SELECT id, project_id, actor_id, target_type, target_id, action, old_value, new_value, created_at FROM activity_logs WHERE %s ORDER BY id DESC LIMIT %d", strings.Join(where, " AND "), activityPageSize(filter.Limit)+1)
}

func (store *MySQLCLIStore) ListActivityPage(filter ActivityPageFilter) (ActivityPage, error) {
	logs := make([]domain.ActivityLog, 0)
	query := activityPageSQL(filter)
	if query == "" {
		return ActivityPage{Logs: logs}, nil
	}
	rows, err := store.queryRows(query)
	if err != nil {
		return ActivityPage{}, err
	}
	for _, row := range rows {
		logs = append(logs, activityFromRow(row))
	}
	return finishActivityPage(logs, activityPageSize(filter.Limit)), nil
}
