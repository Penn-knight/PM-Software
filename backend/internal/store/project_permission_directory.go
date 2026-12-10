package store

import (
	"encoding/json"
	"fmt"
	"strconv"
	"strings"

	"project-management-system/backend/internal/domain"
)

func (s *MemoryStore) ProjectPermissionDirectory(userID int64, projectIDs []int64) map[int64]map[string]bool {
	s.mu.RLock()
	defer s.mu.RUnlock()
	user, ok := s.users[userID]
	if !ok || user.User.Status != "active" || len(projectIDs) == 0 {
		return nil
	}
	roles := make(map[int64]string)
	if !domain.IsCompanyAdmin(user.User.CompanyRole) {
		for _, member := range s.members {
			if member.UserID == userID {
				roles[member.ProjectID] = member.Role
			}
		}
	}
	result := make(map[int64]map[string]bool, len(projectIDs))
	for _, id := range projectIDs {
		if _, exists := s.projects[id]; !exists {
			continue
		}
		grants, err := visibleProjectGrants(s.permissionMatrices[id], user.User, roles[id])
		if err == nil {
			result[id] = grants
		}
	}
	return result
}

func (s *MySQLCLIStore) ProjectPermissionDirectory(userID int64, projectIDs []int64) map[int64]map[string]bool {
	return projectPermissionDirectoryWithQuery(userID, projectIDs, s.queryRows)
}

// Read the current account, membership and matrix together. Missing or unreadable
// permissions are omitted, as for a failed per-project read in the directory.
func projectPermissionDirectoryWithQuery(userID int64, projectIDs []int64, query func(string) ([]map[string]string, error)) map[int64]map[string]bool {
	result := make(map[int64]map[string]bool, len(projectIDs))
	for len(projectIDs) > 0 {
		n := min(len(projectIDs), 128)
		ids := make([]string, n)
		for i, id := range projectIDs[:n] {
			ids[i] = strconv.FormatInt(id, 10)
		}
		projectIDs = projectIDs[n:]
		rows, err := query(fmt.Sprintf(`SELECT p.id, u.company_role, COALESCE(pm.role,'') AS project_role,
			IF(m.project_id IS NULL,0,1) AS has_matrix, m.grants_json, 'complete' AS row_end
			FROM projects p JOIN users u ON u.id=%d AND u.status='active' AND u.deleted_at IS NULL
			LEFT JOIN project_members pm ON pm.project_id=p.id AND pm.user_id=u.id
			LEFT JOIN project_permission_matrices m ON m.project_id=p.id
			WHERE p.deleted_at IS NULL AND p.id IN (%s)`, userID, strings.Join(ids, ",")))
		if err != nil {
			continue
		}
		for _, row := range rows {
			if row["row_end"] != "complete" {
				continue
			}
			var matrix PermissionMatrix
			switch row["has_matrix"] {
			case "0":
			case "1":
				if json.Unmarshal([]byte(row["grants_json"]), &matrix.Grants) != nil {
					continue
				}
			default:
				continue
			}
			user := domain.User{ID: userID, CompanyRole: row["company_role"]}
			grants, err := visibleProjectGrants(matrix, user, row["project_role"])
			if err == nil {
				result[toInt64(row["id"])] = grants
			}
		}
	}
	return result
}
