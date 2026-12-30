// Package docs provides OpenAPI 3.0 specification for the project management API.
package docs

// OpenAPISpec returns the OpenAPI 3.0 JSON specification.
func OpenAPISpec() map[string]any {
	return map[string]any{
		"openapi": "3.0.3",
		"info": map[string]any{
			"title":       "项目管理系统 API",
			"description": "公司内部多项目研发与测试管理系统 REST API",
			"version":     "2.0.0",
			"contact": map[string]any{
				"name":  "PM Tool Team",
				"email": "dev@example.local",
			},
		},
		"servers": []map[string]any{
			{"url": "http://localhost:8080", "description": "本地开发环境"},
			{"url": "/api/v1", "description": "生产环境"},
		},
		"tags": []map[string]any{
			{"name": "Auth", "description": "认证与授权"},
			{"name": "Users", "description": "用户管理"},
			{"name": "Projects", "description": "项目管理"},
			{"name": "Tasks", "description": "任务管理"},
			{"name": "Bugs", "description": "缺陷管理"},
			{"name": "TestCases", "description": "测试用例管理"},
			{"name": "TestRuns", "description": "测试执行管理"},
			{"name": "AI", "description": "AI 用例生成"},
			{"name": "Notifications", "description": "通知中心"},
			{"name": "Dashboard", "description": "工作台与报表"},
			{"name": "Search", "description": "全局搜索"},
			{"name": "Attachments", "description": "附件管理"},
			{"name": "Health", "description": "健康检查"},
		},
		"components": map[string]any{
			"securitySchemes": map[string]any{
				"bearerAuth": map[string]any{
					"type":         "http",
					"scheme":       "bearer",
					"bearerFormat": "JWT",
				},
			},
			"schemas": buildSchemas(),
		},
		"security": []map[string]any{
			{"bearerAuth": []string{}},
		},
		"paths": buildPaths(),
	}
}

func adminWorkCalendarOpenAPIOperations() map[string]any {
	yearParameter := []map[string]any{{"name": "year", "in": "path", "required": true, "schema": map[string]any{"type": "integer", "minimum": 1900, "maximum": 9999}}}
	responses := func(ref string) map[string]any {
		return map[string]any{
			"200": map[string]any{"description": "work calendar result", "content": map[string]any{"application/json": map[string]any{"schema": map[string]any{"$ref": ref}}}},
			"400": map[string]any{"description": "invalid work calendar input"},
			"401": map[string]any{"description": "unauthenticated"},
			"403": map[string]any{"description": "administrator role required"},
			"500": map[string]any{"description": "work calendar unavailable"},
		}
	}
	mutationResponse := "#/components/schemas/WorkCalendarDay"
	return map[string]any{
		"get":    map[string]any{"tags": []string{"Admin"}, "operationId": "listAdminWorkCalendarYear", "parameters": yearParameter, "responses": responses("#/components/schemas/WorkCalendarYearResponse")},
		"put":    map[string]any{"tags": []string{"Admin"}, "operationId": "setAdminWorkCalendarOverride", "parameters": yearParameter, "requestBody": map[string]any{"required": true, "content": map[string]any{"application/json": map[string]any{"schema": map[string]any{"$ref": "#/components/schemas/WorkCalendarOverrideInput"}}}}, "responses": responses(mutationResponse)},
		"delete": map[string]any{"tags": []string{"Admin"}, "operationId": "clearAdminWorkCalendarOverride", "parameters": yearParameter, "requestBody": map[string]any{"required": true, "content": map[string]any{"application/json": map[string]any{"schema": map[string]any{"$ref": "#/components/schemas/WorkCalendarClearInput"}}}}, "responses": responses(mutationResponse)},
	}
}

