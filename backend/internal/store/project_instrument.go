package store

import (
	"context"
	"errors"
	"fmt"
	"sort"
	"strings"
	"time"

	"project-management-system/backend/internal/domain"
)

// The dashboard opens full details by ID. Its charts and drill-down tables
// need neither rich text nor related rows (followers, attachments and steps).
type InstrumentItem struct {
	ID              int64      `json:"id"`
	ProjectID       int64      `json:"project_id"`
	Title           string     `json:"title"`
	Status          string     `json:"status"`
	Priority        string     `json:"priority"`
	AssigneeID      int64      `json:"assignee_id"`
	DueDate         string     `json:"due_date,omitempty"`
	TaskListID      int64      `json:"task_list_id,omitempty"`
	TaskGroupID     int64      `json:"task_group_id,omitempty"`
	BugListID       int64      `json:"bug_list_id,omitempty"`
	BugGroupID      int64      `json:"bug_group_id,omitempty"`
	BugCode         string     `json:"bug_code,omitempty"`
	Severity        string     `json:"severity,omitempty"`
	FoundVersionID  int64      `json:"found_version_id,omitempty"`
	CreatedAt       *time.Time `json:"created_at,omitempty"`
	CaseCode        string     `json:"case_code,omitempty"`
	SourceCaseID    int64      `json:"source_case_id,omitempty"`
	ExecutionResult string     `json:"execution_result,omitempty"`

	// Group query filters are omitted from dashboard responses.
	CreatedBy      int64  `json:"-"`
	WorkType       string `json:"-"`
	StartDate      string `json:"-"`
	IsReproducible bool   `json:"-"`
}

func (s *MemoryStore) InstrumentItems(ctx context.Context, projectID int64, collection string) ([]InstrumentItem, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	items := []InstrumentItem{}
	switch collection {
	case "tasks":
		for _, t := range s.tasks {
			if _, deleted := s.deletedTaskIDs[t.ID]; !deleted && t.ProjectID == projectID {
				items = append(items, InstrumentItem{ID: t.ID, ProjectID: projectID, Title: t.Title, Status: t.Status, Priority: t.Priority,
					AssigneeID: t.AssigneeID, CreatedBy: t.CreatedBy, WorkType: t.Type, StartDate: t.StartDate, DueDate: t.DueDate,
					TaskListID: t.TaskListID, TaskGroupID: t.TaskGroupID})
			}
		}
	case "bugs":
		for _, b := range s.bugs {
			if _, deleted := s.deletedBugIDs[b.ID]; !deleted && b.ProjectID == projectID {
				createdAt := b.CreatedAt
				items = append(items, InstrumentItem{ID: b.ID, ProjectID: projectID, Title: b.Title, Status: b.Status, Priority: b.Priority,
					AssigneeID: b.AssigneeID, CreatedBy: b.CreatedBy, WorkType: b.Type, StartDate: b.StartDate, DueDate: b.DueDate,
					IsReproducible: b.IsReproducible, BugListID: b.BugListID, BugGroupID: b.BugGroupID, BugCode: b.BugCode,
					Severity: b.Severity, FoundVersionID: b.FoundVersionID, CreatedAt: &createdAt})
			}
		}
	case "test_cases":
		userID := testCaseViewer(ctx)
		for _, c := range s.testCases {
			if c.ProjectID == projectID && c.VisibleTo(userID) {
				items = append(items, InstrumentItem{ID: c.ID, ProjectID: projectID, Title: c.Title, Status: c.Status, Priority: c.Priority,
					AssigneeID: c.AssigneeID, CaseCode: c.CaseCode, SourceCaseID: c.SourceCaseID, ExecutionResult: c.ExecutionResult})
			}
		}
	default:
		return nil, ErrInvalidState
	}
	sort.Slice(items, func(i, j int) bool { return items[i].ID < items[j].ID })
	return items, ctx.Err()
}

