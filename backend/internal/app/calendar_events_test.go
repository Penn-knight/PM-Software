package app_test

import (
	"encoding/json"
	"net/http"
	"testing"

	"project-management-system/backend/internal/app"
)

func TestProjectCalendarEventsCRUDValidationAndPrivacy(t *testing.T) {
	server := app.NewTestServer()
	aliceToken := login(t, server, "alice", "alice123")
	bobToken := login(t, server, "bob", "bob123")
	adminToken := login(t, server, "admin", "admin123")

	// 1. Create a timed team calendar event with CTA link and participants
	created := postJSON(t, server, "/api/v1/projects/1/calendar-events", map[string]any{
		"title":           "版本需求与测试范围对齐会（1.8.0.0）",
		"icon":            "📋",
		"category":        "event",
		"event_date":      "2026-12-29",
		"start_minute":    540,
		"end_minute":      645,
		"bucket":          "this_week",
		"participant_ids": []int{1, 2, 2},
		"action_label":    "进入飞书会议",
		"action_url":      "https://vc.feishu.cn/j/123456",
		"action_tone":     "blue",
		"reminder_min":    15,
	}, aliceToken)
	eventObj := created["event"].(map[string]any)
	eventID := int(eventObj["id"].(float64))
	if eventID <= 0 {
		t.Fatalf("expected positive event id, got %v", eventObj)
	}
	if len(eventObj["participant_ids"].([]any)) != 2 {
		t.Fatalf("expected deduplicated participant_ids, got %v", eventObj["participant_ids"])
	}

	// 2. Create an unscheduled personal todo (only visible to creator)
	personal := postJSON(t, server, "/api/v1/projects/1/calendar-events", map[string]any{
		"title":    "整理本周个人复盘笔记",
		"category": "personal",
		"bucket":   "personal",
	}, aliceToken)
	personalID := int(personal["event"].(map[string]any)["id"].(float64))

	// Alice sees both team event and her personal item
	aliceList := getJSON(t, server, "/api/v1/projects/1/calendar-events", aliceToken)["events"].([]any)
	if len(aliceList) != 2 {
		t.Fatalf("alice expected 2 calendar items, got %d: %v", len(aliceList), aliceList)
	}

	// Admin (who can view project 1) sees team event but NOT Alice's personal item
	adminList := getJSON(t, server, "/api/v1/projects/1/calendar-events", adminToken)["events"].([]any)
	if len(adminList) != 1 {
		t.Fatalf("admin expected only 1 team calendar item, got %d: %v", len(adminList), adminList)
	}

	// Non-member Bob on private project cannot access calendar events
	privateProj := postJSON(t, server, "/api/v1/projects", map[string]string{
		"name": "Private Calendar Space",
		"code": "PCS",
	}, adminToken)["project"].(map[string]any)
	privateID := int(privateProj["id"].(float64))
	denied := request(t, server, http.MethodGet, "/api/v1/projects/"+itoa(privateID)+"/calendar-events", nil, bobToken)
	if denied.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for non-member, got %d", denied.Code)
	}

	// 3. Reject unsafe javascript: URL and invalid time range
	badURL := request(t, server, http.MethodPost, "/api/v1/projects/1/calendar-events", map[string]any{
		"title":        "Bad link",
		"event_date":   "2026-12-29",
		"start_minute": 540,
		"end_minute":   600,
		"action_url":   "javascript:alert(1)",
	}, aliceToken)
	if badURL.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for javascript: url, got %d", badURL.Code)
	}

	badRange := request(t, server, http.MethodPost, "/api/v1/projects/1/calendar-events", map[string]any{
		"title":        "Bad range",
		"event_date":   "2026-12-29",
		"start_minute": 700,
		"end_minute":   600,
	}, aliceToken)
	if badRange.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for inverted time range, got %d", badRange.Code)
	}

	// 4. PATCH: drag-move time slot + toggle completion
	patchResp := request(t, server, http.MethodPatch, "/api/v1/projects/1/calendar-events/"+itoa(eventID), map[string]any{
		"event_date":   "2026-12-30",
		"start_minute": 600,
		"end_minute":   720,
		"completed":    true,
	}, aliceToken)
	if patchResp.Code != http.StatusOK {
		t.Fatalf("expected 200 on PATCH, got %d: %s", patchResp.Code, patchResp.Body.String())
	}
	var patchPayload map[string]any
	if err := json.Unmarshal(patchResp.Body.Bytes(), &patchPayload); err != nil {
		t.Fatalf("failed to decode patch response: %v", err)
	}
	patched := patchPayload["event"].(map[string]any)
	if patched["event_date"] != "2026-12-30" || int(patched["start_minute"].(float64)) != 600 || patched["completed"] != true {
		t.Fatalf("unexpected patched event: %v", patched)
	}

	// Admin cannot modify or delete Alice's personal item
	forbiddenPatch := request(t, server, http.MethodPatch, "/api/v1/projects/1/calendar-events/"+itoa(personalID), map[string]any{
		"completed": true,
	}, adminToken)
	if forbiddenPatch.Code != http.StatusForbidden {
		t.Fatalf("expected 403 patching another user's personal item, got %d", forbiddenPatch.Code)
	}

	// 5. DELETE team event
	delResp := request(t, server, http.MethodDelete, "/api/v1/projects/1/calendar-events/"+itoa(eventID), nil, aliceToken)
	if delResp.Code != http.StatusOK {
		t.Fatalf("expected 200 on DELETE, got %d", delResp.Code)
	}
	afterDelete := getJSON(t, server, "/api/v1/projects/1/calendar-events", aliceToken)["events"].([]any)
	if len(afterDelete) != 1 {
		t.Fatalf("expected 1 event remaining after delete, got %d", len(afterDelete))
	}
}