func buildSchemas() map[string]any {
	return map[string]any{
		"ProjectFieldOption": map[string]any{
			"type":                 "object",
			"additionalProperties": false,
			"required":             []string{"id", "label", "color", "position", "active", "built_in"},
			"properties": map[string]any{
				"id":       map[string]any{"type": "string"},
				"label":    map[string]any{"type": "string"},
				"color":    map[string]any{"type": "string", "enum": []string{"red", "orange", "yellow", "green", "teal", "blue", "indigo", "purple", "pink", "gray"}},
				"position": map[string]any{"type": "integer"},
				"active":   map[string]any{"type": "boolean"},
				"semantic": map[string]any{"type": "string", "enum": []string{"todo", "in_progress", "done"}},
				"built_in": map[string]any{"type": "boolean"},
			},
		},
		"UpdateProjectFieldOption": map[string]any{
			"type":                 "object",
			"additionalProperties": false,
			"required":             []string{"id", "label", "color", "position", "active"},
			"properties": map[string]any{
				"id":       map[string]any{"type": "string"},
				"label":    map[string]any{"type": "string"},
				"color":    map[string]any{"type": "string", "enum": []string{"red", "orange", "yellow", "green", "teal", "blue", "indigo", "purple", "pink", "gray"}},
				"position": map[string]any{"type": "integer"},
				"active":   map[string]any{"type": "boolean"},
				"semantic": map[string]any{"type": "string", "enum": []string{"todo", "in_progress", "done"}},
				"built_in": map[string]any{"type": "boolean", "description": "Existing built-in options may echo this server-managed flag; new custom options may omit it."},
			},
		},
		"ProjectFieldConfiguration": map[string]any{
			"type":                 "object",
			"additionalProperties": false,
			"required":             []string{"project_id", "target", "field_key", "field_type", "version", "options"},
			"properties": map[string]any{
				"project_id": map[string]any{"type": "integer", "format": "int64"},
				"target":     map[string]any{"type": "string", "enum": []string{"task", "bug"}},
				"field_key":  map[string]any{"type": "string"},
				"field_type": map[string]any{"type": "string", "enum": []string{"single-select", "multi-select", "boolean"}},
				"version":    map[string]any{"type": "integer", "format": "int64"},
				"options":    map[string]any{"type": "array", "items": map[string]any{"$ref": "#/components/schemas/ProjectFieldOption"}},
				"updated_by": map[string]any{"type": "integer", "format": "int64"},
				"created_at": map[string]any{"type": "string", "format": "date-time"},
				"updated_at": map[string]any{"type": "string", "format": "date-time"},
			},
		},
		"ProjectFieldConfigurationListEnvelope": map[string]any{
			"type":                 "object",
			"additionalProperties": false,
			"required":             []string{"field_configurations"},
			"properties": map[string]any{
				"field_configurations": map[string]any{"type": "array", "items": map[string]any{"$ref": "#/components/schemas/ProjectFieldConfiguration"}},
			},
		},
		"UpdateProjectFieldConfigurationRequest": map[string]any{
			"type":                 "object",
			"additionalProperties": false,
			"required":             []string{"expected_version", "options"},
			"properties": map[string]any{
				"expected_version": map[string]any{"type": "integer", "format": "int64", "minimum": 0},
				"options":          map[string]any{"type": "array", "items": map[string]any{"$ref": "#/components/schemas/UpdateProjectFieldOption"}},
			},
		},
		"LoginRequest": map[string]any{
			"type":     "object",
			"required": []string{"username", "password"},
			"properties": map[string]any{
				"username": map[string]any{"type": "string", "example": "alice"},
				"password": map[string]any{"type": "string", "example": "alice123"},
			},
		},
		"ChangeMyPasswordRequest": map[string]any{
			"type":     "object",
			"required": []string{"old_password", "new_password"},
			"properties": map[string]any{
				"old_password": map[string]any{"type": "string", "format": "password", "writeOnly": true, "minLength": 1, "description": "当前密码"},
				"new_password": map[string]any{"type": "string", "format": "password", "writeOnly": true, "minLength": 1, "description": "去除首尾空白后须非空，且与当前密码不同。"},
			},
		},
		"Task": map[string]any{
			"type": "object",
			"properties": map[string]any{
				"id":          map[string]any{"type": "integer", "format": "int64"},
				"project_id":  map[string]any{"type": "integer", "format": "int64"},
				"title":       map[string]any{"type": "string"},
				"description": map[string]any{"type": "string"},
				"type":        map[string]any{"type": "string", "enum": []string{"requirement", "development", "testing", "documentation", "deployment", "other"}},
				"status":      workItemStatusSchema([]string{"new", "todo", "assigned", "in_progress", "blocked", "fixed", "review", "verified", "done", "closed", "reopened", "rejected", "deferred", "cancelled"}),
				"priority":    map[string]any{"type": "string", "enum": []string{"P0", "P1", "P2", "P3", "P4"}},
				"assignee_id": map[string]any{"type": "integer", "format": "int64"},
				"due_date":    map[string]any{"type": "string", "format": "date"},
				"progress":    map[string]any{"type": "integer", "minimum": 0, "maximum": 100},
			},
		},
		"DateSetting": map[string]any{
			"type":       "object",
			"properties": dateSettingProperties(false),
		},
		"DateSettingInput": map[string]any{
			"type":       "object",
			"properties": dateSettingProperties(true),
		},
		"DateSettingError": map[string]any{
			"type":     "object",
			"required": []string{"error", "message"},
			"properties": map[string]any{
				"error":   map[string]any{"type": "string"},
				"message": map[string]any{"type": "string", "description": "面向用户的中文错误说明"},
			},
		},
		"DateReminderCard":                     map[string]any{"type": "object", "required": []string{"delivery_id", "claim_token", "project_id", "entity_type", "entity_id", "field_key", "title", "due_at", "remind_at", "navigation_target"}, "properties": map[string]any{"delivery_id": map[string]any{"type": "integer", "format": "int64"}, "claim_token": map[string]any{"type": "string"}, "project_id": map[string]any{"type": "integer", "format": "int64", "minimum": 1}, "entity_type": map[string]any{"type": "string", "enum": []string{"task", "project_version", "worklog"}}, "entity_id": map[string]any{"type": "integer", "format": "int64"}, "field_key": map[string]any{"type": "string"}, "title": map[string]any{"type": "string"}, "due_at": map[string]any{"type": "string", "format": "date-time"}, "remind_at": map[string]any{"type": "string", "format": "date-time"}, "navigation_target": map[string]any{"type": "string"}}},
		"DateReminderPendingResponse":          map[string]any{"type": "object", "required": []string{"date_reminders"}, "properties": map[string]any{"date_reminders": map[string]any{"type": "array", "items": map[string]any{"$ref": "#/components/schemas/DateReminderCard"}}}},
		"DateReminderAckRequest":               map[string]any{"type": "object", "additionalProperties": false, "required": []string{"delivery_id", "claim_token"}, "properties": map[string]any{"delivery_id": map[string]any{"type": "integer", "format": "int64"}, "claim_token": map[string]any{"type": "string", "minLength": 1}}},
		"DateReminderAckResponse":              map[string]any{"type": "object", "required": []string{"delivery_id", "status", "displayed_at", "cleanup_at"}, "properties": map[string]any{"delivery_id": map[string]any{"type": "integer", "format": "int64"}, "status": map[string]any{"type": "string", "enum": []string{"displayed"}}, "displayed_at": map[string]any{"type": "string", "format": "date-time"}, "cleanup_at": map[string]any{"type": "string", "format": "date-time"}}},
		"TaskCustomFieldDefinition":            taskCustomFieldDefinitionSchema(false, false),
		"CreateTaskCustomFieldDefinitionInput": taskCustomFieldDefinitionSchema(true, true),
		"UpdateTaskCustomFieldDefinitionInput": taskCustomFieldDefinitionSchema(true, false),
		"WorkCalendarDay": map[string]any{"type": "object", "required": []string{"date", "kind", "source", "year", "admin_override"}, "properties": map[string]any{
			"date": map[string]any{"type": "string", "format": "date"}, "kind": map[string]any{"type": "string", "enum": []string{"holiday", "workday"}}, "official_kind": map[string]any{"type": "string", "enum": []string{"holiday", "workday"}}, "override_kind": map[string]any{"type": "string", "enum": []string{"holiday", "workday"}}, "source": map[string]any{"type": "string", "enum": []string{"official", "admin"}}, "source_ref": map[string]any{"type": "string", "format": "uri"}, "year": map[string]any{"type": "integer", "minimum": 1900, "maximum": 9999}, "admin_override": map[string]any{"type": "boolean"}, "updated_by": map[string]any{"type": "integer", "format": "int64"}, "updated_at": map[string]any{"type": "string", "format": "date-time"},
		}},
		"WorkCalendarYearResponse":  map[string]any{"type": "object", "required": []string{"year", "days"}, "properties": map[string]any{"year": map[string]any{"type": "integer"}, "days": map[string]any{"type": "array", "items": map[string]any{"$ref": "#/components/schemas/WorkCalendarDay"}}}},
		"WorkCalendarOverrideInput": map[string]any{"type": "object", "additionalProperties": false, "required": []string{"date", "kind"}, "properties": map[string]any{"date": map[string]any{"type": "string", "format": "date"}, "kind": map[string]any{"type": "string", "enum": []string{"holiday", "workday"}}}},
		"WorkCalendarClearInput":    map[string]any{"type": "object", "additionalProperties": false, "required": []string{"date"}, "properties": map[string]any{"date": map[string]any{"type": "string", "format": "date"}}},
		"Attachment": map[string]any{
			"type": "object",
			"properties": map[string]any{
				"id":           map[string]any{"type": "integer", "format": "int64"},
				"project_id":   map[string]any{"type": "integer", "format": "int64"},
				"target_type":  map[string]any{"type": "string"},
				"target_id":    map[string]any{"type": "integer", "format": "int64"},
				"comment_id":   map[string]any{"type": "integer", "format": "int64"},
				"file_name":    map[string]any{"type": "string"},
				"file_size":    map[string]any{"type": "integer", "format": "int64"},
				"content_type": map[string]any{"type": "string"},
				"storage_key":  map[string]any{"type": "string"},
				"uploaded_by":  map[string]any{"type": "integer", "format": "int64"},
				"created_at":   map[string]any{"type": "string", "format": "date-time"},
			},
		},
		"CreateBugRequest": bugRequestSchema(),
		"UpdateBugRequest": bugRequestSchema(),
		"Bug": map[string]any{
			"type": "object",
			"properties": map[string]any{
				"id":              map[string]any{"type": "integer", "format": "int64"},
				"bug_code":        map[string]any{"type": "string"},
				"project_id":      map[string]any{"type": "integer", "format": "int64"},
				"title":           map[string]any{"type": "string"},
				"type":            bugTypeSchema(),
				"is_reproducible": map[string]any{"type": "boolean"},
				"platforms":       bugPlatformsSchema(),
				"attachments":     map[string]any{"type": "array", "items": map[string]any{"$ref": "#/components/schemas/Attachment"}},
				"severity":        map[string]any{"type": "string", "enum": []string{"blocker", "critical", "major", "minor", "suggestion"}},
				"priority":        map[string]any{"type": "string", "enum": []string{"P0", "P1", "P2", "P3"}},
				"status":          workItemStatusSchema([]string{"new", "assigned", "in_progress", "fixed", "ready_for_test", "verified", "closed", "reopened", "rejected", "deferred"}),
				"assignee_id":     map[string]any{"type": "integer", "format": "int64"},
				"reproduce_steps": map[string]any{"type": "string"},
				"expected_result": map[string]any{"type": "string"},
				"actual_result":   map[string]any{"type": "string"},
				"reopen_count":    map[string]any{"type": "integer"},
			},
		},
		"TestCase": map[string]any{
			"type": "object",
			"properties": map[string]any{
				"id":               map[string]any{"type": "integer", "format": "int64"},
				"case_code":        map[string]any{"type": "string"},
				"project_id":       map[string]any{"type": "integer", "format": "int64"},
				"title":            map[string]any{"type": "string"},
				"priority":         map[string]any{"type": "string", "enum": []string{"P0", "P1", "P2", "P3"}},
				"case_type":        map[string]any{"type": "string", "enum": []string{"functional", "api", "ui", "performance", "security", "compatibility", "other"}},
				"status":           map[string]any{"type": "string", "enum": []string{"draft", "pending_review", "approved", "rejected", "in_library", "deprecated", "execution_pending", "execution_completed"}},
				"source_case_id":   map[string]any{"type": "integer", "format": "int64", "description": "执行副本对应的原始用例 ID；原始用例为 0"},
				"assigned_by":      map[string]any{"type": "integer", "format": "int64"},
				"execution_result": map[string]any{"type": "string", "enum": []string{"", "passed", "failed"}},
				"actual_result":    map[string]any{"type": "string"},
				"completed_at":     map[string]any{"type": "string", "format": "date-time", "nullable": true},
				"source":           map[string]any{"type": "string", "enum": []string{"manual", "ai", "import"}},
			},
		},
		"Error": map[string]any{
			"type": "object",
			"properties": map[string]any{
				"error": map[string]any{"type": "string"},
			},
		},
	}
}

