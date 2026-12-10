package app_test

import (
	"net/http"
	"testing"

	"project-management-system/backend/internal/app"
)

func TestProjectFieldValueHTTPConfiguredValues(t *testing.T) {
	server := app.NewTestServer()
	token := login(t, server, "alice", "alice123")
	base := "/api/v1/projects/1/field-configurations"

	taskPriority := addHTTPFieldOption(t, server, token, base, "task", "priority", "HTTP task priority")
	bugSeverity := addHTTPFieldOption(t, server, token, base, "bug", "severity", "HTTP bug severity")
	taskStatus := "in_progress"
	bugStatus := "in_progress"

	task := postJSON(t, server, "/api/v1/projects/1/tasks", map[string]any{"title": "configured task", "priority": taskPriority}, token)["task"].(map[string]any)
	if task["priority"] != taskPriority {
		t.Fatalf("task priority = %v", task["priority"])
	}
	taskID := int(task["id"].(float64))
	task = patchJSON(t, server, "/api/v1/tasks/"+itoa(taskID)+"/status", map[string]any{"status": taskStatus}, token)["task"].(map[string]any)
	if task["status"] != taskStatus || task["completed_at"] != nil || task["closed_at"] != nil {
		t.Fatalf("task status response = %#v", task)
	}

	bug := postJSON(t, server, "/api/v1/projects/1/bugs", map[string]any{"title": "configured bug", "severity": bugSeverity, "priority": "P2"}, token)["bug"].(map[string]any)
	_, reproducibleIsBool := bug["is_reproducible"].(bool)
	if bug["severity"] != bugSeverity || !reproducibleIsBool {
		t.Fatalf("configured bug response = %#v", bug)
	}
	bugID := int(bug["id"].(float64))
	bug = patchJSON(t, server, "/api/v1/bugs/"+itoa(bugID)+"/status", map[string]any{"status": bugStatus}, token)["bug"].(map[string]any)
	if bug["status"] != bugStatus || bug["verified_at"] != nil || bug["closed_at"] != nil {
		t.Fatalf("bug status response = %#v", bug)
	}

	invalid := request(t, server, http.MethodPost, "/api/v1/projects/1/tasks", map[string]any{"title": "unknown", "priority": "not-configured"}, token)
	if invalid.Code != http.StatusBadRequest {
		t.Fatalf("unknown priority status = %d body=%s", invalid.Code, invalid.Body.String())
	}

	unassigned := postJSON(t, server, "/api/v1/projects/1/bugs", map[string]any{"title": "unassigned", "severity": "major", "priority": "P2"}, token)["bug"].(map[string]any)
	statusConfiguration := findProjectFieldConfiguration(t, getJSON(t, server, base, token)["field_configurations"].([]any), "bug", "status")
	statusOptions := statusConfiguration["options"].([]any)
	for _, raw := range statusOptions {
		option := raw.(map[string]any)
		if option["id"] == "assigned" {
			option["active"] = false
		}
	}
	assertProjectFieldStatus(t, request(t, server, http.MethodPatch, base+"/bug/status", map[string]any{"expected_version": statusConfiguration["version"], "options": statusOptions}, token), http.StatusForbidden)
	unassignedID := int(unassigned["id"].(float64))
	assign := request(t, server, http.MethodPatch, "/api/v1/bugs/"+itoa(unassignedID)+"/assignee", map[string]any{"assignee_id": 2}, token)
	if assign.Code != http.StatusOK {
		t.Fatalf("assignment after rejected system status edit = %d body=%s", assign.Code, assign.Body.String())
	}
	stored := getJSON(t, server, "/api/v1/bugs/"+itoa(unassignedID), token)["bug"].(map[string]any)
	if stored["assignee_id"] != float64(2) {
		t.Fatalf("assignment was not persisted = %#v", stored)
	}
}

func TestNewBugWithProjectDefaultTypeCanStillBeEdited(t *testing.T) {
	server := app.NewTestServer()
	token := login(t, server, "alice", "alice123")
	base := "/api/v1/projects/1/field-configurations"
	customType := addHTTPFieldOption(t, server, token, base, "bug", "type", "自定义类型")
	customPlatform := addHTTPFieldOption(t, server, token, base, "bug", "platforms", "自定义平台")
	selectEnabled := func(customEnabled bool) {
		config := findProjectFieldConfiguration(t, getJSON(t, server, base, token)["field_configurations"].([]any), "bug", "type")
		options := config["options"].([]any)
		for _, raw := range options {
			option := raw.(map[string]any)
			option["active"] = (option["id"] == customType) == customEnabled
		}
		patchJSON(t, server, base+"/bug/type", map[string]any{"expected_version": config["version"], "options": options}, token)
	}
	selectEnabled(true)
	bug := postJSON(t, server, "/api/v1/projects/1/bugs", map[string]any{"title": "默认类型测试", "platforms": []string{customPlatform}}, token)["bug"].(map[string]any)
	if bug["type"] != customType {
		t.Fatalf("bug default type: %v", bug["type"])
	}
	selectEnabled(false)
	updated := patchJSON(t, server, "/api/v1/bugs/"+itoa(int(bug["id"].(float64))), map[string]any{"title": "新标题"}, token)["bug"].(map[string]any)
	if updated["title"] != "新标题" || updated["type"] != customType || updated["platforms"].([]any)[0] != customPlatform {
		t.Fatalf("editing the bug discarded its configured fields: %#v", updated)
	}
}

func addHTTPFieldOption(t *testing.T, server http.Handler, token, base, target, fieldKey, label string) string {
	t.Helper()
	current := findProjectFieldConfiguration(t, getJSON(t, server, base, token)["field_configurations"].([]any), target, fieldKey)
	options := append([]any(nil), current["options"].([]any)...)
	options = append(options, map[string]any{"id": "", "label": label, "color": "pink", "position": len(options), "active": true, "built_in": false})
	updated := patchJSON(t, server, base+"/"+target+"/"+fieldKey, map[string]any{"expected_version": current["version"], "options": options}, token)["field_configuration"].(map[string]any)
	return updated["options"].([]any)[len(options)-1].(map[string]any)["id"].(string)
}