func TestWorkItemDetailsIncludeActivityLogs(t *testing.T) {
	server := app.NewTestServer()
	aliceToken := login(t, server, "alice", "alice123")

	taskResp := postJSON(t, server, "/api/v1/projects/1/tasks", map[string]any{
		"title": "Detail activity tab task",
		"type":  "development",
	}, aliceToken)
	taskID := int(taskResp["task"].(map[string]any)["id"].(float64))
	taskDetail := getJSON(t, server, "/api/v1/tasks/"+itoa(taskID), aliceToken)
	taskLogs, ok := taskDetail["activity_logs"].([]any)
	if !ok || len(taskLogs) == 0 {
		t.Fatalf("expected non-empty task activity_logs, got %v", taskDetail["activity_logs"])
	}

	bugResp := postJSON(t, server, "/api/v1/projects/1/bugs", map[string]any{
		"title":    "Detail activity tab bug",
		"severity": "major",
		"priority": "P1",
	}, aliceToken)
	bugID := int(bugResp["bug"].(map[string]any)["id"].(float64))
	bugDetail := getJSON(t, server, "/api/v1/bugs/"+itoa(bugID), aliceToken)
	bugLogs, ok := bugDetail["activity_logs"].([]any)
	if !ok || len(bugLogs) == 0 {
		t.Fatalf("expected non-empty bug activity_logs, got %v", bugDetail["activity_logs"])
	}
}