func workItemStatusSchema(known []string) map[string]any {
	return map[string]any{
		"type":        "string",
		"description": "清单分组对应的状态。标准分组使用兼容状态码，自定义分组使用 group:<分组ID>；分组必须属于该工作项所在项目及子清单。",
		"anyOf": []map[string]any{
			{"type": "string", "enum": known},
			{"type": "string", "pattern": `^group:[1-9][0-9]*$`},
		},
	}
}

func bugRequestSchema() map[string]any {
	return map[string]any{
		"type":     "object",
		"required": []string{"title"},
		"properties": map[string]any{
			"module_id":            map[string]any{"type": "integer", "format": "int64"},
			"found_version_id":     map[string]any{"type": "integer", "format": "int64"},
			"fixed_version_id":     map[string]any{"type": "integer", "format": "int64"},
			"related_task_id":      map[string]any{"type": "integer", "format": "int64"},
			"related_test_case_id": map[string]any{"type": "integer", "format": "int64"},
			"title":                map[string]any{"type": "string", "minLength": 1},
			"description":          map[string]any{"type": "string"},
			"type":                 bugTypeSchema(),
			"is_reproducible":      map[string]any{"type": "boolean"},
			"platforms":            bugPlatformsSchema(),
			"severity":             map[string]any{"type": "string", "enum": []string{"blocker", "critical", "major", "minor", "suggestion"}},
			"priority":             map[string]any{"type": "string", "enum": []string{"P0", "P1", "P2", "P3"}},
			"assignee_id":          map[string]any{"type": "integer", "format": "int64"},
			"reproduce_steps":      map[string]any{"type": "string"},
			"expected_result":      map[string]any{"type": "string"},
			"actual_result":        map[string]any{"type": "string"},
		},
	}
}

func bugTypeSchema() map[string]any {
	return map[string]any{"type": "string", "enum": []string{"功能", "界面", "性能", "安全", "兼容", "协议", "弱网", "接口", "SDK"}}
}

func bugPlatformsSchema() map[string]any {
	return map[string]any{"type": "array", "items": map[string]any{"type": "string", "enum": []string{"iOS", "Android", "PC"}}}
}

func bugListResponseSchema() map[string]any {
	return map[string]any{
		"type":     "object",
		"required": []string{"bugs"},
		"properties": map[string]any{
			"bugs": map[string]any{"type": "array", "items": map[string]any{"$ref": "#/components/schemas/Bug"}},
		},
	}
}

func bugResponseSchema() map[string]any {
	return map[string]any{
		"type":     "object",
		"required": []string{"bug"},
		"properties": map[string]any{
			"bug": map[string]any{"$ref": "#/components/schemas/Bug"},
		},
	}
}

func bugDetailResponseSchema() map[string]any {
	return map[string]any{
		"type":     "object",
		"required": []string{"bug", "related_task", "related_test_case", "comments", "attachments"},
		"properties": map[string]any{
			"bug":               map[string]any{"$ref": "#/components/schemas/Bug"},
			"related_task":      map[string]any{"nullable": true, "allOf": []map[string]any{{"$ref": "#/components/schemas/Task"}}},
			"related_test_case": map[string]any{"nullable": true, "allOf": []map[string]any{{"$ref": "#/components/schemas/TestCase"}}},
			"comments":          map[string]any{"type": "array", "items": map[string]any{"type": "object"}},
			"attachments":       map[string]any{"type": "array", "items": map[string]any{"$ref": "#/components/schemas/Attachment"}},
		},
	}
}

func bugJSONResponse(description string, schema map[string]any) map[string]any {
	return map[string]any{"description": description, "content": map[string]any{"application/json": map[string]any{"schema": schema}}}
}

func bugErrorResponse(description string) map[string]any {
	return bugJSONResponse(description, map[string]any{"$ref": "#/components/schemas/Error"})
}

func projectFieldConfigurationCollectionOpenAPIOperations() map[string]any {
	return map[string]any{
		"get": map[string]any{
			"tags":        []string{"Projects"},
			"summary":     "列出项目字段配置",
			"operationId": "listProjectFieldConfigurations",
			"parameters":  []map[string]any{projectFieldConfigurationPathParameter("project_id", "integer", nil)},
			"responses": projectFieldConfigurationResponses(map[string]any{
				"200": projectFieldConfigurationJSONResponse("项目字段配置列表", map[string]any{"$ref": "#/components/schemas/ProjectFieldConfigurationListEnvelope"}),
			}),
		},
	}
}

func projectFieldConfigurationItemOpenAPIOperations() map[string]any {
	parameters := []map[string]any{
		projectFieldConfigurationPathParameter("project_id", "integer", nil),
		projectFieldConfigurationPathParameter("target", "string", []string{"task", "bug"}),
		projectFieldConfigurationPathParameter("field_key", "string", nil),
	}
	conflictSchema := map[string]any{
		"type":                 "object",
		"additionalProperties": false,
		"required":             []string{"error", "field_configuration"},
		"properties": map[string]any{
			"error":               map[string]any{"type": "string", "enum": []string{"version conflict"}},
			"field_configuration": map[string]any{"$ref": "#/components/schemas/ProjectFieldConfiguration"},
		},
	}
	return map[string]any{
		"patch": map[string]any{
			"tags":        []string{"Projects"},
			"summary":     "更新项目字段配置",
			"operationId": "updateProjectFieldConfiguration",
			"parameters":  parameters,
			"requestBody": map[string]any{
				"required": true,
				"content": map[string]any{
					"application/json": map[string]any{"schema": map[string]any{"$ref": "#/components/schemas/UpdateProjectFieldConfigurationRequest"}},
				},
			},
			"responses": projectFieldConfigurationResponses(map[string]any{
				"200": projectFieldConfigurationJSONResponse("更新后的项目字段配置", map[string]any{
					"type":                 "object",
					"additionalProperties": false,
					"required":             []string{"field_configuration"},
					"properties": map[string]any{
						"field_configuration": map[string]any{"$ref": "#/components/schemas/ProjectFieldConfiguration"},
					},
				}),
				"409": projectFieldConfigurationJSONResponse("字段配置版本冲突", conflictSchema),
			}),
		},
	}
}

func projectFieldConfigurationPathParameter(name, typ string, enum []string) map[string]any {
	schema := map[string]any{"type": typ}
	if typ == "integer" {
		schema["format"] = "int64"
	}
	if enum != nil {
		schema["enum"] = enum
	}
	return map[string]any{"name": name, "in": "path", "required": true, "schema": schema}
}

func projectFieldConfigurationResponses(success map[string]any) map[string]any {
	for status, description := range map[string]string{
		"400": "请求路径或正文无效",
		"401": "需要认证",
		"403": "没有项目字段配置权限",
		"404": "项目不存在",
		"405": "请求方法不支持",
	} {
		success[status] = projectFieldConfigurationJSONResponse(description, map[string]any{"$ref": "#/components/schemas/Error"})
	}
	return success
}

func projectFieldConfigurationJSONResponse(description string, schema map[string]any) map[string]any {
	return map[string]any{
		"description": description,
		"content": map[string]any{
			"application/json": map[string]any{"schema": schema},
		},
	}
}

