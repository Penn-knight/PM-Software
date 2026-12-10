package store

import (
	"fmt"
	"maps"
	"slices"
	"strings"

	"project-management-system/backend/internal/domain"
)

type ProjectAPISettingsPage struct {
	TaskLists, BugLists []domain.TaskList
	Submitters          []domain.User
	Values              map[string]string
}

// Use one statement so all options and settings belong to the same authorized project snapshot.
func (s *MySQLCLIStore) ReadProjectAPISettingsPage(projectID, actorID int64) (ProjectAPISettingsPage, error) {
	return readProjectAPISettingsPage(projectID, actorID, s.queryRows)
}

func readProjectAPISettingsPage(projectID, actorID int64, query func(string) ([]map[string]string, error)) (ProjectAPISettingsPage, error) {
	rows, err := query(fmt.Sprintf(`WITH project AS (
		SELECT id FROM projects WHERE id=%d AND deleted_at IS NULL
	), viewer AS (
		SELECT p.id FROM project p
		JOIN users actor ON actor.id=%d AND actor.deleted_at IS NULL AND actor.status='active'
		WHERE actor.company_role IN ('admin','super_admin') OR EXISTS (
			SELECT 1 FROM project_members m WHERE m.project_id=p.id AND m.user_id=actor.id AND m.role='owner')
	)
	SELECT 0 AS kind, l.id, l.parent_id, l.name COLLATE utf8mb4_bin AS name, _utf8mb4'' COLLATE utf8mb4_bin AS value
		FROM task_lists l JOIN viewer v ON v.id=l.project_id
	UNION ALL SELECT 1,l.id,l.parent_id,l.name,'' FROM bug_lists l JOIN viewer v ON v.id=l.project_id
	UNION ALL SELECT 2,u.id,0,u.username,u.display_name FROM project_members m JOIN viewer v ON v.id=m.project_id
		JOIN users u ON u.id=m.user_id AND u.deleted_at IS NULL AND u.status='active'
	UNION ALL SELECT 3,0,0,s.setting_name,s.setting_value FROM project_api_settings s JOIN viewer v ON v.id=s.project_id
	UNION ALL SELECT 4,0,0,'',IF(EXISTS(SELECT 1 FROM viewer),'complete','denied') FROM project
	ORDER BY kind,id`, projectID, actorID))
	if err != nil {
		return ProjectAPISettingsPage{}, err
	}
	if len(rows) == 0 || rows[len(rows)-1]["kind"] != "4" {
		return ProjectAPISettingsPage{}, ErrInvalidState
	}
	switch rows[len(rows)-1]["value"] {
	case "denied":
		return ProjectAPISettingsPage{}, ErrUnauthorized
	case "complete":
	default:
		return ProjectAPISettingsPage{}, ErrInvalidState
	}
	page := ProjectAPISettingsPage{Values: make(map[string]string)}
	for _, row := range rows[:len(rows)-1] {
		id := toInt64(row["id"])
		switch row["kind"] {
		case "0", "1":
			list := domain.TaskList{ID: id, ParentID: toInt64(row["parent_id"]), Name: row["name"]}
			if row["kind"] == "0" {
				page.TaskLists = append(page.TaskLists, list)
			} else {
				page.BugLists = append(page.BugLists, list)
			}
		case "2":
			page.Submitters = append(page.Submitters, domain.User{ID: id, Username: row["name"], DisplayName: row["value"]})
		case "3":
			page.Values[row["name"]] = row["value"]
		default:
			return ProjectAPISettingsPage{}, ErrInvalidState
		}
	}
	return page, nil
}

func (s *MemoryStore) ProjectAPISettings(projectID int64) (map[string]string, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return maps.Clone(s.projectAPISettings[projectID]), nil
}

func (s *MemoryStore) PatchProjectAPISettings(projectID int64, changes map[string]string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.projectAPISettings == nil {
		s.projectAPISettings = make(map[int64]map[string]string)
	}
	if s.projectAPISettings[projectID] == nil {
		s.projectAPISettings[projectID] = make(map[string]string)
	}
	maps.Copy(s.projectAPISettings[projectID], changes)
	return nil
}

func (s *MySQLCLIStore) ProjectAPISettings(projectID int64) (map[string]string, error) {
	rows, err := s.queryRows(fmt.Sprintf("SELECT setting_name, setting_value FROM project_api_settings WHERE project_id=%d", projectID))
	if err != nil {
		return nil, err
	}
	settings := make(map[string]string, len(rows))
	for _, row := range rows {
		settings[row["setting_name"]] = row["setting_value"]
	}
	return settings, nil
}

func (s *MySQLCLIStore) PatchProjectAPISettings(projectID int64, changes map[string]string) error {
	if len(changes) == 0 {
		return nil
	}
	values := make([]string, 0, len(changes))
	for _, key := range slices.Sorted(maps.Keys(changes)) {
		values = append(values, fmt.Sprintf("(%d,%s,%s)", projectID, sqlString(key), sqlString(changes[key])))
	}
	return s.execOnly("INSERT INTO project_api_settings(project_id,setting_name,setting_value) VALUES " + strings.Join(values, ",") + " ON DUPLICATE KEY UPDATE setting_value=VALUES(setting_value)")
}
