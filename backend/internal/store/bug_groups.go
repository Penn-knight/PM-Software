package store

import (
	"fmt"
	"project-management-system/backend/internal/domain"
	"sort"
	"strings"
	"unicode/utf8"
)

func validBugGroupName(name string) bool {
	return strings.TrimSpace(name) != "" && utf8.RuneCountInString(name) <= 80
}
func (s *MemoryStore) ListBugGroups(projectID int64, actor domain.User) ([]domain.BugGroup, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.bugGroupsLocked(projectID, actor, true)
}

func (s *MemoryStore) bugGroupsLocked(projectID int64, actor domain.User, withCounts bool) ([]domain.BugGroup, error) {
	result := []domain.BugGroup{}
	user, ok := s.users[actor.ID]
	if !ok || user.User.Status != "active" || !s.canViewProjectLocked(user.User, projectID) {
		return nil, ErrUnauthorized
	}
	groupIndexes := make(map[int64]int)
	for _, g := range s.bugGroups {
		list, found := s.bugLists[g.BugListID]
		visible := g.BugListID == 0 && g.CreatedBy == actor.ID || found && list.ProjectID == projectID
		if g.ProjectID == projectID && visible {
			if withCounts {
				groupIndexes[g.ID] = len(result)
			}
			result = append(result, g)
		}
	}
	if len(groupIndexes) > 0 {
		for id, bug := range s.bugs {
			if index, visible := groupIndexes[bug.BugGroupID]; visible {
				if _, deleted := s.deletedBugIDs[id]; !deleted {
					result[index].BugCount++
				}
			}
		}
	}
	sort.Slice(result, func(i, j int) bool {
		if bugGroupOrder(result[i]) == bugGroupOrder(result[j]) {
			return result[i].ID < result[j].ID
		}
		return bugGroupOrder(result[i]) < bugGroupOrder(result[j])
	})
	return result, nil
}
func (s *MemoryStore) CreateBugGroup(projectID, listID int64, name string, actor domain.User) (domain.BugGroup, error) {
	name = strings.TrimSpace(name)
	if !validBugGroupName(name) {
		return domain.BugGroup{}, ErrInvalidState
	}
	if !s.HasProjectPermission(actor, projectID, "bug:group_create") {
		return domain.BugGroup{}, ErrUnauthorized
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, ok := s.projects[projectID]; !ok {
		return domain.BugGroup{}, ErrNotFound
	}
	if listID < 0 {
		return domain.BugGroup{}, ErrInvalidState
	}
	if listID > 0 {
		list, ok := s.bugLists[listID]
		if !ok || list.ProjectID != projectID {
			return domain.BugGroup{}, ErrNotFound
		}
	}
	if s.bugGroups == nil {
		s.bugGroups = map[int64]domain.BugGroup{}
	}
	var id int64 = 1
	for _, g := range s.bugGroups {
		if g.ID >= id {
			id = g.ID + 1
		}
		if g.ProjectID == projectID && g.BugListID == listID && (listID > 0 || g.CreatedBy == actor.ID) && strings.EqualFold(g.Name, name) {
			return domain.BugGroup{}, ErrDuplicate
		}
	}
	g := domain.BugGroup{ID: id, ProjectID: projectID, BugListID: listID, Name: name, CreatedBy: actor.ID}
	s.bugGroups[id] = g
	s.appendActivityLocked(projectID, actor.ID, "bug_group", g.ID, "created", "", g.Name)
	return g, nil
}
func (s *MemoryStore) validBugGroupLocked(projectID, listID, groupID, userID int64) bool {
	if groupID == 0 {
		return true
	}
	g, ok := s.bugGroups[groupID]
	if !ok || g.ProjectID != projectID || g.BugListID != listID {
		return false
	}
	if listID == 0 {
		return g.CreatedBy == userID
	}
	list, ok := s.bugLists[listID]
	return ok && list.ProjectID == projectID && s.canViewProjectLocked(s.users[userID].User, projectID)
}
func bugGroupFromRow(row map[string]string) domain.BugGroup {
	return domain.BugGroup{ID: toInt64(row["id"]), ProjectID: toInt64(row["project_id"]), BugListID: toInt64(row["bug_list_id"]), Name: row["name"], CreatedBy: toInt64(row["created_by"]), SortOrder: toInt64(row["sort_order"]), BugCount: int(toInt64(row["bug_count"]))}
}
func (s *MySQLCLIStore) ListBugGroups(projectID int64, actor domain.User) ([]domain.BugGroup, error) {
	user, ok, err := s.AuthenticationUserByID(actor.ID)
	if err != nil {
		return nil, err
	}
	if !ok || user.Status != "active" || !s.CanViewProject(user, projectID) {
		return nil, ErrUnauthorized
	}
	rows, err := s.queryRows(fmt.Sprintf(`SELECT g.id,g.project_id,g.bug_list_id,g.name,g.created_by,g.sort_order,(SELECT COUNT(*) FROM bugs t WHERE t.bug_group_id=g.id AND t.deleted_at IS NULL) AS bug_count FROM bug_groups g WHERE g.project_id=%d AND ((g.bug_list_id=0 AND g.created_by=%d) OR EXISTS (SELECT 1 FROM bug_lists l WHERE l.id=g.bug_list_id AND l.project_id=g.project_id)) ORDER BY COALESCE(NULLIF(g.sort_order,0),g.id),g.id`, projectID, actor.ID))
	if err != nil {
		return nil, err
	}
	result := []domain.BugGroup{}
	for _, row := range rows {
		result = append(result, bugGroupFromRow(row))
	}
	return result, nil
}
func (s *MySQLCLIStore) CreateBugGroup(projectID, listID int64, name string, actor domain.User) (domain.BugGroup, error) {
	if _, ok := s.ProjectByID(projectID); !ok {
		return domain.BugGroup{}, ErrNotFound
	}
	name = strings.TrimSpace(name)
	if !validBugGroupName(name) || listID < 0 {
		return domain.BugGroup{}, ErrInvalidState
	}
	if !s.HasProjectPermission(actor, projectID, "bug:group_create") {
		return domain.BugGroup{}, ErrUnauthorized
	}
	if listID > 0 {
		rows, err := s.queryRows(fmt.Sprintf("SELECT id FROM bug_lists WHERE id=%d AND project_id=%d", listID, projectID))
		if err != nil {
			return domain.BugGroup{}, err
		}
		if len(rows) == 0 {
			return domain.BugGroup{}, ErrNotFound
		}
	}
	scopeOwner := int64(0)
	if listID == 0 {
		scopeOwner = actor.ID
	}
	id, err := s.execInsert(fmt.Sprintf("INSERT INTO bug_groups(project_id,bug_list_id,scope_owner,name,created_by) VALUES (%d,%d,%d,%s,%d); SELECT LAST_INSERT_ID() AS id;", projectID, listID, scopeOwner, sqlString(name), actor.ID))
	if err != nil {
		return domain.BugGroup{}, normalizeMySQLError(err)
	}
	s.appendActivity(projectID, actor.ID, "bug_group", id, "created", "", name)
	return domain.BugGroup{ID: id, ProjectID: projectID, BugListID: listID, Name: name, CreatedBy: actor.ID}, nil
}