func changeMyPasswordOperation() map[string]any {
	jsonContent := func(schema map[string]any) map[string]any {
		return map[string]any{"application/json": map[string]any{"schema": schema}}
	}
	errorContent := jsonContent(map[string]any{"$ref": "#/components/schemas/Error"})
	return map[string]any{
		"tags":        []string{"Auth"},
		"summary":     "修改当前账号密码",
		"operationId": "changeMyPassword",
		"requestBody": map[string]any{
			"required": true,
			"content":  jsonContent(map[string]any{"$ref": "#/components/schemas/ChangeMyPasswordRequest"}),
		},
		"responses": map[string]any{
			"200": map[string]any{"description": "密码已更新", "content": jsonContent(map[string]any{
				"type": "object", "required": []string{"updated"},
				"properties": map[string]any{"updated": map[string]any{"type": "boolean", "enum": []bool{true}}},
			})},
			"400": map[string]any{"description": "改密输入校验失败", "content": jsonContent(map[string]any{
				"type": "object", "required": []string{"code", "error"},
				"properties": map[string]any{
					"code":  map[string]any{"type": "string", "enum": []string{"incorrect_old_password", "password_unchanged", "new_password_required", "invalid_password_request"}},
					"error": map[string]any{"type": "string", "description": "可直接展示的中文提示"},
				},
				"example": map[string]string{"code": "incorrect_old_password", "error": "旧密码不正确"},
			})},
			"401": map[string]any{"description": "需要有效的登录凭证", "content": errorContent},
			"500": map[string]any{"description": "密码更新失败", "content": errorContent},
			"503": map[string]any{"description": "当前用户信息暂时无法读取", "content": errorContent},
		},
	}
}

