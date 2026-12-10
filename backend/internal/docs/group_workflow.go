package docs

func groupWorkflowOpenAPIOperations() map[string]any {
	edge := map[string]any{"type": "object", "required": []string{"from", "to"}, "properties": map[string]any{
		"from": map[string]any{"type": "integer", "minimum": 1}, "to": map[string]any{"type": "integer", "minimum": 1},
	}}
	blocked := map[string]any{"type": "array", "maxItems": 10000, "items": edge, "description": "禁止流转的分组 ID 对。必须属于同一子清单，未列出的流转默认允许。"}
	workflow := map[string]any{"type": "object", "required": []string{"version", "blocked"}, "properties": map[string]any{"version": map[string]any{"type": "integer", "minimum": 1}, "blocked": blocked}}
	response := func(manage bool) map[string]any {
		properties := map[string]any{"workflow": workflow}
		if manage {
			properties["can_manage"] = map[string]any{"type": "boolean"}
			for _, target := range []string{"task", "bug"} {
				id := map[string]any{"type": "integer"}
				fields := map[string]any{"id": id, "project_id": id, "name": map[string]any{"type": "string"}}
				properties[target+"_lists"] = map[string]any{"type": "array", "items": map[string]any{"type": "object", "properties": fields}}
				properties[target+"_groups"] = map[string]any{"type": "array", "items": map[string]any{"type": "object", "properties": map[string]any{
					"id": id, "project_id": id, "name": fields["name"], target + "_list_id": id,
				}}}
			}
		}
		return map[string]any{"description": "流转规则", "content": map[string]any{"application/json": map[string]any{"schema": map[string]any{"type": "object", "properties": properties}}}}
	}
	return map[string]any{
		"parameters": []map[string]any{
			{"name": "project_id", "in": "path", "required": true, "schema": map[string]any{"type": "integer", "minimum": 1}},
			{"name": "target", "in": "path", "required": true, "schema": map[string]any{"type": "string", "enum": []string{"task", "bug"}}},
		},
		"get": map[string]any{"tags": []string{"Projects"}, "operationId": "getGroupWorkflow", "summary": "读取清单分组流转规则及配置权限",
			"parameters": []map[string]any{{"name": "include", "in": "query", "schema": map[string]any{"type": "string", "enum": []string{"matrix"}}, "description": "matrix 同时返回当前目标的清单与分组，供流转矩阵展示。"}},
			"responses":  map[string]any{"200": response(true), "401": map[string]any{"description": "未登录"}, "403": map[string]any{"description": "无项目访问权限"}}},
		"patch": map[string]any{"tags": []string{"Projects"}, "operationId": "updateGroupWorkflow", "summary": "企业管理员、项目拥有者保存流转规则", "requestBody": map[string]any{"required": true, "content": map[string]any{"application/json": map[string]any{"schema": map[string]any{"type": "object", "required": []string{"expected_version", "blocked"}, "properties": map[string]any{"expected_version": map[string]any{"type": "integer", "minimum": 1}, "blocked": blocked}}}}}, "responses": map[string]any{"200": response(false), "400": map[string]any{"description": "规则无效"}, "401": map[string]any{"description": "未登录"}, "403": map[string]any{"description": "无配置权限"}, "409": map[string]any{"description": "规则已被更新，需重新读取后保存"}}},
	}
}
