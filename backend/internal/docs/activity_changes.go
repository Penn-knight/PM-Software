package docs

func activityChangesOpenAPIOperations() map[string]any {
	return map[string]any{"get": map[string]any{
		"tags": []string{"Projects"}, "operationId": "waitForProjectActivityChanges",
		"summary":     "等待当前项目任务或缺陷动态变化",
		"description": "不传 after_id 时立即返回最新位置；传入后最多等待 25 秒。当前服务实例成功写入后立即检查对应模块。超时返回当前最新位置，客户端应继续等待。需要有效登录及项目访问权限，响应不缓存。",
		"parameters": []map[string]any{
			{"name": "projectId", "in": "path", "required": true, "schema": map[string]any{"type": "integer", "minimum": 1}},
			{"name": "kind", "in": "query", "required": true, "schema": map[string]any{"type": "string", "enum": []string{"task", "bug"}}},
			{"name": "after_id", "in": "query", "required": false, "schema": map[string]any{"type": "integer", "format": "int64", "minimum": 0}},
		},
		"responses": map[string]any{
			"200": map[string]any{"description": "动态最新位置", "content": map[string]any{"application/json": map[string]any{"schema": map[string]any{
				"type": "object", "required": []string{"latest_id"}, "properties": map[string]any{"latest_id": map[string]any{"type": "integer", "format": "int64", "minimum": 0}},
			}}}},
			"400": map[string]any{"description": "模块或位置参数无效"},
			"401": map[string]any{"description": "未认证"},
			"403": map[string]any{"description": "无项目访问权限"},
			"500": map[string]any{"description": "动态暂时无法读取"},
		},
	}}
}