func buildPaths() map[string]any {
	return map[string]any{
		"/api/v1/projects/{project_id}/group-workflow/{target}":                   groupWorkflowOpenAPIOperations(),
		"/api/v1/projects/{projectId}/activity-changes":                           activityChangesOpenAPIOperations(),
		"/api/v1/projects/{project_id}/field-configurations":                      projectFieldConfigurationCollectionOpenAPIOperations(),
		"/api/v1/projects/{project_id}/field-configurations/{target}/{field_key}": projectFieldConfigurationItemOpenAPIOperations(),
		"/api/v1/admin/work-calendar/{year}":                                      adminWorkCalendarOpenAPIOperations(),
		"/api/v1/date-reminders/pending":                                          map[string]any{"get": map[string]any{"tags": []string{"Notifications"}, "operationId": "claimDateReminders", "parameters": []map[string]any{{"name": "limit", "in": "query", "required": false, "schema": map[string]any{"type": "integer", "minimum": 1, "maximum": 3, "default": 3}}}, "responses": map[string]any{"200": map[string]any{"description": "待显示提醒卡片", "content": map[string]any{"application/json": map[string]any{"schema": map[string]any{"$ref": "#/components/schemas/DateReminderPendingResponse"}}}}, "400": map[string]any{"description": "数量参数无效"}, "401": map[string]any{"description": "未认证"}, "500": map[string]any{"description": "提醒服务不可用"}}}},
		"/api/v1/date-reminders/ack":                                              map[string]any{"post": map[string]any{"tags": []string{"Notifications"}, "operationId": "ackDateReminder", "requestBody": map[string]any{"required": true, "content": map[string]any{"application/json": map[string]any{"schema": map[string]any{"$ref": "#/components/schemas/DateReminderAckRequest"}}}}, "responses": map[string]any{"200": map[string]any{"description": "提醒已显示", "content": map[string]any{"application/json": map[string]any{"schema": map[string]any{"$ref": "#/components/schemas/DateReminderAckResponse"}}}}, "400": map[string]any{"description": "确认参数无效"}, "401": map[string]any{"description": "未认证"}, "409": map[string]any{"description": "领取令牌失效"}, "500": map[string]any{"description": "提醒服务不可用"}}}},
		"/api/v1/date-settings/{entity_type}/{entity_id}/{field_key}": map[string]any{
			"get": dateSettingOperation("getDateSetting", false),
			"put": dateSettingOperation("putDateSetting", true),
		},
		"/api/v1/health": map[string]any{
			"get": map[string]any{
				"tags":        []string{"Health"},
				"summary":     "健康检查",
				"operationId": "health",
				"security":    []map[string]any{},
				"responses": map[string]any{
					"200": map[string]any{"description": "服务状态"},
				},
			},
		},
		"/api/v1/auth/login": map[string]any{
			"post": map[string]any{
				"tags":        []string{"Auth"},
				"summary":     "用户登录",
				"operationId": "login",
				"security":    []map[string]any{},
				"requestBody": map[string]any{
					"required": true,
					"content": map[string]any{
						"application/json": map[string]any{
							"schema": map[string]any{"$ref": "#/components/schemas/LoginRequest"},
						},
					},
				},
				"responses": map[string]any{
					"200": map[string]any{"description": "登录成功，返回 token 和用户信息"},
					"401": map[string]any{"description": "用户名或密码错误"},
				},
			},
		},
		"/api/v1/auth/refresh": map[string]any{
			"post": map[string]any{
				"tags":        []string{"Auth"},
				"summary":     "刷新 Token",
				"operationId": "refreshToken",
				"description": "登录会话初始有效 24 小时。仅前台用户操作传 X-Session-Activity: 1。在到期前最后 30 分钟内操作，原到期时间顺延 30 分钟，可重复续期。已到期须重新登录。",
				"parameters":  []any{map[string]any{"name": "X-Session-Activity", "in": "header", "schema": map[string]any{"type": "string", "enum": []string{"1"}}}},
				"responses": map[string]any{
					"200": map[string]any{"description": "Token 刷新成功"},
				},
			},
		},
		"/api/v1/auth/me": map[string]any{
			"get": map[string]any{
				"tags":        []string{"Auth"},
				"summary":     "获取当前用户信息",
				"operationId": "me",
				"responses": map[string]any{
					"200": map[string]any{"description": "当前用户信息"},
				},
			},
		},
		"/api/v1/auth/me/password": map[string]any{"patch": changeMyPasswordOperation()},
		"/api/v1/users": map[string]any{
			"get": map[string]any{
				"tags":        []string{"Users"},
				"summary":     "用户列表",
				"operationId": "listUsers",
				"responses":   map[string]any{"200": map[string]any{"description": "用户列表"}},
			},
			"post": map[string]any{
				"tags":        []string{"Users"},
				"summary":     "创建用户（管理员）",
				"operationId": "createUser",
				"responses":   map[string]any{"201": map[string]any{"description": "用户创建成功"}},
			},
		},
		"/api/v1/projects": map[string]any{
			"get": map[string]any{
				"tags":        []string{"Projects"},
				"summary":     "项目列表",
				"operationId": "listProjects",
				"responses":   map[string]any{"200": map[string]any{"description": "项目列表"}},
			},
			"post": map[string]any{
				"tags":        []string{"Projects"},
				"summary":     "创建项目（管理员）",
				"operationId": "createProject",
				"responses":   map[string]any{"201": map[string]any{"description": "项目创建成功"}},
			},
		},
		"/api/v1/projects/{projectId}": map[string]any{
			"get": map[string]any{
				"tags":        []string{"Projects"},
				"summary":     "项目详情",
				"operationId": "getProject",
				"parameters":  []map[string]any{{"name": "projectId", "in": "path", "required": true, "schema": map[string]any{"type": "integer"}}},
				"responses":   map[string]any{"200": map[string]any{"description": "项目详情"}},
			},
		},
		"/api/v1/projects/{projectId}/task-custom-fields": map[string]any{
			"get":  taskCustomFieldDefinitionOperation("listTaskCustomFieldDefinitions", "列出任务自定义字段定义", false, false),
			"post": taskCustomFieldDefinitionOperation("createTaskCustomFieldDefinition", "创建任务自定义字段定义", true, true),
		},
		"/api/v1/projects/{projectId}/task-custom-fields/{fieldId}": map[string]any{
			"patch": taskCustomFieldDefinitionOperation("updateTaskCustomFieldDefinition", "更新任务自定义字段定义", true, false),
		},
		"/api/v1/projects/{projectId}/tasks": map[string]any{
			"get": map[string]any{
				"tags":        []string{"Tasks"},
				"summary":     "任务列表",
				"operationId": "listTasks",
				"parameters": []map[string]any{
					{"name": "projectId", "in": "path", "required": true, "schema": map[string]any{"type": "integer"}},
					{"name": "status", "in": "query", "schema": map[string]any{"type": "string"}},
					{"name": "priority", "in": "query", "schema": map[string]any{"type": "string"}},
					{"name": "assignee_id", "in": "query", "schema": map[string]any{"type": "integer"}},
					{"name": "q", "in": "query", "description": "关键词搜索", "schema": map[string]any{"type": "string"}},
				},
				"responses": map[string]any{"200": map[string]any{"description": "任务列表"}},
			},
			"post": map[string]any{
				"tags":        []string{"Tasks"},
				"summary":     "创建任务",
				"operationId": "createTask",
				"parameters":  []map[string]any{{"name": "projectId", "in": "path", "required": true, "schema": map[string]any{"type": "integer"}}},
				"responses":   map[string]any{"201": map[string]any{"description": "任务创建成功"}},
			},
		},
		"/api/v1/tasks/{taskId}": map[string]any{
			"get": map[string]any{
				"tags":        []string{"Tasks"},
				"summary":     "任务详情",
				"operationId": "getTask",
				"parameters":  []map[string]any{{"name": "taskId", "in": "path", "required": true, "schema": map[string]any{"type": "integer"}}},
				"responses":   map[string]any{"200": map[string]any{"description": "任务详情（含关联用例、缺陷、评论、附件）"}},
			},
		},
		"/api/v1/tasks/{taskId}/comments": map[string]any{
			"post": map[string]any{
				"tags":        []string{"Tasks"},
				"summary":     "创建任务评论",
				"operationId": "createTaskComment",
				"parameters":  []map[string]any{{"name": "taskId", "in": "path", "required": true, "schema": map[string]any{"type": "integer"}}},
				"requestBody": map[string]any{"required": true, "content": map[string]any{
					"application/json":    map[string]any{"schema": map[string]any{"type": "object", "required": []string{"content"}, "properties": map[string]any{"content": map[string]any{"type": "string", "minLength": 1}}}},
					"multipart/form-data": map[string]any{"schema": map[string]any{"type": "object", "properties": map[string]any{"content": map[string]any{"type": "string"}, "attachments": map[string]any{"type": "array", "items": map[string]any{"type": "string", "format": "binary"}}}}},
				}},
				"responses": map[string]any{
					"201": map[string]any{"description": "任务评论创建成功"},
					"400": map[string]any{"description": "评论内容或附件无效"},
					"401": map[string]any{"description": "需要认证"},
					"403": map[string]any{"description": "没有评论该任务的权限"},
					"404": map[string]any{"description": "任务不存在"},
				},
			},
		},
		"/api/v1/tasks/{taskId}/assign": map[string]any{
			"post": taskFlowOp("指派任务", "assignTask"),
		},
		"/api/v1/tasks/{taskId}/start": map[string]any{
			"post": taskFlowOp("开始执行", "startTask"),
		},
		"/api/v1/tasks/{taskId}/block": map[string]any{
			"post": taskFlowOp("标记阻塞", "blockTask"),
		},
		"/api/v1/tasks/{taskId}/unblock": map[string]any{
			"post": taskFlowOp("解除阻塞", "unblockTask"),
		},
		"/api/v1/tasks/{taskId}/submit-review": map[string]any{
			"post": taskFlowOp("提交验收", "submitReviewTask"),
		},
		"/api/v1/tasks/{taskId}/complete": map[string]any{
			"post": taskFlowOp("完成任务", "completeTask"),
		},
		"/api/v1/tasks/{taskId}/close": map[string]any{
			"post": taskFlowOp("关闭任务", "closeTask"),
		},
		"/api/v1/tasks/{taskId}/cancel": map[string]any{
			"post": taskFlowOp("取消任务", "cancelTask"),
		},
		"/api/v1/projects/{projectId}/tasks/board": map[string]any{
			"get": map[string]any{
				"tags":        []string{"Tasks"},
				"summary":     "任务看板",
				"operationId": "taskBoard",
				"parameters":  []map[string]any{{"name": "projectId", "in": "path", "required": true, "schema": map[string]any{"type": "integer"}}},
				"responses":   map[string]any{"200": map[string]any{"description": "看板列数据"}},
			},
		},
		"/api/v1/projects/{projectId}/bugs": map[string]any{
			"get": map[string]any{
				"tags":        []string{"Bugs"},
				"summary":     "缺陷列表",
				"operationId": "listBugs",
				"parameters": []map[string]any{
					{"name": "projectId", "in": "path", "required": true, "schema": map[string]any{"type": "integer"}},
					{"name": "status", "in": "query", "schema": map[string]any{"type": "string"}},
					{"name": "severity", "in": "query", "schema": map[string]any{"type": "string"}},
					{"name": "q", "in": "query", "schema": map[string]any{"type": "string"}},
				},
				"responses": map[string]any{
					"200": bugJSONResponse("缺陷列表", bugListResponseSchema()),
					"400": bugErrorResponse("项目 ID 无效"),
					"401": bugErrorResponse("需要认证"),
					"403": bugErrorResponse("没有查看项目缺陷的权限"),
				},
			},
			"post": map[string]any{
				"tags":        []string{"Bugs"},
				"summary":     "提交缺陷",
				"operationId": "createBug",
				"parameters":  []map[string]any{{"name": "projectId", "in": "path", "required": true, "schema": map[string]any{"type": "integer"}}},
				"requestBody": map[string]any{"required": true, "content": map[string]any{"application/json": map[string]any{"schema": map[string]any{"$ref": "#/components/schemas/CreateBugRequest"}}}},
				"responses": map[string]any{
					"201": bugJSONResponse("缺陷创建成功", bugResponseSchema()),
					"400": bugErrorResponse("缺陷字段无效"),
					"401": bugErrorResponse("需要认证"),
					"403": bugErrorResponse("没有创建项目缺陷的权限"),
					"500": bugErrorResponse("缺陷服务暂时不可用"),
				},
			},
		},
		"/api/v1/bugs/{bugId}": map[string]any{
			"get": map[string]any{
				"tags":        []string{"Bugs"},
				"summary":     "缺陷详情",
				"operationId": "getBug",
				"parameters":  []map[string]any{{"name": "bugId", "in": "path", "required": true, "schema": map[string]any{"type": "integer"}}},
				"responses": map[string]any{
					"200": bugJSONResponse("缺陷详情", bugDetailResponseSchema()),
					"400": bugErrorResponse("缺陷 ID 无效"),
					"401": bugErrorResponse("需要认证"),
					"403": bugErrorResponse("没有查看该缺陷的权限"),
					"404": bugErrorResponse("缺陷不存在"),
				},
			},
			"patch": map[string]any{
				"tags":        []string{"Bugs"},
				"summary":     "更新缺陷",
				"operationId": "updateBug",
				"parameters":  []map[string]any{{"name": "bugId", "in": "path", "required": true, "schema": map[string]any{"type": "integer"}}},
				"requestBody": map[string]any{"required": true, "content": map[string]any{"application/json": map[string]any{"schema": map[string]any{"$ref": "#/components/schemas/UpdateBugRequest"}}}},
				"responses": map[string]any{
					"200": bugJSONResponse("缺陷更新成功", bugResponseSchema()),
					"400": bugErrorResponse("缺陷字段无效"),
					"401": bugErrorResponse("需要认证"),
					"403": bugErrorResponse("没有更新该缺陷的权限"),
					"404": bugErrorResponse("缺陷不存在"),
					"500": bugErrorResponse("缺陷服务暂时不可用"),
				},
			},
			"delete": map[string]any{
				"tags":        []string{"Bugs"},
				"summary":     "删除缺陷",
				"operationId": "deleteBug",
				"parameters":  []map[string]any{{"name": "bugId", "in": "path", "required": true, "schema": map[string]any{"type": "integer"}}},
				"responses": map[string]any{
					"200": bugJSONResponse("缺陷删除成功", bugResponseSchema()),
					"401": bugErrorResponse("需要认证"),
					"403": bugErrorResponse("没有删除该缺陷的权限"),
					"404": bugErrorResponse("缺陷不存在"),
					"500": bugErrorResponse("缺陷服务暂时不可用"),
				},
			},
		},
		"/api/v1/bugs/{bugId}/fix": map[string]any{
			"post": bugFlowOp("修复完成", "fixBug"),
		},
		"/api/v1/bugs/{bugId}/verify": map[string]any{
			"post": bugFlowOp("验证缺陷", "verifyBug"),
		},
		"/api/v1/bugs/{bugId}/reopen": map[string]any{
			"post": bugFlowOp("重新激活", "reopenBug"),
		},
		"/api/v1/bugs/{bugId}/reject": map[string]any{
			"post": bugFlowOp("驳回缺陷", "rejectBug"),
		},
		"/api/v1/bugs/{bugId}/defer": map[string]any{
			"post": bugFlowOp("延期处理", "deferBug"),
		},
		"/api/v1/projects/{projectId}/test-cases": map[string]any{
			"get": map[string]any{
				"tags":        []string{"TestCases"},
				"summary":     "用例列表",
				"operationId": "listTestCases",
				"parameters":  []map[string]any{{"name": "projectId", "in": "path", "required": true, "schema": map[string]any{"type": "integer"}}},
				"responses":   map[string]any{"200": map[string]any{"description": "用例列表"}},
			},
			"post": map[string]any{
				"tags":        []string{"TestCases"},
				"summary":     "创建用例",
				"operationId": "createTestCase",
				"parameters":  []map[string]any{{"name": "projectId", "in": "path", "required": true, "schema": map[string]any{"type": "integer"}}},
				"responses":   map[string]any{"201": map[string]any{"description": "用例创建成功"}},
			},
		},
		"/api/v1/test-cases/{caseId}/assign": map[string]any{
			"post": map[string]any{
				"tags": []string{"TestCases"}, "summary": "分配用例；已入库用例生成独立执行副本", "operationId": "assignTestCase",
				"parameters":  []map[string]any{{"name": "caseId", "in": "path", "required": true, "schema": map[string]any{"type": "integer"}}},
				"requestBody": map[string]any{"required": true, "content": map[string]any{"application/json": map[string]any{"schema": map[string]any{"type": "object", "required": []string{"assignee_id"}, "properties": map[string]any{"assignee_id": map[string]any{"type": "integer"}}}}}},
				"responses":   map[string]any{"200": map[string]any{"description": "返回分配后的 test_case 与独立的 steps"}},
			},
		},
		"/api/v1/test-cases/{caseId}/complete": map[string]any{
			"post": map[string]any{
				"tags": []string{"TestCases"}, "summary": "由执行者完成执行副本，保留原始用例", "operationId": "completeTestCaseExecution",
				"parameters":  []map[string]any{{"name": "caseId", "in": "path", "required": true, "schema": map[string]any{"type": "integer"}}},
				"requestBody": map[string]any{"required": true, "content": map[string]any{"application/json": map[string]any{"schema": map[string]any{"type": "object", "required": []string{"result"}, "properties": map[string]any{"result": map[string]any{"type": "string", "enum": []string{"passed", "failed"}}, "actual_result": map[string]any{"type": "string"}}}}}},
				"responses":   map[string]any{"200": map[string]any{"description": "返回已完成的 test_case"}, "403": map[string]any{"description": "仅当前执行者可提交"}, "400": map[string]any{"description": "用例不是待执行副本或结果无效"}},
			},
		},
		"/api/v1/test-cases/{caseId}/review": map[string]any{
			"post": map[string]any{
				"tags":        []string{"TestCases"},
				"summary":     "审核用例",
				"operationId": "reviewTestCase",
				"parameters":  []map[string]any{{"name": "caseId", "in": "path", "required": true, "schema": map[string]any{"type": "integer"}}},
				"responses":   map[string]any{"200": map[string]any{"description": "审核结果"}},
			},
		},
		"/api/v1/projects/{projectId}/test-cases/delete": map[string]any{
			"post": map[string]any{
				"tags": []string{"TestCases"}, "summary": "批量删除用例库用例，整批原子更新且可安全重试", "operationId": "deleteLibraryTestCases",
				"parameters":  []map[string]any{{"name": "projectId", "in": "path", "required": true, "schema": map[string]any{"type": "integer"}}},
				"requestBody": map[string]any{"required": true, "content": map[string]any{"application/json": map[string]any{"schema": map[string]any{"type": "object", "required": []string{"ids"}, "properties": map[string]any{"ids": map[string]any{"type": "array", "minItems": 1, "maxItems": 10000, "uniqueItems": true, "items": map[string]any{"type": "integer"}}}}}}},
				"responses":   map[string]any{"200": map[string]any{"description": "返回 test_cases 数组"}, "403": map[string]any{"description": "需要企业管理员或当前项目拥有者权限"}, "400": map[string]any{"description": "参数或用例状态无效，整批未删除"}, "404": map[string]any{"description": "用例不属于当前项目或不存在，整批未删除"}},
			},
		},
		"/api/v1/projects/{projectId}/test-cases/complete": map[string]any{
			"post": map[string]any{
				"tags": []string{"TestCases"}, "summary": "批量完成本人负责的执行用例", "operationId": "completeTestCases",
				"parameters": []map[string]any{{"name": "projectId", "in": "path", "required": true, "schema": map[string]any{"type": "integer"}}},
				"requestBody": map[string]any{"required": true, "content": map[string]any{"application/json": map[string]any{"schema": map[string]any{"type": "object", "required": []string{"items"}, "properties": map[string]any{
					"items": map[string]any{"type": "array", "minItems": 1, "maxItems": 10000, "items": map[string]any{"type": "object", "required": []string{"id", "result"}, "properties": map[string]any{
						"id": map[string]any{"type": "integer", "minimum": 1}, "result": map[string]any{"type": "string", "enum": []string{"passed", "failed"}},
					}}},
					"actual_result": map[string]any{"type": "string"},
				}}}}},
				"responses": map[string]any{"200": map[string]any{"description": "completed 数组按输入顺序返回成功的 id 和 completed_at，另返回共用的 actual_result。相同提交可重试。未返回的编号未完成本次提交。"}, "400": map[string]any{"description": "参数无效或编号重复，整批未写入"}, "403": map[string]any{"description": "没有执行权限"}},
			},
		},
		"/api/v1/projects/{projectId}/test-cases/assign": map[string]any{
			"post": map[string]any{
				"tags": []string{"TestCases"}, "summary": "整批分配用例，每次成功提交均创建新的执行副本", "operationId": "assignTestCases",
				"parameters": []map[string]any{{"name": "projectId", "in": "path", "required": true, "schema": map[string]any{"type": "integer"}}},
				"requestBody": map[string]any{"required": true, "content": map[string]any{"application/json": map[string]any{"schema": map[string]any{"type": "object", "required": []string{"ids", "assignee_id"}, "properties": map[string]any{
					"ids":         map[string]any{"type": "array", "minItems": 1, "maxItems": 10000, "uniqueItems": true, "items": map[string]any{"type": "integer", "minimum": 1}},
					"assignee_id": map[string]any{"type": "integer", "minimum": 1},
				}}}}},
				"responses": map[string]any{"200": map[string]any{"description": "按请求顺序返回 test_cases 和对应的 steps 二维数组"}, "400": map[string]any{"description": "用例或参数无效，整批未分配"}, "403": map[string]any{"description": "没有分配权限或负责人不可用"}},
			},
		},
		"/api/v1/projects/{projectId}/test-cases/move": map[string]any{
			"post": map[string]any{
				"tags": []string{"TestCases"}, "summary": "批量移动用例，每批原子更新且重复提交不重复流转", "operationId": "moveTestCases",
				"parameters":  []map[string]any{{"name": "projectId", "in": "path", "required": true, "schema": map[string]any{"type": "integer"}}},
				"requestBody": map[string]any{"required": true, "content": map[string]any{"application/json": map[string]any{"schema": map[string]any{"type": "object", "required": []string{"ids", "destination"}, "properties": map[string]any{"ids": map[string]any{"type": "array", "minItems": 1, "maxItems": 1000, "uniqueItems": true, "items": map[string]any{"type": "integer"}}, "destination": map[string]any{"type": "string", "enum": []string{"pending_review", "rejected", "in_library"}}}}}}},
				"responses":   map[string]any{"200": map[string]any{"description": "返回 test_cases 数组"}, "403": map[string]any{"description": "需要项目用例管理权限"}, "400": map[string]any{"description": "参数或流转状态无效，整批未移动"}},
			},
		},
		"/api/v1/projects/{projectId}/test-cases/import.csv": map[string]any{
			"post": map[string]any{
				"tags": []string{"TestCases"}, "summary": "批量导入用例及步骤，可直接进入待评审", "operationId": "importTestCasesCSV",
				"parameters":  []map[string]any{{"name": "projectId", "in": "path", "required": true, "schema": map[string]any{"type": "integer"}}},
				"requestBody": map[string]any{"required": true, "content": map[string]any{"multipart/form-data": map[string]any{"schema": map[string]any{"type": "object", "required": []string{"file"}, "properties": map[string]any{"file": map[string]any{"type": "string", "format": "binary"}, "submit_review": map[string]any{"type": "boolean", "default": false}}}}}},
				"responses":   map[string]any{"201": map[string]any{"description": "返回 imported_count、test_cases 及对应 steps"}, "403": map[string]any{"description": "需要项目用例管理权限"}, "400": map[string]any{"description": "导入文件或内容无效"}},
			},
		},
		"/api/v1/test-cases/{caseId}/submit-review": map[string]any{
			"post": map[string]any{
				"tags":        []string{"TestCases"},
				"summary":     "提交审核",
				"operationId": "submitReviewTestCase",
				"parameters":  []map[string]any{{"name": "caseId", "in": "path", "required": true, "schema": map[string]any{"type": "integer"}}},
				"responses":   map[string]any{"200": map[string]any{"description": "已提交审核"}},
			},
		},
		"/api/v1/test-cases/{caseId}/add-to-library": map[string]any{
			"post": map[string]any{
				"tags":        []string{"TestCases"},
				"summary":     "用例入库",
				"operationId": "addToLibrary",
				"parameters":  []map[string]any{{"name": "caseId", "in": "path", "required": true, "schema": map[string]any{"type": "integer"}}},
				"responses":   map[string]any{"200": map[string]any{"description": "已入库"}},
			},
		},
		"/api/v1/projects/{projectId}/ai/test-cases/generate": map[string]any{
			"post": map[string]any{
				"tags":        []string{"AI"},
				"summary":     "AI 生成测试用例",
				"operationId": "aiGenerateTestCases",
				"parameters":  []map[string]any{{"name": "projectId", "in": "path", "required": true, "schema": map[string]any{"type": "integer"}}},
				"responses":   map[string]any{"200": map[string]any{"description": "生成任务已创建"}},
			},
		},
		"/api/v1/ai/jobs/{jobId}": map[string]any{
			"get": map[string]any{
				"tags":        []string{"AI"},
				"summary":     "AI 任务状态",
				"operationId": "getAIJob",
				"parameters":  []map[string]any{{"name": "jobId", "in": "path", "required": true, "schema": map[string]any{"type": "integer"}}},
				"responses":   map[string]any{"200": map[string]any{"description": "任务状态"}},
			},
		},
		"/api/v1/projects/{projectId}/test-runs": map[string]any{
			"get": map[string]any{
				"tags":        []string{"TestRuns"},
				"summary":     "测试批次列表",
				"operationId": "listTestRuns",
				"parameters":  []map[string]any{{"name": "projectId", "in": "path", "required": true, "schema": map[string]any{"type": "integer"}}},
				"responses":   map[string]any{"200": map[string]any{"description": "测试批次列表"}},
			},
			"post": map[string]any{
				"tags":        []string{"TestRuns"},
				"summary":     "创建测试批次",
				"operationId": "createTestRun",
				"parameters":  []map[string]any{{"name": "projectId", "in": "path", "required": true, "schema": map[string]any{"type": "integer"}}},
				"responses":   map[string]any{"201": map[string]any{"description": "测试批次创建成功"}},
			},
		},
		"/api/v1/test-run-results/{resultId}/create-bug": map[string]any{
			"post": map[string]any{
				"tags":        []string{"TestRuns"},
				"summary":     "失败用例转缺陷",
				"operationId": "createBugFromResult",
				"parameters":  []map[string]any{{"name": "resultId", "in": "path", "required": true, "schema": map[string]any{"type": "integer"}}},
				"responses":   map[string]any{"201": map[string]any{"description": "缺陷已创建"}},
			},
		},
		"/api/v1/projects/{projectId}/stats": map[string]any{
			"get": map[string]any{
				"tags":        []string{"Dashboard"},
				"summary":     "项目统计",
				"operationId": "projectStats",
				"parameters":  []map[string]any{{"name": "projectId", "in": "path", "required": true, "schema": map[string]any{"type": "integer"}}},
				"responses":   map[string]any{"200": map[string]any{"description": "统计数据"}},
			},
		},
		"/api/v1/dashboard/my-work": map[string]any{
			"get": map[string]any{
				"tags":        []string{"Dashboard"},
				"summary":     "个人工作台",
				"operationId": "myWork",
				"parameters": []map[string]any{
					{"name": "project_id", "in": "query", "schema": map[string]any{"type": "integer"}, "description": "指定可见项目，省略时汇总全部可见项目。"},
					{"name": "view", "in": "query", "schema": map[string]any{"type": "string", "enum": []string{"todo"}}, "description": "指定单个项目时可用 todo，仅返回待办列表、关联清单分组和计数，省略详情、动态和通知。"},
				},
				"responses": map[string]any{
					"200": map[string]any{"description": "我的任务、缺陷、待验证缺陷、用例、通知及关联清单分组。task_groups 和 bug_groups 仅返回对应项目、清单的分组 ID、名称及所属项目和清单 ID。"},
				},
			},
		},
		"/api/v1/notifications": map[string]any{
			"get": map[string]any{
				"tags":        []string{"Notifications"},
				"summary":     "通知列表",
				"operationId": "listNotifications",
				"responses":   map[string]any{"200": map[string]any{"description": "通知列表及未读数"}},
			},
		},
		"/api/v1/notifications/read-all": map[string]any{
			"post": map[string]any{
				"tags":        []string{"Notifications"},
				"summary":     "全部标为已读",
				"operationId": "markAllRead",
				"responses":   map[string]any{"200": map[string]any{"description": "已标记"}},
			},
		},
		"/api/v1/search": map[string]any{
			"get": map[string]any{
				"tags":        []string{"Search"},
				"summary":     "全局搜索",
				"operationId": "search",
				"parameters":  []map[string]any{{"name": "q", "in": "query", "required": true, "schema": map[string]any{"type": "string"}}},
				"responses":   map[string]any{"200": map[string]any{"description": "搜索结果"}},
			},
		},
		"/api/v1/attachments/{attachmentId}": map[string]any{
			"delete": map[string]any{
				"tags":        []string{"Tasks"},
				"summary":     "删除任务附件",
				"operationId": "deleteTaskAttachment",
				"parameters":  []map[string]any{{"name": "attachmentId", "in": "path", "required": true, "schema": map[string]any{"type": "integer"}}},
				"responses": map[string]any{
					"204": map[string]any{"description": "任务附件删除成功"},
					"400": map[string]any{"description": "附件 ID 无效", "content": map[string]any{"application/json": map[string]any{"schema": map[string]any{"$ref": "#/components/schemas/Error"}}}},
					"401": map[string]any{"description": "需要认证", "content": map[string]any{"application/json": map[string]any{"schema": map[string]any{"$ref": "#/components/schemas/Error"}}}},
					"403": map[string]any{"description": "没有删除该附件的权限", "content": map[string]any{"application/json": map[string]any{"schema": map[string]any{"$ref": "#/components/schemas/Error"}}}},
					"404": map[string]any{"description": "附件不存在", "content": map[string]any{"application/json": map[string]any{"schema": map[string]any{"$ref": "#/components/schemas/Error"}}}},
					"500": map[string]any{"description": "删除任务附件失败", "content": map[string]any{"application/json": map[string]any{"schema": map[string]any{"$ref": "#/components/schemas/Error"}}}},
				},
			},
		},
		"/api/v1/attachments/{id}/download": map[string]any{
			"get": map[string]any{
				"tags":        []string{"Attachments"},
				"summary":     "下载附件",
				"operationId": "downloadAttachment",
				"parameters":  []map[string]any{{"name": "id", "in": "path", "required": true, "schema": map[string]any{"type": "integer"}}},
				"responses":   map[string]any{"200": map[string]any{"description": "附件文件"}},
			},
		},
	}
}

