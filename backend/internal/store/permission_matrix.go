package store

import (
	"encoding/json"
	"fmt"
	"project-management-system/backend/internal/domain"
	"strings"
)

var PermissionCatalog = []map[string]string{
	{"code": "field:manage", "name": "自定义字段及字段显示隐藏", "module": "field"},
	{"code": "field:reorder", "name": "调整个人字段顺序", "module": "field"},
	{"code": "field:update", "name": "编辑任务与缺陷字段值", "module": "field", "description": "包含标题、描述和状态等字段。修改负责人还需相应的指派权限。日期另按创建者、负责人、项目拥有者及企业管理员校验。"},
	{"code": "project:delete", "name": "删除项目", "module": "project"},
	{"code": "project:update", "name": "编辑项目", "module": "project"},
	{"code": "task:group_create", "name": "新建任务分组", "module": "task"},
	{"code": "bug:group_create", "name": "新建缺陷分组", "module": "bug"},
	{"code": "task:list_manage", "name": "创建及重命名任务清单", "module": "task"},
	{"code": "bug:list_manage", "name": "创建及重命名缺陷清单", "module": "bug"},
	{"code": "task:create", "name": "创建任务", "module": "task"},
	{"code": "task:update", "name": "删除任务", "module": "task", "description": "沿用原权限配置；还须是企业管理员、项目拥有者或该任务负责人。已有字段编辑由字段值权限控制。"},
	{"code": "task:assign", "name": "指派任务负责人", "module": "task", "description": "新建任务时指定负责人。通过行内编辑、详情或批量操作更换、清空负责人还需字段编辑权限。"},
	{"code": "testcase:assign", "name": "分配用例", "module": "testcase"},
	{"code": "testcase:execute", "name": "执行用例", "module": "testcase", "description": "还须是该用例的负责人，且用例处于可执行状态。"},
	{"code": "bug:create", "name": "提交缺陷", "module": "bug"},
	{"code": "bug:assign", "name": "指派缺陷负责人", "module": "bug", "description": "新建缺陷时指定负责人。通过行内编辑、详情或批量操作更换、清空负责人还需字段编辑权限。"},
	{"code": "admin:workflow", "name": "任务与缺陷流转", "module": "admin"},
	{"code": "policy:project-members", "name": "管理项目成员、模块及版本", "module": "project"},
	{"code": "policy:project-view", "name": "查看项目及报表", "module": "project"},
	{"code": "policy:deadline", "name": "修改任务与缺陷日期", "module": "field"},
	{"code": "policy:task-list-delete", "name": "删除任务清单", "module": "task"},
	{"code": "policy:bug-list-delete", "name": "删除缺陷清单", "module": "bug"},
	{"code": "policy:bug-delete", "name": "删除缺陷", "module": "bug"},
	{"code": "policy:testcase-manage", "name": "创建、导入、生成、评审及管理用例库", "module": "testcase"},
	{"code": "policy:testcase-delete", "name": "删除用例库用例", "module": "testcase"},
	{"code": "policy:document-upload", "name": "在文档根目录新建和上传", "module": "document"},
	{"code": "document:feishu_import", "name": "导入飞书云文档", "module": "document", "description": "使用项目飞书应用的身份读取并导出文件。请仅授予可访问该应用所管理文档的角色。"},
}

type PermissionMatrix struct {
	Version int64                      `json:"version"`
	Grants  map[string]map[string]bool `json:"grants"`
}

func PermissionEditableRoles(companyRole string, projectOwner ...bool) []string {
	if companyRole == domain.CompanyRoleSuperAdmin {
		return []string{"admin", "project_admin", "member", "guest"}
	}
	if companyRole == domain.CompanyRoleAdmin || (len(projectOwner) > 0 && projectOwner[0]) {
		return []string{"project_admin", "member", "guest"}
	}
	return []string{}
}
func defaultPermissionMatrix() PermissionMatrix {
	result := PermissionMatrix{Version: 1, Grants: map[string]map[string]bool{}}
	member := map[string]bool{"task:create": true, "task:update": true, "task:assign": true, "testcase:execute": true, "bug:create": true, "bug:assign": true}
	for _, role := range []string{"super_admin", "admin", "project_admin", "member", "guest"} {
		result.Grants[role] = map[string]bool{}
		for _, p := range PermissionCatalog {
			result.Grants[role][p["code"]] = role == "super_admin" || role == "admin" || (role == "project_admin" && p["module"] != "admin") || (role == "member" && member[p["code"]])
		}
	}
	applyWorkflowPermission(&result)
	return result
}
func clonePermissionMatrix(value PermissionMatrix) PermissionMatrix {
	raw, _ := json.Marshal(value)
	var copy PermissionMatrix
	_ = json.Unmarshal(raw, &copy)
	applyPermissionDefaults(&copy)
	return copy
}

