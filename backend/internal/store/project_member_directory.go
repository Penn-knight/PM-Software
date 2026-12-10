package store

import (
	"sort"
	"strconv"
	"strings"

	"project-management-system/backend/internal/domain"
)

// Read each visible person's avatar once, even when the same person belongs to several projects.
type ProjectMemberDirectory struct {
	Members map[int64][]domain.ProjectMember
	Users   []domain.User
}

func (s *MemoryStore) ProjectMemberDirectory(projectIDs []int64) (ProjectMemberDirectory, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	directory := ProjectMemberDirectory{Members: make(map[int64][]domain.ProjectMember)}
	if len(projectIDs) == 0 {
		return directory, nil
	}
	for _, id := range projectIDs {
		if _, exists := s.projects[id]; exists {
			directory.Members[id] = nil
		}
	}
	if len(directory.Members) == 0 {
		return directory, nil
	}
	visibleUsers := make(map[int64]bool)
	for _, member := range s.members {
		if _, visible := directory.Members[member.ProjectID]; visible {
			directory.Members[member.ProjectID] = append(directory.Members[member.ProjectID], member)
			visibleUsers[member.UserID] = true
		}
	}
	for _, members := range directory.Members {
		sort.Slice(members, func(i, j int) bool { return members[i].ID < members[j].ID })
	}
	for _, record := range s.users {
		user := record.User
		if visibleUsers[user.ID] || (user.Status == "active" && user.CompanyRole == domain.CompanyRoleSuperAdmin) {
			directory.Users = append(directory.Users, user)
		}
	}
	sort.Slice(directory.Users, func(i, j int) bool { return directory.Users[i].ID < directory.Users[j].ID })
	return directory, nil
}

func (s *MySQLCLIStore) ProjectMemberDirectory(projectIDs []int64) (ProjectMemberDirectory, error) {
	return projectMemberDirectoryWithQuery(projectIDs, s.queryRows)
}

func projectMemberDirectoryWithQuery(projectIDs []int64, query func(string) ([]map[string]string, error)) (ProjectMemberDirectory, error) {
	directory := ProjectMemberDirectory{Members: make(map[int64][]domain.ProjectMember)}
	if len(projectIDs) == 0 {
		return directory, nil
	}
	ids := make([]string, 0, len(projectIDs))
	for _, id := range projectIDs {
		ids = append(ids, strconv.FormatInt(id, 10))
	}
	scope := strings.Join(ids, ",")
	rows, err := query("SELECT p.id AS project_id, pm.id, pm.user_id, pm.role, pm.joined_at, 'complete' AS row_end " +
		"FROM projects p LEFT JOIN project_members pm ON pm.project_id = p.id " +
		"WHERE p.deleted_at IS NULL AND p.id IN (" + scope + ") ORDER BY pm.id")
	if err != nil {
		return ProjectMemberDirectory{}, err
	}
	for _, row := range rows {
		if row["row_end"] != "complete" {
			return ProjectMemberDirectory{}, errIncompleteUserRead
		}
		member := memberFromRow(row)
		members := directory.Members[member.ProjectID]
		if member.ID > 0 {
			members = append(members, member)
		}
		directory.Members[member.ProjectID] = members
	}
	if len(directory.Members) == 0 {
		return directory, nil
	}
	rows, err = query("SELECT u.id, u.username, u.display_name, u.status, u.company_role, COALESCE(u.avatar_url, '') AS avatar_url, 'complete' AS row_end " +
		"FROM users u WHERE u.deleted_at IS NULL AND ((u.company_role = 'super_admin' AND u.status = 'active') OR EXISTS (" +
		"SELECT 1 FROM project_members pm JOIN projects p ON p.id = pm.project_id " +
		"WHERE pm.user_id = u.id AND p.deleted_at IS NULL AND p.id IN (" + scope + "))) ORDER BY u.id")
	if err != nil {
		return ProjectMemberDirectory{}, err
	}
	for _, row := range rows {
		if row["row_end"] != "complete" {
			return ProjectMemberDirectory{}, errIncompleteUserRead
		}
		directory.Users = append(directory.Users, userFromRow(row))
	}
	return directory, nil
}