func dateSettingProperties(input bool) map[string]any {
	properties := map[string]any{
		"entity_type": map[string]any{"type": "string", "enum": []string{"task", "project_version", "worklog"}, "description": "task includes parent tasks and subtasks"},
		"entity_id":   map[string]any{"type": "integer", "format": "int64", "minimum": 1},
		"field_key":   map[string]any{"type": "string", "enum": []string{"start_date", "due_date", "release_date", "work_date"}},
		"start_at":    dateSettingTimeSchema(),
		"end_at":      dateSettingTimeSchema(),
		"remind_at":   dateSettingTimeSchema(),
		"version":     map[string]any{"type": "integer", "format": "int64", "minimum": 0},
	}
	if !input {
		properties["id"] = map[string]any{"type": "integer", "format": "int64"}
		properties["set_by"] = map[string]any{"type": "integer", "format": "int64"}
		properties["timezone"] = map[string]any{"type": "string", "enum": []string{"Asia/Shanghai"}, "description": "China Standard Time"}
		properties["created_at"] = map[string]any{"type": "string", "format": "date-time"}
		properties["updated_at"] = map[string]any{"type": "string", "format": "date-time"}
	}
	return properties
}

func dateSettingTimeSchema() map[string]any {
	return map[string]any{"oneOf": []map[string]any{
		{"type": "string", "format": "date-time"},
		{"type": "string", "pattern": `^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$`, "description": "Asia/Shanghai local minute"},
		{"type": "string", "enum": []string{""}, "description": "Clears the value"},
		{"type": "null", "description": "Clears the value"},
	}}
}