// New permissions get explicit defaults without overwriting saved grants.
func applyPermissionDefaults(matrix *PermissionMatrix) {
	defaults := defaultPermissionMatrix()
	if matrix.Grants == nil {
		matrix.Grants = map[string]map[string]bool{}
	}
	for role, grants := range defaults.Grants {
		if matrix.Grants[role] == nil {
			matrix.Grants[role] = map[string]bool{}
		}
		for code, enabled := range grants {
			if _, ok := matrix.Grants[role][code]; !ok {
				matrix.Grants[role][code] = enabled
			}
		}
		// Retired toggles must not survive in responses or accept new writes just
		// because an old JSON matrix contained them. Keep all live saved grants.
		for code := range matrix.Grants[role] {
			if _, live := grants[code]; !live {
				delete(matrix.Grants[role], code)
			}
		}
	}
}

// Workflow rules are managed by enterprise administrators and project owners.
// Populate this newly introduced capability for previously saved matrices too.
func applyWorkflowPermission(matrix *PermissionMatrix) {
	if matrix.Grants == nil {
		matrix.Grants = map[string]map[string]bool{}
	}
	for _, role := range []string{"super_admin", "admin", "project_admin", "member", "guest"} {
		if matrix.Grants[role] == nil {
			matrix.Grants[role] = map[string]bool{}
		}
		matrix.Grants[role]["admin:workflow"] = domain.IsCompanyAdmin(role)
		matrix.Grants[role]["task:group_create"] = domain.IsCompanyAdmin(role)
		matrix.Grants[role]["bug:group_create"] = domain.IsCompanyAdmin(role)
		matrix.Grants[role]["task:list_manage"] = domain.IsCompanyAdmin(role)
		matrix.Grants[role]["bug:list_manage"] = domain.IsCompanyAdmin(role)
		matrix.Grants[role]["field:manage"] = domain.IsCompanyAdmin(role)
		matrix.Grants[role]["field:reorder"] = role != domain.CompanyRoleGuest
		matrix.Grants[role]["field:update"] = role != domain.CompanyRoleGuest
		for _, code := range []string{"policy:project-view", "policy:task-list-delete", "policy:bug-list-delete", "policy:bug-delete", "policy:testcase-manage", "policy:document-upload"} {
			matrix.Grants[role][code] = true
		}
		matrix.Grants[role]["policy:deadline"] = role != domain.CompanyRoleGuest
		matrix.Grants[role]["policy:project-members"] = domain.IsCompanyAdmin(role)
		matrix.Grants[role]["policy:testcase-delete"] = domain.IsCompanyAdmin(role)
		matrix.Grants[role]["document:feishu_import"] = domain.IsCompanyAdmin(role)
	}
}
func mergePermissionMatrix(current PermissionMatrix, version int64, changes map[string]map[string]bool, role string) (PermissionMatrix, error) {
	editable := PermissionEditableRoles(role)
	if len(editable) == 0 {
		return PermissionMatrix{}, ErrUnauthorized
	}
	if current.Version != version {
		return PermissionMatrix{}, ErrVersionConflict
	}
	result := clonePermissionMatrix(current)
	for target, grants := range changes {
		ok := false
		for _, r := range editable {
			if r == target {
				ok = true
			}
		}
		if !ok {
			return PermissionMatrix{}, ErrUnauthorized
		}
		for code, enabled := range grants {
			if _, ok := result.Grants[target][code]; !ok {
				return PermissionMatrix{}, ErrInvalidState
			}
			for _, permission := range PermissionCatalog {
				if permission["code"] == code && permission["read_only"] == "true" && enabled != result.Grants[target][code] {
					return PermissionMatrix{}, ErrUnauthorized
				}
			}
			result.Grants[target][code] = enabled
		}
	}
	result.Version++
	return result, nil
}
func (s *MemoryStore) PermissionMatrix(projectID int64) (PermissionMatrix, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	if _, ok := s.projects[projectID]; !ok {
		return PermissionMatrix{}, ErrNotFound
	}
	if matrix, ok := s.permissionMatrices[projectID]; ok {
		return clonePermissionMatrix(matrix), nil
	}
	return defaultPermissionMatrix(), nil
}
func (s *MemoryStore) SavePermissionMatrix(projectID, version int64, changes map[string]map[string]bool, actor domain.User) (PermissionMatrix, error) {
	fresh, ok := s.UserByID(actor.ID)
	if !ok || fresh.Status != "active" || !s.CanViewProject(fresh, projectID) {
		return PermissionMatrix{}, ErrUnauthorized
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	current, ok := s.permissionMatrices[projectID]
	if !ok {
		current = defaultPermissionMatrix()
	}
	editorRole := fresh.CompanyRole
	if !domain.IsCompanyAdmin(editorRole) && s.projectRoleLocked(projectID, fresh.ID) == domain.ProjectRoleOwner {
		editorRole = domain.CompanyRoleAdmin
	}
	next, err := mergePermissionMatrix(current, version, changes, editorRole)
	if err != nil {
		return PermissionMatrix{}, err
	}
	if s.permissionMatrices == nil {
		s.permissionMatrices = map[int64]PermissionMatrix{}
	}
	s.permissionMatrices[projectID] = next
	return clonePermissionMatrix(next), nil
}
func (s *MySQLCLIStore) PermissionMatrix(projectID int64) (PermissionMatrix, error) {
	rows, err := s.queryRows(fmt.Sprintf("SELECT version, grants_json FROM project_permission_matrices WHERE project_id=%d", projectID))
	if err != nil {
		return PermissionMatrix{}, err
	}
	result := defaultPermissionMatrix()
	if len(rows) == 0 {
		return result, nil
	}
	_, err = fmt.Sscan(rows[0]["version"], &result.Version)
	if err != nil {
		return PermissionMatrix{}, err
	}
	err = json.Unmarshal([]byte(rows[0]["grants_json"]), &result.Grants)
	applyPermissionDefaults(&result)
	return result, err
}
func (s *MySQLCLIStore) SavePermissionMatrix(projectID, version int64, changes map[string]map[string]bool, actor domain.User) (PermissionMatrix, error) {
	fresh, ok := s.UserByID(actor.ID)
	if !ok || fresh.Status != "active" || !s.CanViewProject(fresh, projectID) {
		return PermissionMatrix{}, ErrUnauthorized
	}
	current, err := s.PermissionMatrix(projectID)
	if err != nil {
		return PermissionMatrix{}, err
	}
	editorRole := fresh.CompanyRole
	if !domain.IsCompanyAdmin(editorRole) && s.projectRole(projectID, fresh.ID) == domain.ProjectRoleOwner {
		editorRole = domain.CompanyRoleAdmin
	}
	next, err := mergePermissionMatrix(current, version, changes, editorRole)
	if err != nil {
		return PermissionMatrix{}, err
	}
	raw, _ := json.Marshal(next.Grants)
	defaults, _ := json.Marshal(defaultPermissionMatrix().Grants)
	sql := strings.Join([]string{"START TRANSACTION", fmt.Sprintf("INSERT IGNORE INTO project_permission_matrices(project_id,version,grants_json) VALUES(%d,1,%s)", projectID, sqlString(string(defaults))), fmt.Sprintf("UPDATE project_permission_matrices SET grants_json=%s,version=version+1,updated_by=%d WHERE project_id=%d AND version=%d AND EXISTS(SELECT 1 FROM users WHERE id=%d AND status='active' AND deleted_at IS NULL AND company_role=%s AND (company_role IN ('admin','super_admin') OR EXISTS(SELECT 1 FROM project_members WHERE project_id=%d AND user_id=%d AND role='owner')))", sqlString(string(raw)), actor.ID, projectID, version, actor.ID, sqlString(fresh.CompanyRole), projectID, actor.ID), "SELECT ROW_COUNT() AS changed", "COMMIT"}, "; ") + ";"
	rows, err := s.queryRows(sql)
	if err != nil {
		return PermissionMatrix{}, err
	}
	if len(rows) == 0 || rows[0]["changed"] != "1" {
		return PermissionMatrix{}, ErrVersionConflict
	}
	return next, nil
}