func TestProjectCalendarsCRUDSharingAndEventBinding(t *testing.T) {
	server := app.NewTestServer()
	aliceToken := login(t, server, "alice", "alice123")
	adminToken := login(t, server, "admin", "admin123")
	bobToken := login(t, server, "bob", "bob123")

	// Resolve admin & bob user IDs and add bob to project 1 (unshared with QA日历)
	adminID := int64(getJSON(t, server, "/api/v1/auth/me", adminToken)["user"].(map[string]any)["id"].(float64))
	bobID := int64(getJSON(t, server, "/api/v1/auth/me", bobToken)["user"].(map[string]any)["id"].(float64))
	postJSON(t, server, "/api/v1/projects/1/members", map[string]any{
		"user_id": bobID,
		"role":    "developer",
	}, adminToken)

	// 1. Create a custom calendar "QA日历" shared with admin as viewer
	created := postJSON(t, server, "/api/v1/projects/1/calendars", map[string]any{
		"name":        "QA日历",
		"color":       "#d9468f",
		"description": "测试版本排期与封版节点",
		"members": []map[string]any{
			{"user_id": adminID, "role": "viewer"},
		},
	}, aliceToken)
	calObj := created["calendar"].(map[string]any)
	calID := int(calObj["id"].(float64))
	if calID <= 0 || calObj["name"] != "QA日历" || calObj["color"] != "#D9468F" {
		t.Fatalf("unexpected created calendar: %v", calObj)
	}
	if members := calObj["members"].([]any); len(members) != 2 {
		t.Fatalf("expected creator + shared viewer (2 members), got %v", members)
	}

	// 2. Creator & shared viewer can list it; unshared Bob cannot
	aliceCals := getJSON(t, server, "/api/v1/projects/1/calendars", aliceToken)["calendars"].([]any)
	adminCals := getJSON(t, server, "/api/v1/projects/1/calendars", adminToken)["calendars"].([]any)
	bobCals := getJSON(t, server, "/api/v1/projects/1/calendars", bobToken)["calendars"].([]any)
	if len(aliceCals) != 1 || len(adminCals) != 1 || len(bobCals) != 0 {
		t.Fatalf("unexpected calendar visibility: alice=%d admin=%d bob=%d", len(aliceCals), len(adminCals), len(bobCals))
	}

	// 3. Reject invalid inputs (empty name, bad hex color, unsafe avatar URL)
	if resp := request(t, server, http.MethodPost, "/api/v1/projects/1/calendars", map[string]any{"name": "   "}, aliceToken); resp.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for empty calendar name, got %d", resp.Code)
	}
	if resp := request(t, server, http.MethodPost, "/api/v1/projects/1/calendars", map[string]any{"name": "X", "color": "red"}, aliceToken); resp.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for non-hex color, got %d", resp.Code)
	}
	if resp := request(t, server, http.MethodPost, "/api/v1/projects/1/calendars", map[string]any{"name": "X", "avatar_url": "javascript:alert(1)"}, aliceToken); resp.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for unsafe avatar_url, got %d", resp.Code)
	}

	// 4. Create an event inside QA日历; viewer admin cannot create/edit it, creator can
	deniedCreateEv := request(t, server, http.MethodPost, "/api/v1/projects/1/calendar-events", map[string]any{
		"calendar_id": calID,
		"title":       "Viewer cannot write",
		"event_date":  "2026-12-30",
		"all_day":     true,
	}, adminToken)
	if deniedCreateEv.Code != http.StatusForbidden {
		t.Fatalf("expected 403 when viewer writes to custom calendar, got %d", deniedCreateEv.Code)
	}
	calEv := postJSON(t, server, "/api/v1/projects/1/calendar-events", map[string]any{
		"calendar_id": calID,
		"title":       "QA封版验收",
		"event_date":  "2026-12-30",
		"all_day":     true,
	}, aliceToken)["event"].(map[string]any)
	if int(calEv["calendar_id"].(float64)) != calID {
		t.Fatalf("expected calendar_id=%d, got %v", calID, calEv)
	}
	// Shared viewer sees the event; unshared Bob does NOT see the event
	adminEvents := getJSON(t, server, "/api/v1/projects/1/calendar-events", adminToken)["events"].([]any)
	bobEvents := getJSON(t, server, "/api/v1/projects/1/calendar-events", bobToken)["events"].([]any)
	if len(adminEvents) != 1 || len(bobEvents) != 0 {
		t.Fatalf("unexpected custom calendar event visibility: admin=%d bob=%d", len(adminEvents), len(bobEvents))
	}

	// 5. Viewer cannot patch/delete calendar; creator can patch & delete (cascading its events)
	if resp := request(t, server, http.MethodPatch, "/api/v1/projects/1/calendars/"+itoa(calID), map[string]any{"name": "Hack"}, adminToken); resp.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for viewer patching calendar, got %d", resp.Code)
	}
	patchedResp := request(t, server, http.MethodPatch, "/api/v1/projects/1/calendars/"+itoa(calID), map[string]any{
		"name":  "QA测试日历",
		"color": "#2563eb",
	}, aliceToken)
	if patchedResp.Code != http.StatusOK {
		t.Fatalf("expected 200 patching calendar, got %d: %s", patchedResp.Code, patchedResp.Body.String())
	}
	delResp := request(t, server, http.MethodDelete, "/api/v1/projects/1/calendars/"+itoa(calID), nil, aliceToken)
	if delResp.Code != http.StatusOK {
		t.Fatalf("expected 200 deleting calendar, got %d", delResp.Code)
	}
	if left := getJSON(t, server, "/api/v1/projects/1/calendars", aliceToken)["calendars"].([]any); len(left) != 0 {
		t.Fatalf("expected 0 calendars after delete, got %d", len(left))
	}
	if leftEv := getJSON(t, server, "/api/v1/projects/1/calendar-events", aliceToken)["events"].([]any); len(leftEv) != 0 {
		t.Fatalf("expected calendar events to cascade-delete, got %d", len(leftEv))
	}

	// 6. Rich schedule fields: multi-day end_date, repeat_rule, color, visibility, multi-reminders, attachments
	rich := postJSON(t, server, "/api/v1/projects/1/calendar-events", map[string]any{
		"title":        "1.12版本跨天验收",
		"icon":         "🚀",
		"event_date":   "2026-12-30",
		"end_date":     "2027-01-02",
		"start_minute": 780,
		"end_minute":   810,
		"repeat_rule":  "weekly",
		"color":        "#f97316",
		"visibility":   "default",
		"reminders":    []int{5, 30, 5},
		"attachments": []map[string]any{
			{"id": 9, "name": "验收清单.xlsx", "size": 24576, "url": "/api/v1/attachments/9/download"},
		},
		"notes": "核对所有回归检查项",
	}, aliceToken)["event"].(map[string]any)
	if rich["end_date"] != "2027-01-02" || rich["repeat_rule"] != "weekly" || rich["color"] != "#F97316" {
		t.Fatalf("unexpected rich schedule fields: %v", rich)
	}
	if rems := rich["reminders"].([]any); len(rems) != 2 || int(rems[0].(float64)) != 5 || int(rems[1].(float64)) != 30 {
		t.Fatalf("expected deduplicated reminders [5,30], got %v", rich["reminders"])
	}
	if atts := rich["attachments"].([]any); len(atts) != 1 {
		t.Fatalf("expected 1 attachment, got %v", rich["attachments"])
	}
	// Reject end_date before event_date
	if resp := request(t, server, http.MethodPost, "/api/v1/projects/1/calendar-events", map[string]any{
		"title":      "Bad span",
		"event_date": "2026-12-30",
		"end_date":   "2026-12-28",
		"all_day":    true,
	}, aliceToken); resp.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 when end_date < event_date, got %d", resp.Code)
	}
}