func dateSettingOperation(operationID string, put bool) map[string]any {
	commonErrorResponse := func(description string) map[string]any {
		return map[string]any{"description": description, "content": map[string]any{"application/json": map[string]any{"schema": map[string]any{"$ref": "#/components/schemas/Error"}}}}
	}
	errorResponse := func(description string, codes ...string) map[string]any {
		return map[string]any{
			"description": description,
			"content": map[string]any{"application/json": map[string]any{"schema": map[string]any{
				"allOf": []map[string]any{
					{"$ref": "#/components/schemas/DateSettingError"},
					{"type": "object", "properties": map[string]any{"error": map[string]any{"type": "string", "enum": codes}}},
				},
			}}},
		}
	}
	responses := map[string]any{
		"200": map[string]any{"description": "Date setting", "content": map[string]any{"application/json": map[string]any{"schema": map[string]any{"type": "object", "properties": map[string]any{"date_setting": map[string]any{"$ref": "#/components/schemas/DateSetting"}}}}}},
		"400": errorResponse("Invalid date setting/path/range/reminder", "date_setting_invalid", "date_range_invalid", "reminder_in_past"),
		"401": commonErrorResponse("Authentication required"),
		"403": errorResponse("Forbidden", "forbidden"),
		"404": commonErrorResponse("Entity not found"),
		"500": errorResponse("Date setting service unavailable", "internal_error"),
	}
	operation := map[string]any{
		"tags": []string{"Tasks"}, "summary": "Read or write a global date setting", "operationId": operationID,
		"parameters": []map[string]any{
			{"name": "entity_type", "in": "path", "required": true, "schema": map[string]any{"type": "string", "enum": []string{"task", "project_version", "worklog"}}},
			{"name": "entity_id", "in": "path", "required": true, "schema": map[string]any{"type": "integer", "format": "int64", "minimum": 1}},
			{"name": "field_key", "in": "path", "required": true, "schema": map[string]any{"type": "string", "enum": []string{"start_date", "due_date", "release_date", "work_date"}}},
		},
		"responses": responses,
	}
	if put {
		responses["409"] = errorResponse("Optimistic version conflict", "date_setting_conflict")
		operation["requestBody"] = map[string]any{"required": true, "content": map[string]any{"application/json": map[string]any{"schema": map[string]any{"$ref": "#/components/schemas/DateSettingInput"}}}}
	}
	return operation
}