func (s *MySQLCLIStore) InstrumentItems(ctx context.Context, projectID int64, collection string) ([]InstrumentItem, error) {
	const common = "id, project_id, title, status, priority, assignee_id"
	var projection string
	switch collection {
	case "tasks":
		projection = common + ", created_by, type AS work_type, start_date, due_date, task_list_id, task_group_id FROM tasks"
	case "bugs":
		projection = common + ", created_by, bug_type AS work_type, start_date, due_date, is_reproducible, bug_list_id, bug_group_id, bug_code, severity, found_version_id, created_at FROM bugs"
	case "test_cases":
		projection = common + ", case_code, source_case_id, execution_result FROM test_cases"
	default:
		return nil, ErrInvalidState
	}
	where := fmt.Sprintf("project_id=%d AND deleted_at IS NULL", projectID)
	if collection == "test_cases" {
		where += " AND " + testCaseVisibleSQL("", testCaseViewer(ctx))
	}
	rows, err := readInstrumentRows(ctx, fmt.Sprintf("SELECT %s WHERE %s ORDER BY id", projection, where), s.queryRowsContext)
	if err != nil {
		return nil, err
	}
	items := make([]InstrumentItem, 0, len(rows))
	for _, row := range rows {
		items = append(items, InstrumentItem{
			ID: toInt64(row["id"]), ProjectID: toInt64(row["project_id"]), Title: row["title"], Status: row["status"], Priority: row["priority"],
			AssigneeID: toInt64(row["assignee_id"]), CreatedBy: toInt64(row["created_by"]), WorkType: row["work_type"], StartDate: row["start_date"], DueDate: row["due_date"],
			IsReproducible: row["is_reproducible"] == "1" || strings.EqualFold(row["is_reproducible"], "true"),
			TaskListID:     toInt64(row["task_list_id"]), TaskGroupID: toInt64(row["task_group_id"]),
			BugListID: toInt64(row["bug_list_id"]), BugGroupID: toInt64(row["bug_group_id"]), BugCode: row["bug_code"], Severity: row["severity"],
			FoundVersionID: toInt64(row["found_version_id"]), CreatedAt: parseTimePtr(row["created_at"]), CaseCode: row["case_code"],
			SourceCaseID: toInt64(row["source_case_id"]), ExecutionResult: row["execution_result"],
		})
	}
	return items, nil
}

func instrumentStatusChange(action string) bool {
	return action == "status_changed" || action == "group_status_changed"
}

func (s *MemoryStore) InstrumentBugHistory(ctx context.Context, projectID int64) ([]domain.ActivityLog, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	logs := []domain.ActivityLog{}
	var first domain.ActivityLog
	for _, entry := range s.activityLogs {
		if entry.ProjectID != projectID || entry.TargetType != "bug" {
			continue
		}
		if first.ID == 0 || entry.ID < first.ID {
			first = entry
		}
		if instrumentStatusChange(entry.Action) {
			logs = append(logs, entry)
		}
	}
	// An existing bug event keeps the trend visible even after all bugs are
	// deleted. A single event establishes this without sending edit contents.
	if first.ID != 0 && !instrumentStatusChange(first.Action) {
		first.OldValue, first.NewValue = "", ""
		logs = append(logs, first)
	}
	sort.Slice(logs, func(i, j int) bool { return logs[i].ID < logs[j].ID })
	return logs, ctx.Err()
}

func (s *MySQLCLIStore) InstrumentBugHistory(ctx context.Context, projectID int64) ([]domain.ActivityLog, error) {
	const query = `SELECT id, project_id, actor_id, target_type, target_id, action, old_value, new_value, created_at
		FROM activity_logs WHERE project_id=%[1]d AND target_type='bug' AND action IN ('status_changed','group_status_changed')
		UNION ALL
		SELECT id, project_id, actor_id, target_type, target_id, action, '', '', created_at
		FROM (SELECT id, project_id, actor_id, target_type, target_id, action, created_at FROM activity_logs
		      WHERE project_id=%[1]d AND target_type='bug' ORDER BY id LIMIT 1) first_bug
		WHERE action NOT IN ('status_changed','group_status_changed') ORDER BY id`
	rows, err := readInstrumentRows(ctx, fmt.Sprintf(query, projectID), s.queryRowsContext)
	if err != nil {
		return nil, err
	}
	logs := make([]domain.ActivityLog, 0, len(rows))
	for _, row := range rows {
		logs = append(logs, activityFromRow(row))
	}
	return logs, nil
}

// These reads are cached in the browser, so a truncated CLI response must
// never look like a successful empty project. The constant second SELECT
// completes on the same connection without accessing a table.
func readInstrumentRows(ctx context.Context, sql string, query func(context.Context, string) ([]map[string]string, error)) ([]map[string]string, error) {
	const marker = "instrument_read_complete"
	sql += "; SELECT '" + marker + "' AS id"
	for range 3 {
		rows, err := query(ctx, sql)
		if err != nil {
			return nil, err
		}
		if end := len(rows) - 1; end >= 0 && rows[end]["id"] == marker {
			// The CLI emits the second header as a record when the first
			// SELECT has rows. Empty SELECTs can omit their header entirely.
			if end > 0 && rows[end-1]["id"] == "id" {
				end--
			}
			return rows[:end], nil
		}
	}
	return nil, errors.New("incomplete dashboard query response")
}
