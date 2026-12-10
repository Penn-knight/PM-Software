package store

import "project-management-system/backend/internal/domain"

// Resolve the same roles displayed by the permission editor. A project owner
// receives the owner column, while observers receive the external-member column.
func permissionRole(user domain.User, projectRole string) string {
	if domain.IsCompanyAdmin(user.CompanyRole) {
		return user.CompanyRole
	}
	if projectRole == domain.ProjectRoleOwner {
		return domain.CompanyRoleAdmin
	}
	if projectRole == "" {
		return ""
	}
	if projectRole == domain.ProjectRoleObserver || user.CompanyRole == domain.CompanyRoleGuest {
		return domain.CompanyRoleGuest
	}
	if user.CompanyRole == domain.CompanyRoleProjectAdmin {
		return domain.CompanyRoleProjectAdmin
	}
	return domain.CompanyRoleMember
}

// Read-only defaults shared by lookups. Every caller receives its own grant map.
var defaultGrantsByRole = defaultPermissionMatrix().Grants

func effectiveGrants(matrix PermissionMatrix, user domain.User, projectRole string) map[string]bool {
	role := permissionRole(user, projectRole)
	saved, defaults := matrix.Grants[role], defaultGrantsByRole[role]
	grants := make(map[string]bool, len(PermissionCatalog))
	for _, permission := range PermissionCatalog {
		code := permission["code"]
		enabled, exists := saved[code]
		if !exists {
			enabled = defaults[code]
		}
		grants[code] = enabled
	}
	return grants
}

func visibleProjectGrants(matrix PermissionMatrix, user domain.User, role string) (map[string]bool, error) {
	if !domain.IsCompanyAdmin(user.CompanyRole) && role == "" {
		return nil, ErrUnauthorized
	}
	grants := effectiveGrants(matrix, user, role)
	if !domain.IsCompanyAdmin(user.CompanyRole) && role != domain.ProjectRoleOwner && !grants["policy:project-view"] {
		return nil, ErrUnauthorized
	}
	return grants, nil
}

// AllowsDocumentUpload uses the same effective role as ProjectPermissions when
// displaying the sharing controls for a whole project directory.
func (m PermissionMatrix) AllowsDocumentUpload(user domain.User, projectRole string) bool {
	grants := m.Grants[permissionRole(user, projectRole)]
	return user.Status == "active" && grants["task:create"] && grants["policy:document-upload"]
}

func (s *MemoryStore) projectPermissionsLocked(user domain.User, projectID int64) (map[string]bool, error) {
	record, ok := s.users[user.ID]
	fresh := record.User
	if !ok || fresh.Status != "active" {
		return nil, ErrUnauthorized
	}
	return visibleProjectGrants(s.permissionMatrices[projectID], fresh, s.projectRoleLocked(projectID, fresh.ID))
}

func (s *MemoryStore) ProjectPermissions(user domain.User, projectID int64) (map[string]bool, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.projectPermissionsLocked(user, projectID)
}

func (s *MemoryStore) hasProjectPermissionLocked(user domain.User, projectID int64, code string) bool {
	grants, err := s.projectPermissionsLocked(user, projectID)
	return err == nil && grants[code]
}

func (s *MemoryStore) HasProjectPermission(user domain.User, projectID int64, code string) bool {
	grants, err := s.ProjectPermissions(user, projectID)
	return err == nil && grants[code]
}

func (s *MySQLCLIStore) ProjectPermissions(user domain.User, projectID int64) (map[string]bool, error) {
	fresh, ok, err := s.AuthenticationUserByID(user.ID)
	if err != nil {
		return nil, err
	}
	if !ok || fresh.Status != "active" {
		return nil, ErrUnauthorized
	}
	role := ""
	if !domain.IsCompanyAdmin(fresh.CompanyRole) {
		role = s.projectRole(projectID, fresh.ID)
		if role == "" {
			return nil, ErrUnauthorized
		}
	}
	matrix, err := s.PermissionMatrix(projectID)
	if err != nil {
		return nil, err
	}
	return visibleProjectGrants(matrix, fresh, role)
}

func (s *MySQLCLIStore) HasProjectPermission(user domain.User, projectID int64, code string) bool {
	grants, err := s.ProjectPermissions(user, projectID)
	return err == nil && grants[code]
}
