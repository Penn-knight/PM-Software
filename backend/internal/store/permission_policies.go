package store

// PermissionPolicies describes existing contextual checks, not assignable grants.
// Keep these explanations aligned with the store/API guards named below.
var PermissionPolicies = []map[string]string{
	// Project creation uses company privileges; membership management uses CanManageProject.
	{"code": "policy:project-create", "module": "project", "name": "创建项目", "description": "仅企业管理员可创建项目。此项使用企业级权限，不随项目权限勾选变化。"},
	{"code": "policy:project-members", "module": "project", "name": "管理项目成员、模块及版本", "description": "由当前项目的权限配置决定可操作角色。"},
	{"code": "policy:project-view", "module": "project", "name": "查看项目及报表", "description": "须具备当前项目访问权限：企业管理员或已加入项目的账号。分享链接不会额外授予访问权限。"},
	// work_item_deadline_permissions.go adds object-level checks to ordinary editing.
	{"code": "policy:deadline", "module": "field", "name": "修改任务与缺陷日期", "description": "仅企业管理员、当前项目拥有者、该条记录的创建者或负责人可修改；仍须通过项目访问及对应字段编辑校验。"},
	// List deletion checks ownership and the corresponding create permission.
	{"code": "policy:task-list-delete", "module": "task", "name": "删除任务清单", "description": "须为该清单拥有者，并具备创建任务权限。"},
	{"code": "policy:bug-list-delete", "module": "bug", "name": "删除缺陷清单", "description": "须为该清单拥有者，并具备提交缺陷权限。"},
	// DeleteBug uses canUpdateWorkItem rather than a configurable bug:update grant.
	{"code": "policy:bug-delete", "module": "bug", "name": "删除缺陷", "description": "企业管理员、当前项目拥有者或该缺陷负责人可操作。"},
	// CanManageTestCases distinguishes project testers from company project_admin.
	{"code": "policy:testcase-manage", "module": "testcase", "name": "创建、导入、生成、评审及管理用例库", "description": "企业管理员，或在当前项目中担任拥有者、测试人员的账号可操作。分配与执行另受对应权限和用例状态限制。"},
	{"code": "policy:testcase-delete", "module": "testcase", "name": "删除用例库用例", "description": "仅由当前项目的权限配置决定可操作角色。"},
	// projectDocuments and ManageDocument retain their existing permission checks.
	{"code": "policy:document-upload", "module": "document", "name": "在文档根目录新建和上传", "description": "在根目录新建和上传还需要创建任务权限。在已有文件夹内上传和替换文件使用相应资源的编辑权限。"},
	{"code": "policy:document-manage", "module": "document", "name": "重命名及删除文档", "description": "创建者拥有全部权限。其他成员需获得文件或所在文件夹的管理权限才能重命名，删除需要单独授权。"},
	{"code": "policy:account-manage", "module": "admin", "name": "管理账号及企业邀请", "description": "仅企业管理员可操作；超级管理员账号仅本人可修改且不可删除，也不能删除当前登录账号。"},
	{"code": "policy:calendar", "module": "admin", "name": "修改工作日历", "description": "仅企业管理员可操作。"},
}

// PermissionPolicyStates describes the fixed rules for the five displayed roles.
// Conditional rules cannot be represented as unconditional grants: ownership,
// assignment and project tester membership are checked for each operation.
func PermissionPolicyStates(matrix PermissionMatrix) map[string]map[string]string {
	result := map[string]map[string]string{}
	for _, policy := range PermissionPolicies {
		states := map[string]string{}
		for _, role := range []string{"super_admin", "admin", "project_admin", "member", "guest"} {
			elevated := role == "super_admin" || role == "admin"
			state := "denied"
			switch policy["code"] {
			case "policy:project-create", "policy:account-manage", "policy:calendar":
				if role == "super_admin" {
					state = "granted"
				}
			case "policy:project-members", "policy:testcase-delete":
				if elevated {
					state = "granted"
				}
			case "policy:project-view":
				state = "granted"
			case "policy:deadline":
				if matrix.Grants[role]["field:update"] {
					state = "conditional"
					if elevated {
						state = "granted"
					}
				}
			case "policy:task-list-delete", "policy:bug-list-delete":
				code := "task:create"
				if policy["code"] == "policy:bug-list-delete" {
					code = "bug:create"
				}
				if matrix.Grants[role][code] {
					state = "conditional"
				}
			case "policy:document-manage":
				state = "conditional"
			case "policy:bug-delete":
				state = "conditional"
				if elevated {
					state = "granted"
				}
			case "policy:testcase-manage":
				state = "conditional"
				if elevated {
					state = "granted"
				}
			case "policy:document-upload":
				if matrix.Grants[role]["task:create"] {
					state = "conditional"
					if elevated {
						state = "granted"
					}
				}
			}
			if enabled, configurable := matrix.Grants[role][policy["code"]]; configurable && policy["code"] != "policy:document-manage" {
				if enabled {
					state = "granted"
				} else {
					state = "denied"
				}
			}
			states[role] = state
		}
		result[policy["code"]] = states
	}
	return result
}