func taskCustomFieldDefinitionSchema(input bool, create bool) map[string]any {
	properties := map[string]any{
		"description": map[string]any{"type": "string", "maxLength": 2000},
		"title":       map[string]any{"type": "string", "minLength": 1, "maxLength": 255},
		"field_type":  map[string]any{"type": "string", "enum": []string{"single-select", "multi-select", "person", "number", "date", "text", "multiline", "radio", "checkbox"}},
		"options":     map[string]any{"type": "array", "maxItems": 100, "items": map[string]any{"type": "string", "minLength": 1, "maxLength": 128}, "description": "Required and non-empty for single-select, multi-select, radio and checkbox; otherwise must be empty"},
	}
	required := []string{"title", "field_type"}
	if create {
		properties["field_id"] = map[string]any{"type": "string", "minLength": 1, "maxLength": 128, "pattern": `^[a-z0-9][a-z0-9._-]{0,127}$`}
		required = append(required, "field_id")
	}
	if !input {
		properties["id"] = map[string]any{"type": "integer", "format": "int64"}
		properties["project_id"] = map[string]any{"type": "integer", "format": "int64"}
		properties["field_id"] = map[string]any{"type": "string", "maxLength": 128, "pattern": `^[a-z0-9][a-z0-9._-]{0,127}$`}
		properties["created_by"] = map[string]any{"type": "integer", "format": "int64"}
		properties["created_at"] = map[string]any{"type": "string", "format": "date-time"}
		properties["updated_at"] = map[string]any{"type": "string", "format": "date-time"}
		required = []string{"id", "project_id", "field_id", "title", "field_type", "options", "created_by", "created_at", "updated_at"}
	}
	return map[string]any{"type": "object", "required": required, "additionalProperties": false, "properties": properties}
}

func taskCustomFieldDefinitionOperation(operationID, summary string, mutation bool, create bool) map[string]any {
	parameters := []map[string]any{{"name": "projectId", "in": "path", "required": true, "schema": map[string]any{"type": "integer", "format": "int64", "minimum": 1}}}
	if mutation && !create {
		parameters = append(parameters, map[string]any{"name": "fieldId", "in": "path", "required": true, "schema": map[string]any{"type": "string", "minLength": 1}})
	}
	definitionEnvelope := map[string]any{"type": "object", "required": []string{"task_custom_field"}, "properties": map[string]any{"task_custom_field": map[string]any{"$ref": "#/components/schemas/TaskCustomFieldDefinition"}}}
	listEnvelope := map[string]any{"type": "object", "required": []string{"task_custom_fields"}, "properties": map[string]any{"task_custom_fields": map[string]any{"type": "array", "items": map[string]any{"$ref": "#/components/schemas/TaskCustomFieldDefinition"}}}}
	successContent := func(description string, schema map[string]any) map[string]any {
		return map[string]any{"description": description, "content": map[string]any{"application/json": map[string]any{"schema": schema}}}
	}
	responses := map[string]any{
		"200": successContent("Definitions", listEnvelope),
		"400": map[string]any{"description": "Invalid field definition"},
		"401": map[string]any{"description": "Authentication required"},
		"403": map[string]any{"description": "Project membership or owner/admin role required"},
		"404": map[string]any{"description": "Project or field definition not found"},
	}
	operation := map[string]any{"tags": []string{"Tasks"}, "summary": summary, "operationId": operationID, "parameters": parameters, "responses": responses}
	if mutation {
		schema := "UpdateTaskCustomFieldDefinitionInput"
		responses["200"] = successContent("Updated definition", definitionEnvelope)
		responses["409"] = map[string]any{"description": "Duplicate project field id"}
		if create {
			schema = "CreateTaskCustomFieldDefinitionInput"
			delete(responses, "200")
			responses["201"] = successContent("Created definition", definitionEnvelope)
		}
		operation["requestBody"] = map[string]any{"required": true, "content": map[string]any{"application/json": map[string]any{"schema": map[string]any{"$ref": "#/components/schemas/" + schema}}}}
	}
	return operation
}

func taskFlowOp(summary, opID string) map[string]any {
	return map[string]any{
		"tags":        []string{"Tasks"},
		"summary":     summary,
		"operationId": opID,
		"parameters":  []map[string]any{{"name": "taskId", "in": "path", "required": true, "schema": map[string]any{"type": "integer"}}},
		"responses": map[string]any{
			"200": map[string]any{"description": "操作成功"},
			"400": map[string]any{"description": "状态流转非法"},
		},
	}
}

func bugFlowOp(summary, opID string) map[string]any {
	return map[string]any{
		"tags":        []string{"Bugs"},
		"summary":     summary,
		"operationId": opID,
		"parameters":  []map[string]any{{"name": "bugId", "in": "path", "required": true, "schema": map[string]any{"type": "integer"}}},
		"responses": map[string]any{
			"200": map[string]any{"description": "操作成功"},
			"400": map[string]any{"description": "状态流转非法"},
		},
	}
}
