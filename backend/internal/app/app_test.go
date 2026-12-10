package app_test

import (
	"bytes"
	"encoding/base64"
	"encoding/csv"
	"encoding/json"
	"errors"
	"log"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"net/textproto"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"

	"project-management-system/backend/internal/app"
	"project-management-system/backend/internal/auth"
	"project-management-system/backend/internal/domain"
	"project-management-system/backend/internal/storage"
	storepkg "project-management-system/backend/internal/store"
)

func TestDateReminderDeliveryHTTPClaimIsolationAckAndNoNotificationHistory(t *testing.T) {
	data := storepkg.NewMemoryStore()
	alice, _ := data.Authenticate("alice", "alice123")
	bob, _ := data.Authenticate("bob", "bob123")
	if _, err := data.AddProjectMember(storepkg.AddProjectMemberInput{ProjectID: 1, UserID: bob.ID, Role: domain.ProjectRoleDeveloper}); err != nil {
		t.Fatal(err)
	}
	task, err := data.CreateTask(storepkg.CreateTaskInput{ProjectID: 1, Title: "离线提醒任务", AssigneeID: alice.ID, FollowerIDs: []int64{bob.ID}}, alice)
	if err != nil {
		t.Fatal(err)
	}
	now := time.Now().UTC()
	setting, err := data.UpsertDateSetting(domain.DateSettingInput{EntityType: "task", EntityID: task.ID, FieldKey: "due_date", EndAt: now.Add(24 * time.Hour).Format(time.RFC3339), RemindAt: now.Add(-time.Hour).Format(time.RFC3339)}, alice, now.Add(-2*time.Hour))
	if err != nil {
		t.Fatal(err)
	}
	recipients, err := data.ResolveDateReminderRecipients(setting)
	if err != nil {
		t.Fatal(err)
	}
	if err := data.EnsureDateReminderDeliveries(setting, recipients); err != nil {
		t.Fatal(err)
	}
	server := app.New(data, auth.NewTokenService("reminder-http-secret"), "", nil, nil).Routes()
	if got := request(t, server, http.MethodGet, "/api/v1/date-reminders/pending?limit=3", nil, ""); got.Code != http.StatusUnauthorized {
		t.Fatalf("unauth=%d", got.Code)
	}
	aliceToken := login(t, server, "alice", "alice123")
	bobToken := login(t, server, "bob", "bob123")
	aliceBody := getJSON(t, server, "/api/v1/date-reminders/pending?limit=3", aliceToken)
	cards := aliceBody["date_reminders"].([]any)
	if len(cards) != 1 {
		t.Fatalf("alice cards=%v", cards)
	}
	card := cards[0].(map[string]any)
	for _, key := range []string{"delivery_id", "claim_token", "project_id", "entity_type", "entity_id", "field_key", "title", "due_at", "remind_at", "navigation_target"} {
		if _, ok := card[key]; !ok {
			t.Fatalf("card missing %s: %v", key, card)
		}
	}
	if card["entity_type"] != "task" || card["title"] != "离线提醒任务" {
		t.Fatalf("card=%v", card)
	}
	assertNumber(t, card["project_id"], int(task.ProjectID))
	if repeated := getJSON(t, server, "/api/v1/date-reminders/pending", aliceToken)["date_reminders"].([]any); len(repeated) != 0 {
		t.Fatalf("claim repeated=%v", repeated)
	}
	bobCards := getJSON(t, server, "/api/v1/date-reminders/pending", bobToken)["date_reminders"].([]any)
	if len(bobCards) != 1 {
		t.Fatalf("bob cards=%v", bobCards)
	}
	deliveryID := int64(card["delivery_id"].(float64))
	token := card["claim_token"].(string)
	if got := request(t, server, http.MethodPost, "/api/v1/date-reminders/ack", map[string]any{"delivery_id": deliveryID, "claim_token": "wrong"}, aliceToken); got.Code != http.StatusConflict || !strings.Contains(got.Body.String(), "reminder_claim_invalid") {
		t.Fatalf("wrong token=%d %s", got.Code, got.Body.String())
	}
	if got := request(t, server, http.MethodPost, "/api/v1/date-reminders/ack", map[string]any{"delivery_id": deliveryID, "claim_token": token}, bobToken); got.Code != http.StatusConflict {
		t.Fatalf("foreign receiver=%d %s", got.Code, got.Body.String())
	}
	before := len(data.ListNotifications(alice.ID))
	ack := postJSON(t, server, "/api/v1/date-reminders/ack", map[string]any{"delivery_id": deliveryID, "claim_token": token}, aliceToken)
	if ack["status"] != "displayed" {
		t.Fatalf("ack=%v", ack)
	}
	if after := len(data.ListNotifications(alice.ID)); after != before {
		t.Fatalf("notification history changed %d -> %d", before, after)
	}
	if got := request(t, server, http.MethodPost, "/api/v1/date-reminders/ack", map[string]any{"delivery_id": deliveryID, "claim_token": token}, aliceToken); got.Code != http.StatusConflict {
		t.Fatalf("ack twice=%d", got.Code)
	}
	if got := request(t, server, http.MethodPost, "/api/v1/date-reminders/ack", map[string]any{"delivery_id": deliveryID, "claim_token": token, "extra": true}, aliceToken); got.Code != http.StatusBadRequest {
		t.Fatalf("unknown JSON=%d", got.Code)
	}
	trailing := httptest.NewRequest(http.MethodPost, "/api/v1/date-reminders/ack", strings.NewReader(`{"delivery_id":1,"claim_token":"x"} {"second":true}`))
	trailing.Header.Set("Authorization", "Bearer "+aliceToken)
	trailingResp := httptest.NewRecorder()
	server.ServeHTTP(trailingResp, trailing)
	if trailingResp.Code != http.StatusBadRequest {
		t.Fatalf("trailing JSON=%d", trailingResp.Code)
	}
}

func TestDateReminderPendingDefaultAndMaximumLimit(t *testing.T) {
	data := storepkg.NewMemoryStore()
	alice, _ := data.Authenticate("alice", "alice123")
	now := time.Now().UTC()
	for i := 0; i < 4; i++ {
		task, err := data.CreateTask(storepkg.CreateTaskInput{ProjectID: 1, Title: "limit", AssigneeID: alice.ID}, alice)
		if err != nil {
			t.Fatal(err)
		}
		setting, err := data.UpsertDateSetting(domain.DateSettingInput{EntityType: "task", EntityID: task.ID, FieldKey: "due_date", EndAt: now.Add(time.Hour).Format(time.RFC3339), RemindAt: now.Add(-time.Hour).Format(time.RFC3339)}, alice, now.Add(-2*time.Hour))
		if err != nil {
			t.Fatal(err)
		}
		users, _ := data.ResolveDateReminderRecipients(setting)
		if err := data.EnsureDateReminderDeliveries(setting, users); err != nil {
			t.Fatal(err)
		}
	}
	server := app.New(data, auth.NewTokenService("limit-secret"), "", nil, nil).Routes()
	token := login(t, server, "alice", "alice123")
	if cards := getJSON(t, server, "/api/v1/date-reminders/pending", token)["date_reminders"].([]any); len(cards) != 3 {
		t.Fatalf("default cards=%d", len(cards))
	}
	if got := request(t, server, http.MethodGet, "/api/v1/date-reminders/pending?limit=4", nil, token); got.Code != http.StatusBadRequest {
		t.Fatalf("over max=%d", got.Code)
	}
}

func TestAdminWorkCalendarCRUDStrictAuthorizationAndRevealOfficial(t *testing.T) {
	data := storepkg.NewMemoryStore()
	server := app.New(data, auth.NewTokenService("calendar-admin-secret"), "", nil, nil).Routes()
	adminToken := login(t, server, "admin", "admin123")
	aliceToken := login(t, server, "alice", "alice123")
	if got := request(t, server, http.MethodGet, "/api/v1/admin/work-calendar/2026", nil, ""); got.Code != http.StatusUnauthorized {
		t.Fatalf("unauth=%d", got.Code)
	}
	if got := request(t, server, http.MethodGet, "/api/v1/admin/work-calendar/2026", nil, aliceToken); got.Code != http.StatusForbidden {
		t.Fatalf("nonadmin get=%d", got.Code)
	}
	if _, err := data.UpsertOfficialWorkCalendar([]domain.WorkCalendarDay{{Date: "2026-10-01", Kind: domain.WorkCalendarKindHoliday, Source: domain.WorkCalendarSourceOfficial, SourceRef: "notice", Year: 2026}}); err != nil {
		t.Fatal(err)
	}
	put := request(t, server, http.MethodPut, "/api/v1/admin/work-calendar/2026", map[string]any{"date": "2026-10-01", "kind": "workday"}, adminToken)
	if put.Code != http.StatusOK {
		t.Fatalf("put=%d %s", put.Code, put.Body.String())
	}
	body := getJSON(t, server, "/api/v1/admin/work-calendar/2026", adminToken)
	days := body["days"].([]any)
	if len(days) != 1 || days[0].(map[string]any)["override_kind"] != "workday" {
		t.Fatalf("get=%v", body)
	}
	del := request(t, server, http.MethodDelete, "/api/v1/admin/work-calendar/2026", map[string]any{"date": "2026-10-01"}, adminToken)
	if del.Code != http.StatusOK {
		t.Fatalf("delete=%d %s", del.Code, del.Body.String())
	}
	days = getJSON(t, server, "/api/v1/admin/work-calendar/2026", adminToken)["days"].([]any)
	day := days[0].(map[string]any)
	if day["kind"] != "holiday" || day["admin_override"] != false {
		t.Fatalf("clear=%v", day)
	}
	for name, tc := range map[string]struct {
		method, path string
		payload      any
	}{
		"bad year":        {http.MethodGet, "/api/v1/admin/work-calendar/999", nil},
		"wrong date year": {http.MethodPut, "/api/v1/admin/work-calendar/2026", map[string]any{"date": "2025-12-31", "kind": "holiday"}},
		"bad kind":        {http.MethodPut, "/api/v1/admin/work-calendar/2026", map[string]any{"date": "2026-10-02", "kind": "vacation"}},
		"unknown JSON":    {http.MethodPut, "/api/v1/admin/work-calendar/2026", map[string]any{"date": "2026-10-02", "kind": "holiday", "extra": true}},
	} {
		t.Run(name, func(t *testing.T) {
			if got := request(t, server, tc.method, tc.path, tc.payload, adminToken); got.Code != http.StatusBadRequest {
				t.Fatalf("status=%d body=%s", got.Code, got.Body.String())
			}
		})
	}
}

func TestLoginAndMe(t *testing.T) {
	server := app.NewTestServer()

	loginBody := postJSON(t, server, "/api/v1/auth/login", map[string]string{
		"username": "admin",
		"password": "admin123",
	}, "")
	token := loginBody["token"].(string)

	me := getJSON(t, server, "/api/v1/auth/me", token)
	user := me["user"].(map[string]any)
	if user["username"] != "admin" {
		t.Fatalf("username = %v, want admin", user["username"])
	}
	if user["company_role"] != "admin" {
		t.Fatalf("company_role = %v, want admin", user["company_role"])
	}
}

func TestHealthExplicitlyDisablesWorklogDateRangeBeforePlan05(t *testing.T) {
	server := app.NewTestServer()
	health := getJSON(t, server, "/api/v1/health", "")

	capabilities, ok := health["capabilities"].(map[string]any)
	if !ok {
		t.Fatalf("capabilities = %#v, want object", health["capabilities"])
	}
	worklogRange, exists := capabilities["worklog_date_range"]
	if !exists {
		t.Fatal("capabilities.worklog_date_range is missing")
	}
	if worklogRange != false {
		t.Fatalf("capabilities.worklog_date_range = %#v, want false", worklogRange)
	}
}

func TestTaskCustomFieldDefinitionHTTPPermissionsValidationAndStrictJSON(t *testing.T) {
	server := app.NewTestServer()
	ownerToken := login(t, server, "alice", "alice123")
	adminToken := login(t, server, "admin", "admin123")
	outsiderToken := login(t, server, "bob", "bob123")

	created := postJSON(t, server, "/api/v1/projects/1/task-custom-fields", map[string]any{
		"field_id": "release-risk", "title": "发布风险", "field_type": "single-select", "options": []string{"低", "高"},
	}, ownerToken)["task_custom_field"].(map[string]any)
	if created["field_id"] != "release-risk" || created["created_by"] != float64(2) {
		t.Fatalf("created definition = %v", created)
	}

	listed := getJSON(t, server, "/api/v1/projects/1/task-custom-fields", ownerToken)["task_custom_fields"].([]any)
	if len(listed) != 1 {
		t.Fatalf("listed definitions = %v", listed)
	}
	if got := request(t, server, http.MethodGet, "/api/v1/projects/1/task-custom-fields", nil, outsiderToken); got.Code != http.StatusForbidden {
		t.Fatalf("outsider list status = %d, body=%s", got.Code, got.Body.String())
	}
	if got := request(t, server, http.MethodPost, "/api/v1/projects/1/task-custom-fields", map[string]any{"field_id": "no", "title": "禁止", "field_type": "text"}, outsiderToken); got.Code != http.StatusForbidden {
		t.Fatalf("outsider create status = %d, body=%s", got.Code, got.Body.String())
	}
	updated := patchJSON(t, server, "/api/v1/projects/1/task-custom-fields/release-risk", map[string]any{
		"title": "发布风险等级", "field_type": "multi-select", "options": []string{"低", "高"},
	}, adminToken)["task_custom_field"].(map[string]any)
	if updated["title"] != "发布风险等级" || updated["field_type"] != "multi-select" {
		t.Fatalf("updated definition = %v", updated)
	}
	if got := request(t, server, http.MethodPost, "/api/v1/projects/1/task-custom-fields", map[string]any{"field_id": "bad", "title": "坏字段", "field_type": "text", "options": []string{"no"}}, ownerToken); got.Code != http.StatusBadRequest {
		t.Fatalf("invalid options status = %d, body=%s", got.Code, got.Body.String())
	}
	if got := request(t, server, http.MethodPost, "/api/v1/projects/1/task-custom-fields", map[string]any{"field_id": "strict", "title": "严格", "field_type": "text", "unknown": true}, ownerToken); got.Code != http.StatusBadRequest || !strings.Contains(got.Body.String(), "invalid json") {
		t.Fatalf("unknown JSON status/body = %d %s", got.Code, got.Body.String())
	}
	for _, test := range []struct {
		method string
		path   string
		body   string
	}{
		{http.MethodPost, "/api/v1/projects/1/task-custom-fields", `{"field_id":"trailing","title":"尾随","field_type":"text"} {"second":true}`},
		{http.MethodPatch, "/api/v1/projects/1/task-custom-fields/release-risk", `{"title":"尾随","field_type":"text"} {"second":true}`},
	} {
		req := httptest.NewRequest(test.method, test.path, strings.NewReader(test.body))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Authorization", "Bearer "+ownerToken)
		resp := httptest.NewRecorder()
		server.ServeHTTP(resp, req)
		if resp.Code != http.StatusBadRequest || !strings.Contains(resp.Body.String(), "invalid json") {
			t.Errorf("%s trailing JSON status/body = %d %s", test.method, resp.Code, resp.Body.String())
		}
	}
	if got := request(t, server, http.MethodDelete, "/api/v1/projects/1/task-custom-fields/release-risk", nil, ownerToken); got.Code != http.StatusOK {
		t.Fatalf("delete status = %d, want 200", got.Code)
	}
}

func TestTaskCustomFieldDefinitionHTTPAllowsOrdinaryProjectMemberToList(t *testing.T) {
	server := app.NewTestServer()
	ownerToken := login(t, server, "alice", "alice123")
	bobToken := login(t, server, "bob", "bob123")
	postJSON(t, server, "/api/v1/projects/1/members", map[string]any{"user_id": 3, "role": domain.ProjectRoleDeveloper}, ownerToken)
	postJSON(t, server, "/api/v1/projects/1/task-custom-fields", map[string]any{"field_id": "shared", "title": "共享", "field_type": "text"}, ownerToken)
	listed := getJSON(t, server, "/api/v1/projects/1/task-custom-fields", bobToken)["task_custom_fields"].([]any)
	if len(listed) != 1 || listed[0].(map[string]any)["field_id"] != "shared" {
		t.Fatalf("ordinary member list = %v", listed)
	}
}

func TestTaskCustomFieldDefinitionHTTPRejectsNonCanonicalIDsAndOversizedBody(t *testing.T) {
	server := app.NewTestServer()
	token := login(t, server, "alice", "alice123")
	for _, fieldID := range []string{"Risk", "risk/level", "risk level", "风险", "", strings.Repeat("a", 129)} {
		got := request(t, server, http.MethodPost, "/api/v1/projects/1/task-custom-fields", map[string]any{"field_id": fieldID, "title": "字段", "field_type": "text"}, token)
		if got.Code != http.StatusBadRequest {
			t.Errorf("POST field_id %q status = %d, body=%s", fieldID, got.Code, got.Body.String())
		}
	}
	created := postJSON(t, server, "/api/v1/projects/1/task-custom-fields", map[string]any{"field_id": "550e8400-e29b-41d4-a716-446655440000", "title": "UUID", "field_type": "text"}, token)
	if created["task_custom_field"].(map[string]any)["field_id"] != "550e8400-e29b-41d4-a716-446655440000" {
		t.Fatalf("UUID response = %v", created)
	}
	unicodeBoundary := postJSON(t, server, "/api/v1/projects/1/task-custom-fields", map[string]any{"field_id": "unicode-boundary", "title": strings.Repeat("中", 255), "field_type": "single-select", "options": []string{strings.Repeat("中", 128)}}, token)
	if unicodeBoundary["task_custom_field"].(map[string]any)["title"] != strings.Repeat("中", 255) {
		t.Fatalf("unicode boundary response = %v", unicodeBoundary)
	}
	if got := request(t, server, http.MethodPost, "/api/v1/projects/1/task-custom-fields", map[string]any{"field_id": "unicode-overflow", "title": "字段", "field_type": "single-select", "options": []string{strings.Repeat("中", 129)}}, token); got.Code != http.StatusBadRequest {
		t.Fatalf("129-rune option status = %d, body=%s", got.Code, got.Body.String())
	}
	for _, path := range []string{
		"/api/v1/projects/1/task-custom-fields/Risk",
		"/api/v1/projects/1/task-custom-fields/risk%2Flevel",
		"/api/v1/projects/1/task-custom-fields/risk%20level",
		"/api/v1/projects/1/task-custom-fields/%E9%A3%8E%E9%99%A9",
	} {
		got := request(t, server, http.MethodPatch, path, map[string]any{"title": "字段", "field_type": "text"}, token)
		if got.Code != http.StatusBadRequest {
			t.Errorf("PATCH path %q status = %d, body=%s", path, got.Code, got.Body.String())
		}
	}
	body := `{"field_id":"too-large","title":"字段","field_type":"text"}` + strings.Repeat(" ", 64*1024)
	req := httptest.NewRequest(http.MethodPost, "/api/v1/projects/1/task-custom-fields", strings.NewReader(body))
	req.Header.Set("Authorization", "Bearer "+token)
	resp := httptest.NewRecorder()
	server.ServeHTTP(resp, req)
	if resp.Code != http.StatusBadRequest {
		t.Fatalf("oversized body status = %d, body=%s", resp.Code, resp.Body.String())
	}
}

func TestCreateTaskAcceptsAtomicDateSettings(t *testing.T) {
	server := app.NewTestServer()
	token := login(t, server, "alice", "alice123")
	created := postJSON(t, server, "/api/v1/projects/1/tasks", map[string]any{
		"title":       "HTTP atomic dates",
		"assignee_id": 2,
		"date_settings": map[string]any{
			"start_date": map[string]any{"start_at": "2099-08-20T09:30"},
			"due_date":   map[string]any{"end_at": "2099-08-21T18:00", "remind_at": "2099-08-20T18:00"},
		},
	}, token)
	task := created["task"].(map[string]any)
	id := int(task["id"].(float64))
	due := getJSON(t, server, "/api/v1/date-settings/task/"+itoa(id)+"/due_date", token)["date_setting"].(map[string]any)
	if due["end_at"] != "2099-08-21T18:00:00+08:00" || int(due["version"].(float64)) != 1 {
		t.Fatalf("due setting = %v", due)
	}

	bad := request(t, server, http.MethodPost, "/api/v1/projects/1/tasks", map[string]any{
		"title":         "must not exist",
		"date_settings": map[string]any{"due_date": map[string]any{"end_at": "2020-01-01T18:00", "remind_at": "2020-01-01T17:00"}},
	}, token)
	if bad.Code != http.StatusBadRequest {
		t.Fatalf("invalid reminder status = %d, body=%s", bad.Code, bad.Body.String())
	}
}

func TestAccountAvatarIsIncludedInProjectMemberSummaries(t *testing.T) {
	server := app.NewTestServer()
	aliceToken := login(t, server, "alice", "alice123")
	adminToken := login(t, server, "admin", "admin123")
	firstAvatar := "data:image/png;base64,YXZhdGFyLW9uZQ=="
	secondAvatar := "data:image/png;base64,YXZhdGFyLXR3bw=="

	updated := patchJSON(t, server, "/api/v1/auth/me/avatar", map[string]any{
		"avatar_url": firstAvatar,
	}, aliceToken)
	if updated["user"].(map[string]any)["avatar_url"] != firstAvatar {
		t.Fatalf("updated avatar = %v, want %q", updated["user"], firstAvatar)
	}
	me := getJSON(t, server, "/api/v1/auth/me", aliceToken)
	if me["user"].(map[string]any)["avatar_url"] != firstAvatar {
		t.Fatalf("persisted account avatar = %v, want %q", me["user"], firstAvatar)
	}

	projects := getJSON(t, server, "/api/v1/projects", adminToken)
	members := projects["projects"].([]any)[0].(map[string]any)["members"].([]any)
	if members[0].(map[string]any)["avatar_url"] != firstAvatar {
		t.Fatalf("project member avatar = %v, want %q", members[0], firstAvatar)
	}

	patchJSON(t, server, "/api/v1/auth/me/avatar", map[string]any{
		"avatar_url": secondAvatar,
	}, aliceToken)
	projects = getJSON(t, server, "/api/v1/projects", adminToken)
	members = projects["projects"].([]any)[0].(map[string]any)["members"].([]any)
	if members[0].(map[string]any)["avatar_url"] != secondAvatar {
		t.Fatalf("refreshed project member avatar = %v, want %q", members[0], secondAvatar)
	}
}

func TestAccountDisplayNamePersistsAndAppearsInUserDirectory(t *testing.T) {
	server := app.NewTestServer()
	aliceToken := login(t, server, "alice", "alice123")
	adminToken := login(t, server, "admin", "admin123")
	const displayName = "Alice 已更名"

	updated := patchJSON(t, server, "/api/v1/auth/me/profile", map[string]any{
		"display_name": displayName,
	}, aliceToken)
	if updated["user"].(map[string]any)["display_name"] != displayName {
		t.Fatalf("updated profile = %v, want display_name %q", updated["user"], displayName)
	}

	me := getJSON(t, server, "/api/v1/auth/me", aliceToken)
	if me["user"].(map[string]any)["display_name"] != displayName {
		t.Fatalf("persisted profile = %v, want display_name %q", me["user"], displayName)
	}

	users := getJSON(t, server, "/api/v1/users", adminToken)["users"].([]any)
	for _, item := range users {
		user := item.(map[string]any)
		if user["id"].(float64) == 2 && user["display_name"] != displayName {
			t.Fatalf("user directory entry = %v, want display_name %q", user, displayName)
		}
	}
}

func TestAuthRefreshIssuesTokenForActiveUser(t *testing.T) {
	server := app.NewTestServer()
	loginBody := postJSON(t, server, "/api/v1/auth/login", map[string]string{
		"username": "alice",
		"password": "alice123",
	}, "")
	oldToken := loginBody["token"].(string)

	refreshed := postJSON(t, server, "/api/v1/auth/refresh", map[string]any{}, oldToken)
	newToken := refreshed["token"].(string)
	if newToken == "" {
		t.Fatalf("refresh token is empty")
	}
	user := refreshed["user"].(map[string]any)
	if user["username"] != "alice" {
		t.Fatalf("refresh user = %v, want alice", user)
	}

	me := getJSON(t, server, "/api/v1/auth/me", newToken)
	if me["user"].(map[string]any)["username"] != "alice" {
		t.Fatalf("me after refresh = %v", me)
	}
}

func TestAuthRefreshRejectsDisabledUser(t *testing.T) {
	server := app.NewTestServer()
	adminToken := login(t, server, "admin", "admin123")
	bobToken := login(t, server, "bob", "bob123")

	patchJSON(t, server, "/api/v1/users/3/status", map[string]any{
		"status": "disabled",
	}, adminToken)
	resp := request(t, server, http.MethodPost, "/api/v1/auth/refresh", map[string]any{}, bobToken)
	if resp.Code != http.StatusUnauthorized {
		t.Fatalf("disabled user refresh status = %d, want 401; body = %s", resp.Code, resp.Body.String())
	}
}

func TestAdminCanCreateUserAndMemberCannot(t *testing.T) {
	server := app.NewTestServer()
	adminToken := login(t, server, "admin", "admin123")
	aliceToken := login(t, server, "alice", "alice123")

	created := postJSON(t, server, "/api/v1/users", map[string]any{
		"username":     "charlie",
		"display_name": "测试人员 Charlie",
		"email":        "charlie@example.local",
		"password":     "charlie123",
		"company_role": "member",
	}, adminToken)
	user := created["user"].(map[string]any)
	if user["username"] != "charlie" {
		t.Fatalf("created username = %v, want charlie", user["username"])
	}
	if user["status"] != "active" {
		t.Fatalf("created status = %v, want active", user["status"])
	}

	charlieToken := login(t, server, "charlie", "charlie123")
	me := getJSON(t, server, "/api/v1/auth/me", charlieToken)
	if me["user"].(map[string]any)["display_name"] != "测试人员 Charlie" {
		t.Fatalf("charlie display_name = %v", me["user"].(map[string]any)["display_name"])
	}

	users := getJSON(t, server, "/api/v1/users", adminToken)
	if len(users["users"].([]any)) != 4 {
		t.Fatalf("users = %v, want four users", users["users"])
	}

	duplicate := request(t, server, http.MethodPost, "/api/v1/users", map[string]any{
		"username":     "charlie",
		"display_name": "Duplicate Charlie",
		"email":        "charlie2@example.local",
		"password":     "charlie123",
	}, adminToken)
	if duplicate.Code != http.StatusConflict {
		t.Fatalf("duplicate user status = %d, want 409; body = %s", duplicate.Code, duplicate.Body.String())
	}

	forbidden := request(t, server, http.MethodPost, "/api/v1/users", map[string]any{
		"username":     "dora",
		"display_name": "Dora",
		"email":        "dora@example.local",
		"password":     "dora123",
	}, aliceToken)
	if forbidden.Code != http.StatusForbidden {
		t.Fatalf("member create user status = %d, want 403; body = %s", forbidden.Code, forbidden.Body.String())
	}
}

func TestAdminCanUpdateUserStatus(t *testing.T) {
	server := app.NewTestServer()
	adminToken := login(t, server, "admin", "admin123")
	aliceToken := login(t, server, "alice", "alice123")

	disabled := patchJSON(t, server, "/api/v1/users/3/status", map[string]any{
		"status": "disabled",
	}, adminToken)
	user := disabled["user"].(map[string]any)
	if user["id"] != float64(3) {
		t.Fatalf("updated user id = %v, want 3", user["id"])
	}
	if user["status"] != "disabled" {
		t.Fatalf("updated status = %v, want disabled", user["status"])
	}

	deniedLogin := request(t, server, http.MethodPost, "/api/v1/auth/login", map[string]string{
		"username": "bob",
		"password": "bob123",
	}, "")
	if deniedLogin.Code != http.StatusUnauthorized {
		t.Fatalf("disabled user login status = %d, want 401; body = %s", deniedLogin.Code, deniedLogin.Body.String())
	}

	forbidden := request(t, server, http.MethodPatch, "/api/v1/users/3/status", map[string]any{
		"status": "active",
	}, aliceToken)
	if forbidden.Code != http.StatusForbidden {
		t.Fatalf("member update user status = %d, want 403; body = %s", forbidden.Code, forbidden.Body.String())
	}

	selfDisable := request(t, server, http.MethodPatch, "/api/v1/users/1/status", map[string]any{
		"status": "disabled",
	}, adminToken)
	if selfDisable.Code != http.StatusBadRequest {
		t.Fatalf("self disable status = %d, want 400; body = %s", selfDisable.Code, selfDisable.Body.String())
	}

	enabled := patchJSON(t, server, "/api/v1/users/3/status", map[string]any{
		"status": "active",
	}, adminToken)
	if enabled["user"].(map[string]any)["status"] != "active" {
		t.Fatalf("enabled status = %v, want active", enabled["user"].(map[string]any)["status"])
	}
}

func TestGlobalSearchReturnsVisibleWorkItems(t *testing.T) {
	server := app.NewTestServer()
	adminToken := login(t, server, "admin", "admin123")
	aliceToken := login(t, server, "alice", "alice123")
	bobToken := login(t, server, "bob", "bob123")

	patchJSON(t, server, "/api/v1/projects/1", map[string]any{
		"name":        "Global Search Project",
		"code":        "GSEARCH",
		"description": "Searchable project body",
		"status":      "active",
	}, aliceToken)

	task := postJSON(t, server, "/api/v1/projects/1/tasks", map[string]any{
		"title":       "Global Search Payment Task",
		"description": "Searchable task body",
		"type":        "development",
		"priority":    "P1",
	}, aliceToken)
	taskID := int(task["task"].(map[string]any)["id"].(float64))
	bug := postJSON(t, server, "/api/v1/projects/1/bugs", map[string]any{
		"title":       "Global Search Payment BUG",
		"description": "Searchable bug body",
		"severity":    "major",
		"priority":    "P1",
	}, aliceToken)
	bugID := int(bug["bug"].(map[string]any)["id"].(float64))
	testCase := postJSON(t, server, "/api/v1/projects/1/test-cases", map[string]any{
		"title":        "Global Search Payment Case",
		"precondition": "Searchable case body",
		"priority":     "P1",
		"case_type":    "functional",
		"steps": []map[string]any{
			{"action": "Search", "expected_result": "Result is shown"},
		},
	}, aliceToken)
	caseID := int(testCase["test_case"].(map[string]any)["id"].(float64))

	privateProject := postJSON(t, server, "/api/v1/projects", map[string]string{
		"name": "Private Search Project",
		"code": "PRIVATESEARCH",
	}, adminToken)
	privateProjectID := int(privateProject["project"].(map[string]any)["id"].(float64))
	postJSON(t, server, "/api/v1/projects/"+itoa(privateProjectID)+"/tasks", map[string]any{
		"title":    "Global Search Private Task",
		"type":     "development",
		"priority": "P1",
	}, adminToken)

	aliceBody := getJSON(t, server, "/api/v1/search?q=global%20search", aliceToken)
	results := aliceBody["results"].([]any)
	assertSearchResult(t, results, "project", 1)
	assertSearchResult(t, results, "task", taskID)
	assertSearchResult(t, results, "bug", bugID)
	assertSearchResult(t, results, "test_case", caseID)
	assertNoSearchResult(t, results, "task", 2)

	bobBody := getJSON(t, server, "/api/v1/search?q=global%20search", bobToken)
	if len(bobBody["results"].([]any)) != 0 {
		t.Fatalf("bob search results = %v, want none", bobBody["results"])
	}
}

func TestBugRichTextUsesPlainTextOnlyAtSearchBoundaries(t *testing.T) {
	server := app.NewTestServer()
	aliceToken := login(t, server, "alice", "alice123")
	findResult := func(results []any, targetType string, targetID int) map[string]any {
		for _, item := range results {
			result := item.(map[string]any)
			if result["type"] == targetType && int(result["id"].(float64)) == targetID {
				return result
			}
		}
		return nil
	}

	managedDescription := `<div data-pm-rich-text="1"><h2>VisibleHeadingToken</h2><p>VisibleBodyToken <strong>加粗内容</strong></p><script>HiddenScriptToken</script><svg><text>HiddenSvgToken</text></svg></div>`
	managedSteps := `<div data-pm-rich-text="1"><ol><li>VisibleStepToken</li></ol><iframe>HiddenFrameToken</iframe><math><mi>HiddenMathToken</mi></math></div>`
	created := postJSON(t, server, "/api/v1/projects/1/bugs", map[string]any{
		"title":           "富文本搜索边界缺陷",
		"description":     managedDescription,
		"reproduce_steps": managedSteps,
		"severity":        "major",
		"priority":        "P2",
	}, aliceToken)
	bugID := int(created["bug"].(map[string]any)["id"].(float64))

	for _, keyword := range []string{"visibleheadingtoken", "visiblebodytoken", "visiblesteptoken"} {
		projectBody := getJSON(t, server, "/api/v1/projects/1/bugs?q="+keyword, aliceToken)
		projectBugs := projectBody["bugs"].([]any)
		if len(projectBugs) != 1 || int(projectBugs[0].(map[string]any)["id"].(float64)) != bugID {
			t.Fatalf("project bug search %q = %v, want rich-text bug %d", keyword, projectBugs, bugID)
		}
		if projectBugs[0].(map[string]any)["description"] != managedDescription {
			t.Fatalf("ordinary bug API description = %v, want managed HTML preserved for editing", projectBugs[0].(map[string]any)["description"])
		}

		globalBody := getJSON(t, server, "/api/v1/search?q="+keyword, aliceToken)
		result := findResult(globalBody["results"].([]any), "bug", bugID)
		if result == nil {
			t.Fatalf("global bug search %q = %v, want rich-text bug %d", keyword, globalBody["results"], bugID)
		}
		if result["description"] != "VisibleHeadingToken\nVisibleBodyToken 加粗内容" {
			t.Fatalf("global search description = %q, want readable plain text", result["description"])
		}
	}

	for _, keyword := range []string{"strong", "div", "hiddenscripttoken", "hiddenframetoken", "hiddensvgtoken", "hiddenmathtoken"} {
		projectBody := getJSON(t, server, "/api/v1/projects/1/bugs?q="+keyword, aliceToken)
		if len(projectBody["bugs"].([]any)) != 0 {
			t.Fatalf("project bug search %q matched HTML syntax or dangerous content: %v", keyword, projectBody["bugs"])
		}
		globalBody := getJSON(t, server, "/api/v1/search?q="+keyword, aliceToken)
		if findResult(globalBody["results"].([]any), "bug", bugID) != nil {
			t.Fatalf("global bug search %q matched HTML syntax or dangerous content: %v", keyword, globalBody["results"])
		}
	}

	legacyDescription := "legacy <tag> LegacyAngleToken"
	legacy := postJSON(t, server, "/api/v1/projects/1/bugs", map[string]any{
		"title":       "旧文本搜索边界缺陷",
		"description": legacyDescription,
		"severity":    "major",
		"priority":    "P2",
	}, aliceToken)
	legacyID := int(legacy["bug"].(map[string]any)["id"].(float64))
	legacyGlobal := getJSON(t, server, "/api/v1/search?q=legacyangletoken", aliceToken)
	legacyResult := findResult(legacyGlobal["results"].([]any), "bug", legacyID)
	if legacyResult == nil || legacyResult["description"] != legacyDescription {
		t.Fatalf("legacy global search result = %v, want literal angle-bracket text %q", legacyResult, legacyDescription)
	}
}

func TestBugRichTextManagedRootValidationAtAPIBoundaries(t *testing.T) {
	server := app.NewTestServer()
	aliceToken := login(t, server, "alice", "alice123")
	overDepth := `<div data-pm-rich-text="1">` + strings.Repeat("<span>", 300) + "OverDepthToken" + strings.Repeat("</span>", 300) + "</div>"
	cases := []struct {
		name           string
		value          string
		queryToken     string
		expected       string
		forbiddenToken string
	}{
		{
			name:       "trailing legacy text",
			value:      `<div data-pm-rich-text="1"><p>Visible</p></div>TrailingLegacyToken`,
			queryToken: "TrailingLegacyToken",
			expected:   `<div data-pm-rich-text="1"><p>Visible</p></div>TrailingLegacyToken`,
		},
		{
			name:       "duplicate marker",
			value:      `<div data-pm-rich-text="1" data-pm-rich-text="1"><p>DuplicateMarkerToken</p></div>`,
			queryToken: "DuplicateMarkerToken",
			expected:   `<div data-pm-rich-text="1" data-pm-rich-text="1"><p>DuplicateMarkerToken</p></div>`,
		},
		{
			name:       "duplicate mixed-value marker",
			value:      `<div data-pm-rich-text="1" data-pm-rich-text="MixedValueMarkerAttributeToken"><p>VisibleMixedMarker</p></div>`,
			queryToken: "MixedValueMarkerAttributeToken",
			expected:   `<div data-pm-rich-text="1" data-pm-rich-text="MixedValueMarkerAttributeToken"><p>VisibleMixedMarker</p></div>`,
		},
		{
			name:       "nested marker",
			value:      `<div data-pm-rich-text="1"><p>Outer</p><div data-pm-rich-text="1"><p>NestedMarkerToken</p></div></div>`,
			queryToken: "NestedMarkerToken",
			expected:   `<div data-pm-rich-text="1"><p>Outer</p><div data-pm-rich-text="1"><p>NestedMarkerToken</p></div></div>`,
		},
		{
			name:       "unclosed root",
			value:      `<div data-pm-rich-text="1"><p>UnclosedRootToken</p>`,
			queryToken: "UnclosedRootToken",
			expected:   `<div data-pm-rich-text="1"><p>UnclosedRootToken</p>`,
		},
		{
			name:       "over depth",
			value:      overDepth,
			queryToken: "OverDepthToken",
			expected:   overDepth,
		},
		{
			name:       "invalid tag-like text",
			value:      `<div data-pm-rich-text="1"><p>IllegalToken < broken > stays</p></div>`,
			queryToken: "broken",
			expected:   `IllegalToken < broken > stays`,
		},
		{
			name:           "nested dangerous subtree",
			value:          `<div data-pm-rich-text="1"><script><style>DangerousNestedToken</style></script><p>SafeDangerousBoundary</p></div>`,
			queryToken:     "SafeDangerousBoundary",
			expected:       "SafeDangerousBoundary",
			forbiddenToken: "DangerousNestedToken",
		},
		{
			name:       "case insensitive tags",
			value:      `<DIV DATA-PM-RICH-TEXT="1"><P>UpperCaseToken</P></DIV>`,
			queryToken: "UpperCaseToken",
			expected:   "UpperCaseToken",
		},
		{
			name:           "self closing dangerous start",
			value:          `<div data-pm-rich-text="1"><p>BeforeSelfClose</p><script/>HiddenSelfClosingToken</script><p>AfterSelfClose</p></div>`,
			queryToken:     "AfterSelfClose",
			expected:       "BeforeSelfClose\nAfterSelfClose",
			forbiddenToken: "HiddenSelfClosingToken",
		},
		{
			name:       "entities and breaks",
			value:      `<div data-pm-rich-text="1"><p>EntityToken &lt;literal&gt; &amp;<br>NextLine</p></div>`,
			queryToken: "literal",
			expected:   "EntityToken <literal> &\nNextLine",
		},
		{
			name:       "nested div preserves following blocks",
			value:      `<div data-pm-rich-text="1"><div>Inner</div><p>AfterToken</p></div>`,
			queryToken: "AfterToken",
			expected:   "Inner\nAfterToken",
		},
	}

	for index, testCase := range cases {
		t.Run(testCase.name, func(t *testing.T) {
			created := postJSON(t, server, "/api/v1/projects/1/bugs", map[string]any{
				"title":       "Strict rich root case " + itoa(index),
				"description": testCase.value,
				"severity":    "major",
				"priority":    "P2",
			}, aliceToken)
			bugID := int(created["bug"].(map[string]any)["id"].(float64))

			projectBody := getJSON(t, server, "/api/v1/projects/1/bugs?q="+strings.ToLower(testCase.queryToken), aliceToken)
			projectBugs := projectBody["bugs"].([]any)
			if len(projectBugs) != 1 || int(projectBugs[0].(map[string]any)["id"].(float64)) != bugID {
				t.Fatalf("%s project search = %v, want bug %d", testCase.name, projectBugs, bugID)
			}
			globalBody := getJSON(t, server, "/api/v1/search?q="+strings.ToLower(testCase.queryToken), aliceToken)
			var result map[string]any
			for _, item := range globalBody["results"].([]any) {
				candidate := item.(map[string]any)
				if candidate["type"] == "bug" && int(candidate["id"].(float64)) == bugID {
					result = candidate
					break
				}
			}
			if result == nil || result["description"] != testCase.expected {
				t.Fatalf("%s global result = %v, want description %q", testCase.name, result, testCase.expected)
			}

			if testCase.forbiddenToken != "" {
				forbiddenProject := getJSON(t, server, "/api/v1/projects/1/bugs?q="+strings.ToLower(testCase.forbiddenToken), aliceToken)
				if len(forbiddenProject["bugs"].([]any)) != 0 {
					t.Fatalf("%s project search leaked dangerous content: %v", testCase.name, forbiddenProject["bugs"])
				}
				forbiddenGlobal := getJSON(t, server, "/api/v1/search?q="+strings.ToLower(testCase.forbiddenToken), aliceToken)
				for _, item := range forbiddenGlobal["results"].([]any) {
					candidate := item.(map[string]any)
					if candidate["type"] == "bug" && int(candidate["id"].(float64)) == bugID {
						t.Fatalf("%s global search leaked dangerous content: %v", testCase.name, candidate)
					}
				}
			}
		})
	}
}

func TestProjectApprovalsCreateReviewAndMaterializeProject(t *testing.T) {
	server := app.NewTestServer()
	adminToken := login(t, server, "admin", "admin123")
	bobToken := login(t, server, "bob", "bob123")

	created := postJSON(t, server, "/api/v1/project-approvals", map[string]any{
		"name":        "Mobile Client Revamp",
		"code":        "MCR",
		"description": "移动端体验改版，需要独立项目管理。",
	}, bobToken)
	approval := created["approval"].(map[string]any)
	approvalID := int(approval["id"].(float64))
	assertNumber(t, approval["applicant_id"], 3)
	if approval["status"] != "pending" {
		t.Fatalf("approval status = %v, want pending", approval["status"])
	}

	bobList := getJSON(t, server, "/api/v1/project-approvals", bobToken)
	if len(bobList["approvals"].([]any)) != 1 {
		t.Fatalf("bob approvals = %v, want own approval", bobList["approvals"])
	}
	adminList := getJSON(t, server, "/api/v1/project-approvals", adminToken)
	if len(adminList["approvals"].([]any)) != 1 {
		t.Fatalf("admin approvals = %v, want all approvals", adminList["approvals"])
	}

	forbidden := request(t, server, http.MethodPost, "/api/v1/project-approvals/"+itoa(approvalID)+"/review", map[string]any{
		"status":         "approved",
		"review_comment": "self approve",
	}, bobToken)
	if forbidden.Code != http.StatusForbidden {
		t.Fatalf("member review status = %d, want 403; body = %s", forbidden.Code, forbidden.Body.String())
	}

	reviewed := postJSON(t, server, "/api/v1/project-approvals/"+itoa(approvalID)+"/review", map[string]any{
		"status":         "approved",
		"review_comment": "同意立项",
	}, adminToken)
	approved := reviewed["approval"].(map[string]any)
	assertNumber(t, approved["reviewer_id"], 1)
	if approved["status"] != "approved" {
		t.Fatalf("approved status = %v, want approved", approved["status"])
	}
	project := reviewed["project"].(map[string]any)
	assertNumber(t, project["owner_id"], 3)
	if project["code"] != "MCR" {
		t.Fatalf("project code = %v, want MCR", project["code"])
	}
	assertNumber(t, approved["project_id"], int(project["id"].(float64)))

	bobProjects := getJSON(t, server, "/api/v1/projects", bobToken)
	assertProjectVisible(t, bobProjects["projects"].([]any), int(project["id"].(float64)), "Mobile Client Revamp")

	repeat := request(t, server, http.MethodPost, "/api/v1/project-approvals/"+itoa(approvalID)+"/review", map[string]any{
		"status": "rejected",
	}, adminToken)
	if repeat.Code != http.StatusBadRequest {
		t.Fatalf("repeat review status = %d, want 400; body = %s", repeat.Code, repeat.Body.String())
	}
}

func TestProjectVisibilityUsesMembershipBoundary(t *testing.T) {
	server := app.NewTestServer()
	adminToken := login(t, server, "admin", "admin123")
	aliceToken := login(t, server, "alice", "alice123")
	bobToken := login(t, server, "bob", "bob123")

	project := postJSON(t, server, "/api/v1/projects", map[string]string{
		"name":        "移动端重构",
		"code":        "MOBILE",
		"description": "Flutter shell replacement",
	}, adminToken)
	projectID := int(project["project"].(map[string]any)["id"].(float64))

	postJSON(t, server, "/api/v1/projects/"+itoa(projectID)+"/members", map[string]any{
		"user_id": 2,
		"role":    "tester",
	}, adminToken)

	aliceProjects := getJSON(t, server, "/api/v1/projects", aliceToken)
	if len(aliceProjects["projects"].([]any)) != 2 {
		t.Fatalf("alice visible projects = %v, want 2", aliceProjects["projects"])
	}

	bobProjects := getJSON(t, server, "/api/v1/projects", bobToken)
	if len(bobProjects["projects"].([]any)) != 0 {
		t.Fatalf("bob visible projects = %v, want 0", bobProjects["projects"])
	}

	resp := request(t, server, http.MethodGet, "/api/v1/projects/"+itoa(projectID), nil, bobToken)
	if resp.Code != http.StatusForbidden {
		t.Fatalf("bob project detail status = %d, want %d", resp.Code, http.StatusForbidden)
	}
}

func TestAdminCanCreateProjectWith20MBImage(t *testing.T) {
	server := app.NewTestServer()
	adminToken := login(t, server, "admin", "admin123")
	imageData := "data:image/png;base64," + base64.StdEncoding.EncodeToString(make([]byte, 20<<20))

	created := postJSON(t, server, "/api/v1/projects", map[string]any{
		"name":        "Image Project",
		"code":        "IMAGE",
		"description": "Created from the project dialog",
		"image_data":  imageData,
	}, adminToken)
	project := created["project"].(map[string]any)
	if project["image_data"] != imageData {
		t.Fatal("created project image differs from the submitted image")
	}

	projectID := int(project["id"].(float64))
	detail := getJSON(t, server, "/api/v1/projects/"+itoa(projectID), adminToken)
	if detail["project"].(map[string]any)["image_data"] != imageData {
		t.Fatal("created project image_data was not persisted")
	}
}

func TestProjectGroupsRespectProjectVisibility(t *testing.T) {
	server := app.NewTestServer()
	adminToken := login(t, server, "admin", "admin123")
	aliceToken := login(t, server, "alice", "alice123")
	bobToken := login(t, server, "bob", "bob123")

	hiddenProject := postJSON(t, server, "/api/v1/projects", map[string]string{
		"name":        "Hidden Platform",
		"code":        "HIDDEN",
		"description": "Only admins can see this project",
	}, adminToken)
	hiddenProjectID := int(hiddenProject["project"].(map[string]any)["id"].(float64))

	postJSON(t, server, "/api/v1/projects/1/tasks", map[string]any{
		"title":       "Visible portfolio task",
		"type":        "development",
		"priority":    "P1",
		"assignee_id": 2,
	}, aliceToken)
	postJSON(t, server, "/api/v1/projects/"+itoa(hiddenProjectID)+"/tasks", map[string]any{
		"title":    "Hidden portfolio task",
		"type":     "development",
		"priority": "P1",
	}, adminToken)

	group := postJSON(t, server, "/api/v1/project-groups", map[string]string{
		"name":        "研发平台项目集",
		"code":        "RDP",
		"description": "Platform delivery portfolio",
	}, adminToken)
	groupID := int(group["project_group"].(map[string]any)["id"].(float64))
	postJSON(t, server, "/api/v1/project-groups/"+itoa(groupID)+"/projects", map[string]any{
		"project_id": 1,
	}, adminToken)
	postJSON(t, server, "/api/v1/project-groups/"+itoa(groupID)+"/projects", map[string]any{
		"project_id": hiddenProjectID,
	}, adminToken)

	adminList := getJSON(t, server, "/api/v1/project-groups", adminToken)
	adminGroups := adminList["project_groups"].([]any)
	if len(adminGroups) != 1 {
		t.Fatalf("admin project groups = %v, want one group", adminGroups)
	}
	adminSummary := adminGroups[0].(map[string]any)
	assertNumber(t, adminSummary["project_count"], 2)
	assertNumber(t, adminSummary["open_task_count"], 2)

	aliceList := getJSON(t, server, "/api/v1/project-groups", aliceToken)
	aliceGroups := aliceList["project_groups"].([]any)
	if len(aliceGroups) != 1 {
		t.Fatalf("alice project groups = %v, want one visible group", aliceGroups)
	}
	aliceSummary := aliceGroups[0].(map[string]any)
	assertNumber(t, aliceSummary["project_count"], 1)
	assertNumber(t, aliceSummary["open_task_count"], 1)

	detail := getJSON(t, server, "/api/v1/project-groups/"+itoa(groupID), aliceToken)
	projects := detail["projects"].([]any)
	if len(projects) != 1 {
		t.Fatalf("alice project group projects = %v, want only visible project", projects)
	}
	assertNumber(t, projects[0].(map[string]any)["id"], 1)

	bobList := getJSON(t, server, "/api/v1/project-groups", bobToken)
	if len(bobList["project_groups"].([]any)) != 0 {
		t.Fatalf("bob project groups = %v, want none", bobList["project_groups"])
	}

	forbiddenCreate := request(t, server, http.MethodPost, "/api/v1/project-groups", map[string]string{
		"name": "Team local group",
		"code": "TEAM",
	}, aliceToken)
	if forbiddenCreate.Code != http.StatusForbidden {
		t.Fatalf("member project group create status = %d, want 403", forbiddenCreate.Code)
	}
	forbiddenAdd := request(t, server, http.MethodPost, "/api/v1/project-groups/"+itoa(groupID)+"/projects", map[string]any{
		"project_id": 1,
	}, aliceToken)
	if forbiddenAdd.Code != http.StatusForbidden {
		t.Fatalf("member project group add-project status = %d, want 403", forbiddenAdd.Code)
	}
}

func TestProjectOwnerCanAddMember(t *testing.T) {
	server := app.NewTestServer()
	adminToken := login(t, server, "admin", "admin123")
	aliceToken := login(t, server, "alice", "alice123")

	postJSON(t, server, "/api/v1/projects/1/members", map[string]any{
		"user_id": 3,
		"role":    "developer",
	}, aliceToken)

	bobToken := login(t, server, "bob", "bob123")
	bobProjects := getJSON(t, server, "/api/v1/projects", bobToken)
	if len(bobProjects["projects"].([]any)) != 1 {
		t.Fatalf("bob visible projects after owner assignment = %v, want 1", bobProjects["projects"])
	}

	resp := request(t, server, http.MethodPost, "/api/v1/projects/1/members", map[string]any{
		"user_id": 2,
		"role":    "tester",
	}, bobToken)
	if resp.Code != http.StatusForbidden {
		t.Fatalf("developer member assignment status = %d, want %d", resp.Code, http.StatusForbidden)
	}

	adminProjects := getJSON(t, server, "/api/v1/projects", adminToken)
	if len(adminProjects["projects"].([]any)) != 1 {
		t.Fatalf("admin visible projects = %v, want 1", adminProjects["projects"])
	}
}

func TestProjectListIncludesMemberSummariesAndParticipatingScope(t *testing.T) {
	server := app.NewTestServer()
	adminToken := login(t, server, "admin", "admin123")
	aliceToken := login(t, server, "alice", "alice123")

	all := getJSON(t, server, "/api/v1/projects", adminToken)
	project := all["projects"].([]any)[0].(map[string]any)
	if project["member_count"] != float64(1) {
		t.Fatalf("member_count = %v, want 1", project["member_count"])
	}
	members := project["members"].([]any)
	if members[0].(map[string]any)["display_name"] != "项目负责人 Alice" {
		t.Fatalf("members = %v", members)
	}

	adminParticipating := getJSON(t, server, "/api/v1/projects?scope=participating", adminToken)
	if len(adminParticipating["projects"].([]any)) != 0 {
		t.Fatalf("admin has no explicit project membership: %v", adminParticipating["projects"])
	}
	aliceParticipating := getJSON(t, server, "/api/v1/projects?scope=participating", aliceToken)
	if len(aliceParticipating["projects"].([]any)) != 1 {
		t.Fatalf("alice participating projects = %v, want one", aliceParticipating["projects"])
	}

	invalid := request(t, server, http.MethodGet, "/api/v1/projects?scope=invalid", nil, adminToken)
	if invalid.Code != http.StatusBadRequest {
		t.Fatalf("invalid scope status = %d, want 400", invalid.Code)
	}
}

func TestOnlyAdminCanDeleteProject(t *testing.T) {
	server := app.NewTestServer()
	adminToken := login(t, server, "admin", "admin123")
	bobToken := login(t, server, "bob", "bob123")
	created := postJSON(t, server, "/api/v1/projects", map[string]any{
		"name": "待删除测试项目",
		"code": "DELETE-ME",
	}, adminToken)
	projectID := int(created["project"].(map[string]any)["id"].(float64))
	path := "/api/v1/projects/" + itoa(projectID)

	if resp := request(t, server, http.MethodDelete, path, nil, bobToken); resp.Code != http.StatusForbidden {
		t.Fatalf("member delete status = %d, want 403", resp.Code)
	}
	if resp := request(t, server, http.MethodDelete, path, nil, adminToken); resp.Code != http.StatusOK {
		t.Fatalf("admin delete status = %d, want 200; body = %s", resp.Code, resp.Body.String())
	}
	if resp := request(t, server, http.MethodGet, path, nil, adminToken); resp.Code != http.StatusNotFound {
		t.Fatalf("deleted detail status = %d, want 404", resp.Code)
	}
	projects := getJSON(t, server, "/api/v1/projects", adminToken)["projects"].([]any)
	for _, item := range projects {
		if item.(map[string]any)["code"] == "DELETE-ME" {
			t.Fatal("deleted project remained visible")
		}
	}
	if resp := request(t, server, http.MethodDelete, path, nil, adminToken); resp.Code != http.StatusNotFound {
		t.Fatalf("repeated delete status = %d, want 404", resp.Code)
	}
}

func TestProjectOwnerCanUpdateProject(t *testing.T) {
	server := app.NewTestServer()
	adminToken := login(t, server, "admin", "admin123")
	aliceToken := login(t, server, "alice", "alice123")
	bobToken := login(t, server, "bob", "bob123")
	imageData := "data:image/png;base64,iVBORw0KGgo="

	updated := patchJSON(t, server, "/api/v1/projects/1", map[string]any{
		"name":        "内部项目管理平台",
		"code":        "ipms-next",
		"description": "进入基础信息维护阶段",
		"image_data":  imageData,
		"status":      "archived",
	}, aliceToken)
	project := updated["project"].(map[string]any)
	if project["name"] != "内部项目管理平台" {
		t.Fatalf("project name = %v, want 内部项目管理平台", project["name"])
	}
	if project["code"] != "IPMS-NEXT" {
		t.Fatalf("project code = %v, want IPMS-NEXT", project["code"])
	}
	if project["status"] != "archived" {
		t.Fatalf("project status = %v, want archived", project["status"])
	}
	if project["image_data"] != imageData {
		t.Fatalf("project image_data = %v, want uploaded image", project["image_data"])
	}

	detail := getJSON(t, server, "/api/v1/projects/1", aliceToken)
	if detail["project"].(map[string]any)["description"] != "进入基础信息维护阶段" {
		t.Fatalf("project description = %v", detail["project"].(map[string]any)["description"])
	}
	if detail["project"].(map[string]any)["image_data"] != imageData {
		t.Fatalf("project image_data was not persisted")
	}

	postJSON(t, server, "/api/v1/projects/1/members", map[string]any{
		"user_id": 3,
		"role":    "developer",
	}, aliceToken)
	forbidden := request(t, server, http.MethodPatch, "/api/v1/projects/1", map[string]any{
		"name":   "Bob rename",
		"code":   "BOB",
		"status": "active",
	}, bobToken)
	if forbidden.Code != http.StatusForbidden {
		t.Fatalf("developer project update status = %d, want 403; body = %s", forbidden.Code, forbidden.Body.String())
	}

	invalid := request(t, server, http.MethodPatch, "/api/v1/projects/1", map[string]any{
		"name":   "Invalid status",
		"code":   "BAD",
		"status": "deleted",
	}, aliceToken)
	if invalid.Code != http.StatusBadRequest {
		t.Fatalf("invalid project status = %d, want 400; body = %s", invalid.Code, invalid.Body.String())
	}

	invalidImage := request(t, server, http.MethodPatch, "/api/v1/projects/1", map[string]any{
		"name":        "内部项目管理平台",
		"code":        "IPMS-NEXT",
		"description": "进入基础信息维护阶段",
		"image_data":  "data:text/plain;base64,SGVsbG8=",
		"status":      "archived",
	}, aliceToken)
	if invalidImage.Code != http.StatusBadRequest {
		t.Fatalf("invalid project image status = %d, want 400", invalidImage.Code)
	}

	adminUpdated := patchJSON(t, server, "/api/v1/projects/1", map[string]any{
		"name":        "内部项目管理系统",
		"code":        "IPMS",
		"description": "管理员恢复项目状态",
		"status":      "active",
	}, adminToken)
	if adminUpdated["project"].(map[string]any)["status"] != "active" {
		t.Fatalf("admin updated status = %v, want active", adminUpdated["project"].(map[string]any)["status"])
	}
}

func TestProjectOwnerCanUpdateAndRemoveMembers(t *testing.T) {
	server := app.NewTestServer()
	aliceToken := login(t, server, "alice", "alice123")
	bobToken := login(t, server, "bob", "bob123")

	created := postJSON(t, server, "/api/v1/projects/1/members", map[string]any{
		"user_id": 3,
		"role":    "developer",
	}, aliceToken)
	memberID := int(created["member"].(map[string]any)["id"].(float64))

	updated := patchJSON(t, server, "/api/v1/projects/1/members/"+itoa(memberID), map[string]any{
		"role": "tester",
	}, aliceToken)
	if updated["member"].(map[string]any)["role"] != "tester" {
		t.Fatalf("updated member role = %v, want tester", updated["member"].(map[string]any)["role"])
	}

	invalid := request(t, server, http.MethodPatch, "/api/v1/projects/1/members/"+itoa(memberID), map[string]any{
		"role": "hacker",
	}, aliceToken)
	if invalid.Code != http.StatusBadRequest {
		t.Fatalf("invalid role status = %d, want 400; body = %s", invalid.Code, invalid.Body.String())
	}

	forbidden := request(t, server, http.MethodPatch, "/api/v1/projects/1/members/"+itoa(memberID), map[string]any{
		"role": "observer",
	}, bobToken)
	if forbidden.Code != http.StatusForbidden {
		t.Fatalf("developer update member status = %d, want 403; body = %s", forbidden.Code, forbidden.Body.String())
	}

	removed := deleteJSON(t, server, "/api/v1/projects/1/members/"+itoa(memberID), aliceToken)
	if removed["member"].(map[string]any)["id"] != float64(memberID) {
		t.Fatalf("removed member = %v, want id %d", removed["member"], memberID)
	}

	bobProjects := getJSON(t, server, "/api/v1/projects", bobToken)
	if len(bobProjects["projects"].([]any)) != 0 {
		t.Fatalf("bob visible projects after removal = %v, want none", bobProjects["projects"])
	}

	selfOwnerRemoval := request(t, server, http.MethodDelete, "/api/v1/projects/1/members/1", nil, aliceToken)
	if selfOwnerRemoval.Code != http.StatusBadRequest {
		t.Fatalf("last owner removal status = %d, want 400; body = %s", selfOwnerRemoval.Code, selfOwnerRemoval.Body.String())
	}

	selfOwnerDemotion := request(t, server, http.MethodPatch, "/api/v1/projects/1/members/1", map[string]any{
		"role": "tester",
	}, aliceToken)
	if selfOwnerDemotion.Code != http.StatusBadRequest {
		t.Fatalf("last owner demotion status = %d, want 400; body = %s", selfOwnerDemotion.Code, selfOwnerDemotion.Body.String())
	}
}

func TestProjectOwnerManagesModulesVersionsAndActivity(t *testing.T) {
	server := app.NewTestServer()
	aliceToken := login(t, server, "alice", "alice123")

	module := postJSON(t, server, "/api/v1/projects/1/modules", map[string]any{
		"name":       "任务管理",
		"sort_order": 10,
	}, aliceToken)
	if module["module"].(map[string]any)["name"] != "任务管理" {
		t.Fatalf("module name = %v, want 任务管理", module["module"].(map[string]any)["name"])
	}

	version := postJSON(t, server, "/api/v1/projects/1/versions", map[string]any{
		"name":        "v0.2",
		"description": "任务与 BUG 本地闭环",
	}, aliceToken)
	if version["version"].(map[string]any)["name"] != "v0.2" {
		t.Fatalf("version name = %v, want v0.2", version["version"].(map[string]any)["name"])
	}

	modules := getJSON(t, server, "/api/v1/projects/1/modules", aliceToken)
	if len(modules["modules"].([]any)) < 2 {
		t.Fatalf("modules = %v, want seeded module plus created module", modules["modules"])
	}

	logs := getJSON(t, server, "/api/v1/projects/1/activity-logs", aliceToken)
	if len(logs["activity_logs"].([]any)) < 2 {
		t.Fatalf("activity logs = %v, want module and version entries", logs["activity_logs"])
	}
}

func TestProjectOwnerCanUpdateModulesAndVersions(t *testing.T) {
	server := app.NewTestServer()
	aliceToken := login(t, server, "alice", "alice123")
	bobToken := login(t, server, "bob", "bob123")

	module := postJSON(t, server, "/api/v1/projects/1/modules", map[string]any{
		"name":       "报表中心",
		"sort_order": 30,
	}, aliceToken)
	moduleID := int(module["module"].(map[string]any)["id"].(float64))

	updatedModule := patchJSON(t, server, "/api/v1/projects/1/modules/"+itoa(moduleID), map[string]any{
		"name":       "报表与统计",
		"sort_order": 5,
	}, aliceToken)
	if updatedModule["module"].(map[string]any)["name"] != "报表与统计" {
		t.Fatalf("updated module name = %v, want 报表与统计", updatedModule["module"].(map[string]any)["name"])
	}
	if updatedModule["module"].(map[string]any)["sort_order"] != float64(5) {
		t.Fatalf("updated module sort_order = %v, want 5", updatedModule["module"].(map[string]any)["sort_order"])
	}

	forbiddenModule := request(t, server, http.MethodPatch, "/api/v1/projects/1/modules/"+itoa(moduleID), map[string]any{
		"name":       "Bob 模块",
		"sort_order": 50,
	}, bobToken)
	if forbiddenModule.Code != http.StatusForbidden {
		t.Fatalf("developer module update status = %d, want 403; body = %s", forbiddenModule.Code, forbiddenModule.Body.String())
	}

	version := postJSON(t, server, "/api/v1/projects/1/versions", map[string]any{
		"name":         "v0.9",
		"description":  "灰度版本",
		"status":       "planning",
		"release_date": "2026-08-01",
	}, aliceToken)
	versionID := int(version["version"].(map[string]any)["id"].(float64))

	updatedVersion := patchJSON(t, server, "/api/v1/projects/1/versions/"+itoa(versionID), map[string]any{
		"name":         "v1.0",
		"description":  "正式版本",
		"status":       "active",
		"release_date": "2026-09-01",
	}, aliceToken)
	updated := updatedVersion["version"].(map[string]any)
	if updated["name"] != "v1.0" || updated["status"] != "active" || updated["release_date"] != "2026-09-01" {
		t.Fatalf("updated version = %v, want v1.0 active 2026-09-01", updated)
	}

	invalidVersion := request(t, server, http.MethodPatch, "/api/v1/projects/1/versions/"+itoa(versionID), map[string]any{
		"name":   "v1.0",
		"status": "deleted",
	}, aliceToken)
	if invalidVersion.Code != http.StatusBadRequest {
		t.Fatalf("invalid version status = %d, want 400; body = %s", invalidVersion.Code, invalidVersion.Body.String())
	}
}

func TestVersionDateSettingCreateUpdateAndStaleConflict(t *testing.T) {
	server := app.NewTestServer()
	aliceToken := login(t, server, "alice", "alice123")

	created := postJSON(t, server, "/api/v1/projects/1/versions", map[string]any{
		"name":         "v-date-atomic",
		"description":  "atomic create",
		"status":       "planning",
		"release_date": "2099-09-01",
		"date_setting": map[string]any{
			"end_at":  "2099-10-01T18:00",
			"version": 0,
		},
	}, aliceToken)
	version := created["version"].(map[string]any)
	versionID := int(version["id"].(float64))
	if version["release_date"] != "2099-10-01" {
		t.Fatalf("created release_date = %v, want date_setting end date", version["release_date"])
	}
	settingPath := "/api/v1/date-settings/project_version/" + itoa(versionID) + "/release_date"
	createdSetting := getJSON(t, server, settingPath, aliceToken)["date_setting"].(map[string]any)
	if createdSetting["end_at"] != "2099-10-01T18:00:00+08:00" || createdSetting["version"] != float64(1) {
		t.Fatalf("created date setting = %v", createdSetting)
	}

	updated := patchJSON(t, server, "/api/v1/projects/1/versions/"+itoa(versionID), map[string]any{
		"name":         "v-date-atomic-updated",
		"description":  "atomic update",
		"status":       "active",
		"release_date": "2099-09-02",
		"date_setting": map[string]any{
			"end_at":  "2099-10-02T20:30",
			"version": 1,
		},
	}, aliceToken)["version"].(map[string]any)
	if updated["name"] != "v-date-atomic-updated" || updated["release_date"] != "2099-10-02" {
		t.Fatalf("updated version = %v", updated)
	}
	updatedSetting := getJSON(t, server, settingPath, aliceToken)["date_setting"].(map[string]any)
	if updatedSetting["end_at"] != "2099-10-02T20:30:00+08:00" || updatedSetting["version"] != float64(2) {
		t.Fatalf("updated date setting = %v", updatedSetting)
	}

	stale := request(t, server, http.MethodPatch, "/api/v1/projects/1/versions/"+itoa(versionID), map[string]any{
		"name":         "must-not-commit",
		"description":  "stale",
		"status":       "archived",
		"release_date": "2099-09-03",
		"date_setting": map[string]any{
			"end_at":  "2099-10-03T09:00",
			"version": 1,
		},
	}, aliceToken)
	if stale.Code != http.StatusConflict {
		t.Fatalf("stale version date status = %d, want 409; body=%s", stale.Code, stale.Body.String())
	}
	staleBody := decodeObject(t, stale.Body.Bytes())
	if staleBody["error"] != "date_setting_conflict" || staleBody["message"] != "日期设置已被其他人修改，请刷新后重试" {
		t.Fatalf("stale version date error = %v", staleBody)
	}
	afterStale := getJSON(t, server, "/api/v1/projects/1/versions", aliceToken)["versions"].([]any)
	for _, item := range afterStale {
		candidate := item.(map[string]any)
		if int(candidate["id"].(float64)) == versionID {
			if candidate["name"] != "v-date-atomic-updated" || candidate["release_date"] != "2099-10-02" {
				t.Fatalf("stale PATCH partially mutated version = %v", candidate)
			}
		}
	}
	afterStaleSetting := getJSON(t, server, settingPath, aliceToken)["date_setting"].(map[string]any)
	if afterStaleSetting["end_at"] != "2099-10-02T20:30:00+08:00" || afterStaleSetting["version"] != float64(2) {
		t.Fatalf("stale PATCH mutated date setting = %v", afterStaleSetting)
	}
}

func TestTaskLifecycleAndPermissions(t *testing.T) {
	server := app.NewTestServer()
	aliceToken := login(t, server, "alice", "alice123")
	bobToken := login(t, server, "bob", "bob123")

	postJSON(t, server, "/api/v1/projects/1/members", map[string]any{
		"user_id": 3,
		"role":    "developer",
	}, aliceToken)

	task := postJSON(t, server, "/api/v1/projects/1/tasks", map[string]any{
		"title":       "实现任务状态流转",
		"description": "支持 todo 到 in_progress",
		"type":        "development",
		"priority":    "P1",
		"module_id":   1,
		"version_id":  1,
		"assignee_id": 3,
	}, aliceToken)
	taskID := int(task["task"].(map[string]any)["id"].(float64))

	tasks := getJSON(t, server, "/api/v1/projects/1/tasks", bobToken)
	if len(tasks["tasks"].([]any)) != 1 {
		t.Fatalf("bob tasks = %v, want one visible task", tasks["tasks"])
	}

	detail := getJSON(t, server, "/api/v1/tasks/"+itoa(taskID), bobToken)
	if detail["task"].(map[string]any)["title"] != "实现任务状态流转" {
		t.Fatalf("task title = %v, want 实现任务状态流转", detail["task"].(map[string]any)["title"])
	}

	status := patchJSON(t, server, "/api/v1/tasks/"+itoa(taskID)+"/status", map[string]any{
		"status": "in_progress",
	}, bobToken)
	if status["task"].(map[string]any)["status"] != "in_progress" {
		t.Fatalf("task status = %v, want in_progress", status["task"].(map[string]any)["status"])
	}

	assignee := patchJSON(t, server, "/api/v1/tasks/"+itoa(taskID)+"/assignee", map[string]any{
		"assignee_id": 2,
	}, aliceToken)
	if int(assignee["task"].(map[string]any)["assignee_id"].(float64)) != 2 {
		t.Fatalf("task assignee = %v, want 2", assignee["task"].(map[string]any)["assignee_id"])
	}

	outsiderToken := login(t, server, "admin", "admin123")
	project := postJSON(t, server, "/api/v1/projects", map[string]string{
		"name": "隔离项目",
		"code": "ISO",
	}, outsiderToken)
	projectID := int(project["project"].(map[string]any)["id"].(float64))
	isolatedTask := postJSON(t, server, "/api/v1/projects/"+itoa(projectID)+"/tasks", map[string]any{
		"title":       "隔离任务",
		"type":        "development",
		"priority":    "P2",
		"assignee_id": 1,
	}, outsiderToken)
	isolatedTaskID := int(isolatedTask["task"].(map[string]any)["id"].(float64))
	resp := request(t, server, http.MethodGet, "/api/v1/tasks/"+itoa(isolatedTaskID), nil, bobToken)
	if resp.Code != http.StatusForbidden {
		t.Fatalf("bob isolated task status = %d, want %d", resp.Code, http.StatusForbidden)
	}
}

func TestTaskListReturnsEachTasksOwnCommentCount(t *testing.T) {
	server := app.NewTestServer()
	aliceToken := login(t, server, "alice", "alice123")

	parent := postJSON(t, server, "/api/v1/projects/1/tasks", map[string]any{
		"title":    "Parent with comments",
		"type":     "development",
		"priority": "P2",
	}, aliceToken)
	parentID := int(parent["task"].(map[string]any)["id"].(float64))
	child := postJSON(t, server, "/api/v1/projects/1/tasks", map[string]any{
		"title":          "Child with comment",
		"type":           "development",
		"priority":       "P2",
		"parent_task_id": parentID,
	}, aliceToken)
	childID := int(child["task"].(map[string]any)["id"].(float64))
	empty := postJSON(t, server, "/api/v1/projects/1/tasks", map[string]any{
		"title":    "Task without comments",
		"type":     "development",
		"priority": "P2",
	}, aliceToken)
	emptyID := int(empty["task"].(map[string]any)["id"].(float64))

	postJSON(t, server, "/api/v1/tasks/"+itoa(parentID)+"/comments", map[string]any{
		"content": "Parent comment one",
	}, aliceToken)
	postJSON(t, server, "/api/v1/tasks/"+itoa(parentID)+"/comments", map[string]any{
		"content": "Parent comment two",
	}, aliceToken)
	postJSON(t, server, "/api/v1/tasks/"+itoa(childID)+"/comments", map[string]any{
		"content": "Child comment",
	}, aliceToken)

	expectedCounts := map[int]int{
		parentID: 2,
		childID:  1,
		emptyID:  0,
	}
	tasks := getJSON(t, server, "/api/v1/projects/1/tasks", aliceToken)["tasks"].([]any)
	if len(tasks) != len(expectedCounts) {
		t.Fatalf("tasks = %v, want exactly parent, child, and no-comment task", tasks)
	}
	for _, item := range tasks {
		task := item.(map[string]any)
		taskID := int(task["id"].(float64))
		want, ok := expectedCounts[taskID]
		if !ok {
			t.Fatalf("unexpected task id %d in %v", taskID, tasks)
		}
		commentCount, ok := task["comment_count"].(float64)
		if !ok {
			t.Fatalf("task %d comment_count = %v (%T), want %d", taskID, task["comment_count"], task["comment_count"], want)
		}
		if int(commentCount) != want {
			t.Fatalf("task %d comment_count = %d, want %d", taskID, int(commentCount), want)
		}
		delete(expectedCounts, taskID)
	}
	if len(expectedCounts) != 0 {
		t.Fatalf("missing task comment counts for %v", expectedCounts)
	}
}

func TestTaskActivityLogsReturnTimelineSummariesForTaskCenter(t *testing.T) {
	server := app.NewTestServer()
	aliceToken := login(t, server, "alice", "alice123")

	createdList := postJSON(t, server, "/api/v1/projects/1/task-lists", map[string]any{
		"name": "Timeline list",
	}, aliceToken)
	taskListID := int(createdList["task_list"].(map[string]any)["id"].(float64))
	createdTask := postJSON(t, server, "/api/v1/projects/1/tasks", map[string]any{
		"title":        "Timeline task",
		"task_list_id": taskListID,
		"assignee_id":  2,
	}, aliceToken)
	taskID := int(createdTask["task"].(map[string]any)["id"].(float64))
	patchJSON(t, server, "/api/v1/tasks/"+itoa(taskID)+"/status", map[string]any{
		"status": "in_progress",
	}, aliceToken)
	patchJSON(t, server, "/api/v1/tasks/"+itoa(taskID)+"/fields", map[string]any{
		"priority": "P0",
	}, aliceToken)

	logs := getJSON(t, server, "/api/v1/projects/1/task-activity-logs", aliceToken)["activity_logs"].([]any)
	if len(logs) < 3 {
		t.Fatalf("timeline logs = %v, want task creation, status, and priority activities", logs)
	}
	priorityLogged := false
	for _, item := range logs {
		log := item.(map[string]any)
		if log["target_type"] == "task_list" && log["target_title"] == "Timeline list" {
			continue
		}
		if log["target_type"] != "task" {
			t.Fatalf("timeline log target_type = %v, want only task", log["target_type"])
		}
		actor, ok := log["actor"].(map[string]any)
		if !ok || actor["display_name"] != "项目负责人 Alice" {
			t.Fatalf("timeline actor = %v, want Alice summary", log["actor"])
		}
		if _, found := actor["avatar_url"]; found {
			t.Fatalf("timeline actor = %v, must not duplicate avatar payloads in every activity row", actor)
		}
		task, ok := log["task"].(map[string]any)
		if !ok || int(task["id"].(float64)) != taskID || task["title"] != "Timeline task" || task["task_list_name"] != "Timeline list" {
			t.Fatalf("timeline task = %v, want task summary", log["task"])
		}
		if log["action"] == "priority_changed" {
			priorityLogged = log["old_value"] == "P2" && log["new_value"] == "P0"
		}
	}
	if !priorityLogged {
		t.Fatalf("timeline logs = %v, want a P2-to-P0 priority activity", logs)
	}
}

func TestBugActivityLogsReturnTimelineSummariesForBugsOnly(t *testing.T) {
	server := app.NewTestServer()
	aliceToken := login(t, server, "alice", "alice123")

	createdBug := postJSON(t, server, "/api/v1/projects/1/bugs", map[string]any{
		"title":            "Timeline defect",
		"type":             "功能",
		"platforms":        []string{"PC"},
		"severity":         "major",
		"priority":         "P2",
		"module_id":        1,
		"found_version_id": 1,
		"assignee_id":      2,
	}, aliceToken)
	bugID := int(createdBug["bug"].(map[string]any)["id"].(float64))
	// Newly created defects remain new until explicitly assigned.
	patchJSON(t, server, "/api/v1/bugs/"+itoa(bugID)+"/status", map[string]any{"status": "assigned"}, aliceToken)
	patchJSON(t, server, "/api/v1/bugs/"+itoa(bugID)+"/status", map[string]any{
		"status": "fixed",
	}, aliceToken)

	logs := getJSON(t, server, "/api/v1/projects/1/bug-activity-logs", aliceToken)["activity_logs"].([]any)
	if len(logs) < 2 {
		t.Fatalf("timeline logs = %v, want defect creation and status activities", logs)
	}
	statusLogged := false
	for _, item := range logs {
		log := item.(map[string]any)
		if log["target_type"] != "bug" {
			t.Fatalf("timeline log target_type = %v, want only bug", log["target_type"])
		}
		actor, ok := log["actor"].(map[string]any)
		if !ok || actor["display_name"] != "项目负责人 Alice" {
			t.Fatalf("timeline actor = %v, want Alice summary", log["actor"])
		}
		bug, ok := log["bug"].(map[string]any)
		if !ok || int(bug["id"].(float64)) != bugID || bug["title"] != "Timeline defect" || bug["project_name"] == "" {
			t.Fatalf("timeline bug = %v, want defect and project summary", log["bug"])
		}
		if log["action"] == "status_changed" {
			statusLogged = log["old_value"] == "assigned" && log["new_value"] == "fixed"
		}
	}
	if !statusLogged {
		t.Fatalf("timeline logs = %v, want an assigned-to-fixed defect activity", logs)
	}
}

func TestBugDeleteUsesUpdatePermissionAndSoftHidesResource(t *testing.T) {
	server := app.NewTestServer()
	aliceToken := login(t, server, "alice", "alice123")
	bobToken := login(t, server, "bob", "bob123")

	created := postJSON(t, server, "/api/v1/projects/1/bugs", map[string]any{
		"title":            "Delete defect",
		"type":             "功能",
		"platforms":        []string{"PC"},
		"severity":         "major",
		"priority":         "P2",
		"module_id":        1,
		"found_version_id": 1,
		"assignee_id":      2,
	}, aliceToken)
	createdBug := created["bug"].(map[string]any)
	bugID := int(createdBug["id"].(float64))

	if forbidden := request(t, server, http.MethodDelete, "/api/v1/bugs/"+itoa(bugID), nil, bobToken); forbidden.Code != http.StatusForbidden {
		t.Fatalf("bob delete status = %d, want 403; body = %s", forbidden.Code, forbidden.Body.String())
	}
	if unauthorized := request(t, server, http.MethodDelete, "/api/v1/bugs/"+itoa(bugID), nil, ""); unauthorized.Code != http.StatusUnauthorized {
		t.Fatalf("unauthenticated delete status = %d, want 401; body = %s", unauthorized.Code, unauthorized.Body.String())
	}
	if detail := request(t, server, http.MethodGet, "/api/v1/bugs/"+itoa(bugID), nil, aliceToken); detail.Code != http.StatusOK {
		t.Fatalf("bug after forbidden delete status = %d, want 200", detail.Code)
	}

	deletedResponse := request(t, server, http.MethodDelete, "/api/v1/bugs/"+itoa(bugID), nil, aliceToken)
	if deletedResponse.Code != http.StatusOK {
		t.Fatalf("alice delete status = %d, want 200; body = %s", deletedResponse.Code, deletedResponse.Body.String())
	}
	deleted := decodeObject(t, deletedResponse.Body.Bytes())
	if len(deleted) != 1 {
		t.Fatalf("delete response keys = %v, want exactly bug", deleted)
	}
	deletedBug, ok := deleted["bug"].(map[string]any)
	if !ok {
		t.Fatalf("delete response bug = %v, want object", deleted["bug"])
	}
	if !reflect.DeepEqual(deletedBug, createdBug) {
		t.Fatalf("delete response bug = %#v, want created bug %#v", deletedBug, createdBug)
	}
	assertNumber(t, deletedBug["id"], bugID)

	if detail := request(t, server, http.MethodGet, "/api/v1/bugs/"+itoa(bugID), nil, aliceToken); detail.Code != http.StatusNotFound {
		t.Fatalf("bug detail after delete status = %d, want 404", detail.Code)
	}
	for _, item := range getJSON(t, server, "/api/v1/projects/1/bugs", aliceToken)["bugs"].([]any) {
		if int(item.(map[string]any)["id"].(float64)) == bugID {
			t.Fatalf("deleted bug %d remains in project list", bugID)
		}
	}
	logs := getJSON(t, server, "/api/v1/projects/1/bug-activity-logs", aliceToken)["activity_logs"].([]any)
	for _, item := range logs {
		log := item.(map[string]any)
		if log["target_type"] == "bug" && log["target_id"] == float64(bugID) && log["action"] == "deleted" {
			return
		}
	}
	t.Fatalf("bug activity logs = %v, want deleted action for bug %d", logs, bugID)
}

func TestBugPatchDatesPreservesOmittedFieldsAndValidatesRange(t *testing.T) {
	server := app.NewTestServer()
	aliceToken := login(t, server, "alice", "alice123")
	created := postJSON(t, server, "/api/v1/projects/1/bugs", map[string]any{
		"title": "Patch dates", "start_date": "2026-08-25", "due_date": "2026-08-31",
	}, aliceToken)
	bugID := int(created["bug"].(map[string]any)["id"].(float64))

	renamed := patchJSON(t, server, "/api/v1/bugs/"+itoa(bugID), map[string]any{"title": "Renamed only"}, aliceToken)["bug"].(map[string]any)
	if renamed["title"] != "Renamed only" || renamed["start_date"] != "2026-08-25" || renamed["due_date"] != "2026-08-31" {
		t.Fatalf("partial patch = %#v", renamed)
	}

	cleared := patchJSON(t, server, "/api/v1/bugs/"+itoa(bugID), map[string]any{"due_date": ""}, aliceToken)["bug"].(map[string]any)
	if cleared["start_date"] != "2026-08-25" || cleared["due_date"] != "" {
		t.Fatalf("cleared dates = %#v", cleared)
	}

	for _, body := range []map[string]any{
		{"start_date": "2026/08/25"},
		{"start_date": "2026-09-02", "due_date": "2026-09-01"},
	} {
		response := request(t, server, http.MethodPatch, "/api/v1/bugs/"+itoa(bugID), body, aliceToken)
		if response.Code != http.StatusBadRequest {
			t.Fatalf("invalid date patch status = %d, want 400; body = %s", response.Code, response.Body.String())
		}
	}
}

func TestTaskActivityLogsIncludeCommentContentAndAttachmentMetadata(t *testing.T) {
	server := app.NewTestServer()
	aliceToken := login(t, server, "alice", "alice123")

	createdTask := postJSON(t, server, "/api/v1/projects/1/tasks", map[string]any{
		"title":    "Activity detail task",
		"type":     "development",
		"priority": "P2",
	}, aliceToken)
	taskID := int(createdTask["task"].(map[string]any)["id"].(float64))
	commentContent := "@Project Owner Alice 请查看登录异常截图"
	postJSON(t, server, "/api/v1/tasks/"+itoa(taskID)+"/comments", map[string]any{
		"content": commentContent,
	}, aliceToken)
	attachment := uploadAttachment(t, server, "/api/v1/tasks/"+itoa(taskID)+"/attachments", "login-proof.png", "image/png", "\x89PNG\r\n\x1a\n", aliceToken)
	attachmentID := int(attachment["attachment"].(map[string]any)["id"].(float64))

	logs := getJSON(t, server, "/api/v1/projects/1/task-activity-logs", aliceToken)["activity_logs"].([]any)
	commentRecorded := false
	attachmentRecorded := false
	for _, item := range logs {
		log := item.(map[string]any)
		if int(log["target_id"].(float64)) != taskID {
			continue
		}
		switch log["action"] {
		case "commented":
			commentRecorded = log["new_value"] == commentContent
		case "attached":
			attachmentSummary, ok := log["attachment"].(map[string]any)
			attachmentRecorded = ok && int(attachmentSummary["id"].(float64)) == attachmentID && attachmentSummary["file_name"] == "login-proof.png" && attachmentSummary["content_type"] == "image/png"
		}
	}
	if !commentRecorded {
		t.Fatalf("task activity logs = %v, want the exact comment content", logs)
	}
	if !attachmentRecorded {
		t.Fatalf("task activity logs = %v, want image attachment metadata", logs)
	}
}

func TestTaskActivityLogsIncludeMultipartCommentAttachments(t *testing.T) {
	server := app.NewTestServer()
	aliceToken := login(t, server, "alice", "alice123")
	createdTask := postJSON(t, server, "/api/v1/projects/1/tasks", map[string]any{
		"title": "Comment attachment activity task", "type": "development", "priority": "P2",
	}, aliceToken)
	taskID := int(createdTask["task"].(map[string]any)["id"].(float64))

	created := multipartCommentRequest(t, server, "/api/v1/tasks/"+itoa(taskID)+"/comments", "", []multipartCommentAttachment{
		{filename: "activity.png", contentType: "image/png", content: "\x89PNG\r\n\x1a\n"},
		{filename: "activity.txt", contentType: "text/plain", content: "activity"},
	}, aliceToken)
	if created.Code != http.StatusCreated {
		t.Fatalf("multipart comment status = %d, want 201; body = %s", created.Code, created.Body.String())
	}
	var createdBody map[string]any
	if err := json.Unmarshal(created.Body.Bytes(), &createdBody); err != nil {
		t.Fatal(err)
	}
	comment := createdBody["comment"].(map[string]any)
	commentID := int(comment["id"].(float64))
	commentAttachments := comment["attachments"].([]any)

	logs := getJSON(t, server, "/api/v1/projects/1/task-activity-logs", aliceToken)["activity_logs"].([]any)
	for _, item := range logs {
		log := item.(map[string]any)
		if log["action"] != "commented" || int(log["target_id"].(float64)) != taskID {
			continue
		}
		activityCommentID, ok := log["comment_id"].(float64)
		if !ok || int(activityCommentID) != commentID {
			t.Fatalf("comment activity comment_id = %v, want %d", log["comment_id"], commentID)
		}
		activityAttachments, ok := log["comment_attachments"].([]any)
		if !ok {
			t.Fatalf("comment activity attachments = %v, want an array", log["comment_attachments"])
		}
		if len(activityAttachments) != 2 {
			t.Fatalf("comment activity attachments = %v, want 2", activityAttachments)
		}
		for index := range activityAttachments {
			got := activityAttachments[index].(map[string]any)
			want := commentAttachments[index].(map[string]any)
			if got["id"] != want["id"] || got["file_name"] != want["file_name"] || got["content_type"] != want["content_type"] {
				t.Fatalf("activity attachment %d = %v, want %v", index, got, want)
			}
		}
		return
	}
	t.Fatalf("task activity logs = %v, want commented activity with attachments", logs)
}

func TestAdminCanAssignSeededProjectTaskToSelf(t *testing.T) {
	server := app.NewTestServer()
	adminToken := login(t, server, "admin", "admin123")

	created := postJSON(t, server, "/api/v1/projects/1/tasks", map[string]any{
		"title":       "管理员快速新建任务",
		"priority":    "P2",
		"assignee_id": 1,
	}, adminToken)
	task := created["task"].(map[string]any)
	assertNumber(t, task["assignee_id"], 1)

	myWork := getJSON(t, server, "/api/v1/dashboard/my-work?project_id=1", adminToken)
	tasks := myWork["tasks"].([]any)
	if len(tasks) != 1 {
		t.Fatalf("admin my-work tasks = %v, want newly created assigned task", tasks)
	}
	assertNumber(t, tasks[0].(map[string]any)["id"], int(task["id"].(float64)))
}

func TestTaskDeleteUsesUpdatePermissionAndHidesTask(t *testing.T) {
	server := app.NewTestServer()
	adminToken := login(t, server, "admin", "admin123")
	aliceToken := login(t, server, "alice", "alice123")
	bobToken := login(t, server, "bob", "bob123")

	project := postJSON(t, server, "/api/v1/projects", map[string]string{
		"name": "任务删除项目",
		"code": "TASK-DELETE",
	}, adminToken)
	projectID := int(project["project"].(map[string]any)["id"].(float64))
	postJSON(t, server, "/api/v1/projects/"+itoa(projectID)+"/members", map[string]any{
		"user_id": 3,
		"role":    "developer",
	}, adminToken)

	createdTask := postJSON(t, server, "/api/v1/projects/"+itoa(projectID)+"/tasks", map[string]any{
		"title":       "待删除任务",
		"type":        "development",
		"priority":    "P2",
		"assignee_id": 3,
	}, adminToken)
	taskID := int(createdTask["task"].(map[string]any)["id"].(float64))
	taskPath := "/api/v1/tasks/" + itoa(taskID)

	forbidden := request(t, server, http.MethodDelete, taskPath, nil, aliceToken)
	if forbidden.Code != http.StatusForbidden {
		t.Fatalf("alice delete task status = %d, want %d; body = %s", forbidden.Code, http.StatusForbidden, forbidden.Body.String())
	}

	deleted := request(t, server, http.MethodDelete, taskPath, nil, bobToken)
	if deleted.Code != http.StatusOK {
		t.Fatalf("bob delete assigned task status = %d, want %d; body = %s", deleted.Code, http.StatusOK, deleted.Body.String())
	}

	hidden := request(t, server, http.MethodGet, taskPath, nil, adminToken)
	if hidden.Code != http.StatusNotFound {
		t.Fatalf("deleted task detail status = %d, want %d; body = %s", hidden.Code, http.StatusNotFound, hidden.Body.String())
	}

	tasks := getJSON(t, server, "/api/v1/projects/"+itoa(projectID)+"/tasks", adminToken)
	if got := tasks["tasks"].([]any); len(got) != 0 {
		t.Fatalf("tasks after delete = %v, want none", got)
	}

	repeatedDelete := request(t, server, http.MethodDelete, taskPath, nil, adminToken)
	if repeatedDelete.Code != http.StatusNotFound {
		t.Fatalf("repeated delete task status = %d, want %d; body = %s", repeatedDelete.Code, http.StatusNotFound, repeatedDelete.Body.String())
	}
}

func TestTaskListsAreProjectScopedAndUnique(t *testing.T) {
	server := app.NewTestServer()
	aliceToken := login(t, server, "alice", "alice123")
	adminToken := login(t, server, "admin", "admin123")

	lists := getJSON(t, server, "/api/v1/projects/1/task-lists", aliceToken)
	items, ok := lists["task_lists"].([]any)
	if !ok || len(items) != 0 {
		t.Fatalf("initial task lists = %v, want none", lists)
	}

	created := postJSON(t, server, "/api/v1/projects/1/task-lists", map[string]any{"name": "发布前检查"}, aliceToken)
	taskList := created["task_list"].(map[string]any)
	if taskList["name"] != "发布前检查" {
		t.Fatalf("created task list = %v", created)
	}
	taskListID := int(taskList["id"].(float64))
	renamed := request(t, server, http.MethodPatch, "/api/v1/projects/1/task-lists/"+itoa(taskListID), map[string]any{"name": "任务清单 1"}, aliceToken)
	if renamed.Code != http.StatusOK {
		t.Fatalf("rename task-list status = %d, want %d; body = %s", renamed.Code, http.StatusOK, renamed.Body.String())
	}
	if got := decodeObject(t, renamed.Body.Bytes())["task_list"].(map[string]any)["name"]; got != "任务清单 1" {
		t.Fatalf("renamed task list name = %v, want 任务清单 1", got)
	}
	duplicate := request(t, server, http.MethodPost, "/api/v1/projects/1/task-lists", map[string]any{"name": "任务清单 1"}, aliceToken)
	if duplicate.Code != http.StatusConflict {
		t.Fatalf("duplicate task-list status = %d, want %d; body = %s", duplicate.Code, http.StatusConflict, duplicate.Body.String())
	}

	unassignedTask := request(t, server, http.MethodPost, "/api/v1/projects/1/tasks", map[string]any{
		"title":        "未归属清单任务",
		"assignee_id":  2,
		"task_list_id": 0,
	}, aliceToken)
	if unassignedTask.Code != http.StatusCreated {
		t.Fatalf("unassigned task status = %d, want %d; body = %s", unassignedTask.Code, http.StatusCreated, unassignedTask.Body.String())
	}
	if got := int(decodeObject(t, unassignedTask.Body.Bytes())["task"].(map[string]any)["task_list_id"].(float64)); got != 0 {
		t.Fatalf("unassigned task list id = %d, want 0", got)
	}
	unknownTaskList := request(t, server, http.MethodPost, "/api/v1/projects/1/tasks", map[string]any{
		"title":        "不存在清单任务",
		"assignee_id":  2,
		"task_list_id": 999999,
	}, aliceToken)
	if unknownTaskList.Code != http.StatusBadRequest {
		t.Fatalf("unknown task-list status = %d, want %d; body = %s", unknownTaskList.Code, http.StatusBadRequest, unknownTaskList.Body.String())
	}

	project := postJSON(t, server, "/api/v1/projects", map[string]any{
		"name": "任务清单隔离项目",
		"code": "TASKLISTISO",
	}, adminToken)
	projectID := int(project["project"].(map[string]any)["id"].(float64))
	projectLists := getJSON(t, server, "/api/v1/projects/"+itoa(projectID)+"/task-lists", adminToken)
	projectListItems, ok := projectLists["task_lists"].([]any)
	if !ok || len(projectListItems) != 0 {
		t.Fatalf("new project task lists = %v, want none", projectLists)
	}
	other := postJSON(t, server, "/api/v1/projects/"+itoa(projectID)+"/task-lists", map[string]any{"name": "发布前检查"}, adminToken)
	if other["task_list"].(map[string]any)["name"] != "发布前检查" {
		t.Fatalf("cross-project task list = %v", other)
	}
}

func TestTaskOnlyCreatorAutomaticallyFollows(t *testing.T) {
	server := app.NewTestServer()
	aliceToken := login(t, server, "alice", "alice123")
	adminToken := login(t, server, "admin", "admin123")

	postJSON(t, server, "/api/v1/projects/1/members", map[string]any{
		"user_id": 3,
		"role":    "developer",
	}, aliceToken)
	created := postJSON(t, server, "/api/v1/projects/1/tasks", map[string]any{
		"title":       "Automatic task followers",
		"assignee_id": 1,
	}, aliceToken)
	task := created["task"].(map[string]any)
	taskID := int(task["id"].(float64))
	if got := task["follower_ids"].([]any); len(got) != 1 || int(got[0].(float64)) != 2 {
		t.Fatalf("created followers = %v, want [2]", got)
	}

	updated := patchJSON(t, server, "/api/v1/tasks/"+itoa(taskID)+"/fields", map[string]any{
		"follower_ids": []int{},
	}, adminToken)["task"].(map[string]any)
	if got := updated["follower_ids"].([]any); len(got) != 1 || int(got[0].(float64)) != 2 {
		t.Fatalf("followers after manual update = %v, want [2]", got)
	}

	updated = patchJSON(t, server, "/api/v1/tasks/"+itoa(taskID)+"/fields", map[string]any{
		"assignee_id": 3,
	}, adminToken)["task"].(map[string]any)
	if got := updated["follower_ids"].([]any); len(got) != 1 || int(got[0].(float64)) != 2 {
		t.Fatalf("followers after assignee change = %v, want [2]", got)
	}
}

func TestTaskCreationPersistsDatesListAndFollowers(t *testing.T) {
	server := app.NewTestServer()
	aliceToken := login(t, server, "alice", "alice123")
	adminToken := login(t, server, "admin", "admin123")

	postJSON(t, server, "/api/v1/projects/1/members", map[string]any{
		"user_id": 3,
		"role":    "developer",
	}, aliceToken)
	createdList := postJSON(t, server, "/api/v1/projects/1/task-lists", map[string]any{"name": "日期测试清单"}, aliceToken)
	taskListID := int(createdList["task_list"].(map[string]any)["id"].(float64))

	created := postJSON(t, server, "/api/v1/projects/1/tasks", map[string]any{
		"title":        "日期与清单任务",
		"status":       "in_progress",
		"assignee_id":  2,
		"start_date":   "2026-07-17",
		"due_date":     "2026-07-18",
		"task_list_id": taskListID,
		"follower_ids": []int{3},
	}, aliceToken)
	task := created["task"].(map[string]any)
	if task["start_date"] != "2026-07-17" || task["due_date"] != "2026-07-18" {
		t.Fatalf("task dates = %v", task)
	}
	if task["status"] != "in_progress" {
		t.Fatalf("task status = %v, want in_progress", task["status"])
	}
	invalidStatus := request(t, server, http.MethodPost, "/api/v1/projects/1/tasks", map[string]any{
		"title": "非法状态任务", "status": "not-a-task-status",
	}, aliceToken)
	if invalidStatus.Code != http.StatusBadRequest {
		t.Fatalf("invalid task status = %d, want %d; body = %s", invalidStatus.Code, http.StatusBadRequest, invalidStatus.Body.String())
	}
	if int(task["task_list_id"].(float64)) != taskListID {
		t.Fatalf("task list id = %v, want %d", task["task_list_id"], taskListID)
	}
	if int(task["created_by"].(float64)) != 2 {
		t.Fatalf("created_by = %v, want 2", task["created_by"])
	}
	followers := task["follower_ids"].([]any)
	if len(followers) != 2 || int(followers[0].(float64)) != 2 || int(followers[1].(float64)) != 3 {
		t.Fatalf("followers = %v, want [2 3]", followers)
	}

	stored := getJSON(t, server, "/api/v1/projects/1/tasks", aliceToken)["tasks"].([]any)[0].(map[string]any)
	if stored["start_date"] != "2026-07-17" || int(stored["task_list_id"].(float64)) != taskListID {
		t.Fatalf("stored task = %v", stored)
	}
	if got := stored["follower_ids"].([]any); len(got) != 2 || int(got[0].(float64)) != 2 || int(got[1].(float64)) != 3 {
		t.Fatalf("stored followers = %v, want [2 3]", got)
	}

	invalidDue := request(t, server, http.MethodPost, "/api/v1/projects/1/tasks", map[string]any{
		"title": "日期无效任务", "assignee_id": 2, "start_date": "2026-07-18", "due_date": "2026-07-17", "task_list_id": taskListID,
	}, aliceToken)
	if invalidDue.Code != http.StatusBadRequest {
		t.Fatalf("invalid date status = %d, want %d; body = %s", invalidDue.Code, http.StatusBadRequest, invalidDue.Body.String())
	}

	otherProject := postJSON(t, server, "/api/v1/projects", map[string]any{"name": "外部清单项目", "code": "FOREIGNLIST"}, adminToken)
	otherProjectID := int(otherProject["project"].(map[string]any)["id"].(float64))
	otherCreatedList := postJSON(t, server, "/api/v1/projects/"+itoa(otherProjectID)+"/task-lists", map[string]any{"name": "外部项目清单"}, adminToken)
	otherList := otherCreatedList["task_list"].(map[string]any)
	wrongList := request(t, server, http.MethodPost, "/api/v1/projects/1/tasks", map[string]any{
		"title": "跨项目清单任务", "assignee_id": 2, "start_date": "2026-07-17", "task_list_id": int(otherList["id"].(float64)),
	}, aliceToken)
	if wrongList.Code != http.StatusBadRequest {
		t.Fatalf("foreign task-list status = %d, want %d; body = %s", wrongList.Code, http.StatusBadRequest, wrongList.Body.String())
	}
}

func TestTaskFieldsUpdatePersistsInlineEditableValues(t *testing.T) {
	server := app.NewTestServer()
	aliceToken := login(t, server, "alice", "alice123")
	bobToken := login(t, server, "bob", "bob123")

	postJSON(t, server, "/api/v1/projects/1/members", map[string]any{
		"user_id": 3,
		"role":    "developer",
	}, aliceToken)
	taskList := postJSON(t, server, "/api/v1/projects/1/task-lists", map[string]any{
		"name": "Inline updates",
	}, aliceToken)["task_list"].(map[string]any)
	created := postJSON(t, server, "/api/v1/projects/1/tasks", map[string]any{
		"title":       "Editable fields",
		"assignee_id": 2,
		"start_date":  "2026-08-01",
		"due_date":    "2026-08-02",
	}, aliceToken)["task"].(map[string]any)
	taskID := int(created["id"].(float64))
	memberUpdate := request(t, server, http.MethodPatch, "/api/v1/tasks/"+itoa(taskID)+"/fields", map[string]any{"priority": "P0"}, bobToken)
	if memberUpdate.Code != http.StatusOK {
		t.Fatalf("project member task fields update status = %d, want 200; body = %s", memberUpdate.Code, memberUpdate.Body.String())
	}

	updated := request(t, server, http.MethodPatch, "/api/v1/tasks/"+itoa(taskID)+"/fields", map[string]any{
		"priority":      "P1",
		"assignee_id":   3,
		"start_date":    "2026-08-03",
		"due_date":      "2026-08-04",
		"task_list_id":  int(taskList["id"].(float64)),
		"custom_fields": map[string]any{"risk": "high", "tags": []string{"api", "ui"}},
	}, aliceToken)
	if updated.Code != http.StatusOK {
		t.Fatalf("task fields update status = %d, want 200; body = %s", updated.Code, updated.Body.String())
	}
	updatedTask := decodeObject(t, updated.Body.Bytes())["task"].(map[string]any)
	if updatedTask["priority"] != "P1" || int(updatedTask["assignee_id"].(float64)) != 3 || updatedTask["start_date"] != "2026-08-03" || updatedTask["due_date"] != "2026-08-04" || int(updatedTask["task_list_id"].(float64)) != int(taskList["id"].(float64)) {
		t.Fatalf("updated task fields = %v", updatedTask)
	}
	customFields := updatedTask["custom_fields"].(map[string]any)
	if customFields["risk"] != "high" || len(customFields["tags"].([]any)) != 2 {
		t.Fatalf("custom fields = %v", customFields)
	}

	persisted := getJSON(t, server, "/api/v1/projects/1/tasks", aliceToken)["tasks"].([]any)
	if len(persisted) != 1 || persisted[0].(map[string]any)["start_date"] != "2026-08-03" || persisted[0].(map[string]any)["custom_fields"].(map[string]any)["risk"] != "high" {
		t.Fatalf("persisted task fields = %v", persisted)
	}

	invalidDates := request(t, server, http.MethodPatch, "/api/v1/tasks/"+itoa(taskID)+"/fields", map[string]any{"start_date": "2026-08-05", "due_date": "2026-08-04"}, aliceToken)
	if invalidDates.Code != http.StatusBadRequest {
		t.Fatalf("invalid dates status = %d, want 400; body = %s", invalidDates.Code, invalidDates.Body.String())
	}
}

func TestTaskPriorityP4PersistsAcrossCreateFieldUpdatesAndList(t *testing.T) {
	server := app.NewTestServer()
	aliceToken := login(t, server, "alice", "alice123")

	created := postJSON(t, server, "/api/v1/projects/1/tasks", map[string]any{
		"title":    "Lowest priority task",
		"priority": domain.TaskPriorityP4,
	}, aliceToken)["task"].(map[string]any)
	taskID := int(created["id"].(float64))
	if created["priority"] != domain.TaskPriorityP4 {
		t.Fatalf("created task priority = %v, want %s", created["priority"], domain.TaskPriorityP4)
	}

	updated := patchJSON(t, server, "/api/v1/tasks/"+itoa(taskID)+"/fields", map[string]any{
		"priority": domain.TaskPriorityP3,
	}, aliceToken)["task"].(map[string]any)
	if updated["priority"] != domain.TaskPriorityP3 {
		t.Fatalf("updated task priority = %v, want %s", updated["priority"], domain.TaskPriorityP3)
	}

	updated = patchJSON(t, server, "/api/v1/tasks/"+itoa(taskID)+"/fields", map[string]any{
		"priority": domain.TaskPriorityP4,
	}, aliceToken)["task"].(map[string]any)
	if updated["priority"] != domain.TaskPriorityP4 {
		t.Fatalf("restored task priority = %v, want %s", updated["priority"], domain.TaskPriorityP4)
	}

	listed := getJSON(t, server, "/api/v1/projects/1/tasks", aliceToken)["tasks"].([]any)
	for _, item := range listed {
		task := item.(map[string]any)
		if int(task["id"].(float64)) == taskID {
			if task["priority"] != domain.TaskPriorityP4 {
				t.Fatalf("listed task priority = %v, want %s", task["priority"], domain.TaskPriorityP4)
			}
			return
		}
	}
	t.Fatalf("created task %d not found in task list: %v", taskID, listed)
}

func TestTaskFieldsUpdatePersistsDescriptionAndFollowers(t *testing.T) {
	server := app.NewTestServer()
	aliceToken := login(t, server, "alice", "alice123")

	postJSON(t, server, "/api/v1/projects/1/members", map[string]any{
		"user_id": 3,
		"role":    "developer",
	}, aliceToken)
	created := postJSON(t, server, "/api/v1/projects/1/tasks", map[string]any{
		"title":    "Drawer editable task",
		"type":     "development",
		"priority": "P2",
	}, aliceToken)["task"].(map[string]any)
	taskID := int(created["id"].(float64))

	updated := patchJSON(t, server, "/api/v1/tasks/"+itoa(taskID)+"/fields", map[string]any{
		"description":  "Updated from the task drawer",
		"follower_ids": []int{2, 3},
	}, aliceToken)["task"].(map[string]any)
	if updated["description"] != "Updated from the task drawer" {
		t.Fatalf("description = %v", updated["description"])
	}
	followers := updated["follower_ids"].([]any)
	if len(followers) != 2 || int(followers[0].(float64)) != 2 || int(followers[1].(float64)) != 3 {
		t.Fatalf("follower_ids = %v, want [2 3]", followers)
	}

	detail := getJSON(t, server, "/api/v1/tasks/"+itoa(taskID), aliceToken)
	detailTask := detail["task"].(map[string]any)
	if detailTask["description"] != "Updated from the task drawer" || len(detailTask["follower_ids"].([]any)) != 2 {
		t.Fatalf("persisted drawer fields = %v", detailTask)
	}
}

func TestTaskCanUpdateBasicFields(t *testing.T) {
	server := app.NewTestServer()
	aliceToken := login(t, server, "alice", "alice123")
	bobToken := login(t, server, "bob", "bob123")

	task := postJSON(t, server, "/api/v1/projects/1/tasks", map[string]any{
		"title":       "旧任务标题",
		"description": "旧描述",
		"type":        "development",
		"priority":    "P2",
		"module_id":   1,
		"version_id":  1,
		"assignee_id": 2,
	}, aliceToken)
	taskID := int(task["task"].(map[string]any)["id"].(float64))

	updated := patchJSON(t, server, "/api/v1/tasks/"+itoa(taskID), map[string]any{
		"title":       "任务编辑能力",
		"description": "支持维护基础字段",
		"type":        "requirement",
		"priority":    "P0",
		"module_id":   1,
		"version_id":  1,
		"assignee_id": 2,
	}, aliceToken)
	updatedTask := updated["task"].(map[string]any)
	if updatedTask["title"] != "任务编辑能力" || updatedTask["type"] != "requirement" || updatedTask["priority"] != "P0" {
		t.Fatalf("updated task = %v, want edited title/type/priority", updatedTask)
	}

	forbidden := request(t, server, http.MethodPatch, "/api/v1/tasks/"+itoa(taskID), map[string]any{
		"title":       "Bob 越权编辑",
		"description": "无权限",
		"type":        "development",
		"priority":    "P1",
		"module_id":   1,
		"version_id":  1,
		"assignee_id": 2,
	}, bobToken)
	if forbidden.Code != http.StatusForbidden {
		t.Fatalf("outsider task update status = %d, want 403; body = %s", forbidden.Code, forbidden.Body.String())
	}

	postJSON(t, server, "/api/v1/projects/1/members", map[string]any{
		"user_id": 3,
		"role":    "developer",
	}, aliceToken)
	patchJSON(t, server, "/api/v1/tasks/"+itoa(taskID)+"/assignee", map[string]any{
		"assignee_id": 3,
	}, aliceToken)
	bobUpdated := patchJSON(t, server, "/api/v1/tasks/"+itoa(taskID), map[string]any{
		"title":       "负责人编辑任务",
		"description": "Bob 修改自己负责的任务",
		"type":        "development",
		"priority":    "P1",
		"module_id":   1,
		"version_id":  1,
		"assignee_id": 3,
	}, bobToken)
	if bobUpdated["task"].(map[string]any)["title"] != "负责人编辑任务" {
		t.Fatalf("bob updated task = %v", bobUpdated["task"])
	}

	blank := request(t, server, http.MethodPatch, "/api/v1/tasks/"+itoa(taskID), map[string]any{
		"title":       "",
		"description": "blank",
		"type":        "development",
		"priority":    "P1",
	}, aliceToken)
	if blank.Code != http.StatusBadRequest {
		t.Fatalf("blank task title status = %d, want 400; body = %s", blank.Code, blank.Body.String())
	}
}

func TestTaskTitleUpdateChangesOnlyTitle(t *testing.T) {
	server := app.NewTestServer()
	aliceToken := login(t, server, "alice", "alice123")

	created := postJSON(t, server, "/api/v1/projects/1/tasks", map[string]any{
		"title":       "Original title",
		"description": "Description that must be preserved",
		"type":        "development",
		"priority":    "P1",
		"module_id":   1,
		"version_id":  1,
		"assignee_id": 2,
	}, aliceToken)
	taskID := int(created["task"].(map[string]any)["id"].(float64))

	updated := patchJSON(t, server, "/api/v1/tasks/"+itoa(taskID)+"/title", map[string]any{
		"title": "Renamed inline",
	}, aliceToken)
	updatedTask := updated["task"].(map[string]any)
	if updatedTask["title"] != "Renamed inline" {
		t.Fatalf("updated title = %v, want renamed inline", updatedTask["title"])
	}

	detail := getJSON(t, server, "/api/v1/tasks/"+itoa(taskID), aliceToken)["task"].(map[string]any)
	if detail["description"] != "Description that must be preserved" || detail["type"] != "development" || detail["priority"] != "P1" || int(detail["module_id"].(float64)) != 1 || int(detail["version_id"].(float64)) != 1 || int(detail["assignee_id"].(float64)) != 2 {
		t.Fatalf("title-only update changed other task fields: %v", detail)
	}
}

func TestBugLifecycleAndPermissions(t *testing.T) {
	server := app.NewTestServer()
	aliceToken := login(t, server, "alice", "alice123")
	bobToken := login(t, server, "bob", "bob123")

	postJSON(t, server, "/api/v1/projects/1/members", map[string]any{
		"user_id": 3,
		"role":    "tester",
	}, aliceToken)

	bug := postJSON(t, server, "/api/v1/projects/1/bugs", map[string]any{
		"title":            "登录后工作台空白",
		"description":      "进入首页后没有加载项目列表",
		"severity":         "major",
		"priority":         "P1",
		"module_id":        1,
		"found_version_id": 1,
		"assignee_id":      3,
		"reproduce_steps":  "登录后访问工作台",
		"expected_result":  "展示项目列表",
		"actual_result":    "页面为空",
	}, bobToken)
	bugID := int(bug["bug"].(map[string]any)["id"].(float64))

	bugs := getJSON(t, server, "/api/v1/projects/1/bugs", aliceToken)
	if len(bugs["bugs"].([]any)) != 1 {
		t.Fatalf("project bugs = %v, want one bug", bugs["bugs"])
	}

	// Newly created defects remain new until explicitly assigned.
	patchJSON(t, server, "/api/v1/bugs/"+itoa(bugID)+"/status", map[string]any{"status": "assigned"}, bobToken)
	status := patchJSON(t, server, "/api/v1/bugs/"+itoa(bugID)+"/status", map[string]any{
		"status": "fixed",
	}, bobToken)
	if status["bug"].(map[string]any)["status"] != "fixed" {
		t.Fatalf("bug status = %v, want fixed", status["bug"].(map[string]any)["status"])
	}

	assignee := patchJSON(t, server, "/api/v1/bugs/"+itoa(bugID)+"/assignee", map[string]any{
		"assignee_id": 2,
	}, aliceToken)
	if int(assignee["bug"].(map[string]any)["assignee_id"].(float64)) != 2 {
		t.Fatalf("bug assignee = %v, want 2", assignee["bug"].(map[string]any)["assignee_id"])
	}

	logs := getJSON(t, server, "/api/v1/projects/1/activity-logs", aliceToken)
	if len(logs["activity_logs"].([]any)) < 4 {
		t.Fatalf("activity logs = %v, want bug lifecycle entries", logs["activity_logs"])
	}
}

func TestProjectMemberCanAssignAnUnassignedBug(t *testing.T) {
	server := app.NewTestServer()
	ownerToken := login(t, server, "alice", "alice123")
	memberToken := login(t, server, "bob", "bob123")

	created := postJSON(t, server, "/api/v1/projects/1/bugs", map[string]any{
		"title":       "待领取缺陷",
		"severity":    "major",
		"priority":    "P2",
		"assignee_id": 0,
	}, ownerToken)
	bugID := int(created["bug"].(map[string]any)["id"].(float64))

	outsider := request(t, server, http.MethodPatch, "/api/v1/bugs/"+itoa(bugID)+"/assignee", map[string]any{
		"assignee_id": 3,
	}, memberToken)
	if outsider.Code != http.StatusForbidden {
		t.Fatalf("outsider assignee update status = %d, want 403; body = %s", outsider.Code, outsider.Body.String())
	}

	postJSON(t, server, "/api/v1/projects/1/members", map[string]any{
		"user_id": 3,
		"role":    "developer",
	}, ownerToken)

	assigned := patchJSON(t, server, "/api/v1/bugs/"+itoa(bugID)+"/assignee", map[string]any{
		"assignee_id": 3,
	}, memberToken)
	if int(assigned["bug"].(map[string]any)["assignee_id"].(float64)) != 3 {
		t.Fatalf("bug assignee = %v, want project member 3", assigned["bug"])
	}
}

func TestBugCanUpdateBasicFields(t *testing.T) {
	server := app.NewTestServer()
	aliceToken := login(t, server, "alice", "alice123")
	bobToken := login(t, server, "bob", "bob123")

	bug := postJSON(t, server, "/api/v1/projects/1/bugs", map[string]any{
		"title":            "旧 BUG 标题",
		"description":      "旧描述",
		"severity":         "major",
		"priority":         "P2",
		"module_id":        1,
		"found_version_id": 1,
		"fixed_version_id": 0,
		"assignee_id":      2,
		"reproduce_steps":  "旧复现步骤",
		"expected_result":  "旧预期",
		"actual_result":    "旧实际",
	}, aliceToken)
	bugID := int(bug["bug"].(map[string]any)["id"].(float64))

	updated := patchJSON(t, server, "/api/v1/bugs/"+itoa(bugID), map[string]any{
		"title":            "BUG 编辑能力",
		"description":      "支持维护缺陷基础字段",
		"severity":         "critical",
		"priority":         "P0",
		"module_id":        1,
		"found_version_id": 1,
		"fixed_version_id": 1,
		"related_task_id":  0,
		"assignee_id":      2,
		"reproduce_steps":  "打开工作台后空白",
		"expected_result":  "展示工作台数据",
		"actual_result":    "页面为空",
	}, aliceToken)
	updatedBug := updated["bug"].(map[string]any)
	if updatedBug["title"] != "BUG 编辑能力" || updatedBug["severity"] != "critical" || updatedBug["priority"] != "P0" {
		t.Fatalf("updated bug = %v, want edited title/severity/priority", updatedBug)
	}

	forbidden := request(t, server, http.MethodPatch, "/api/v1/bugs/"+itoa(bugID), map[string]any{
		"title":           "Bob 越权编辑",
		"severity":        "major",
		"priority":        "P1",
		"assignee_id":     2,
		"expected_result": "无权限",
		"actual_result":   "无权限",
	}, bobToken)
	if forbidden.Code != http.StatusForbidden {
		t.Fatalf("outsider bug update status = %d, want 403; body = %s", forbidden.Code, forbidden.Body.String())
	}

	postJSON(t, server, "/api/v1/projects/1/members", map[string]any{
		"user_id": 3,
		"role":    "tester",
	}, aliceToken)
	patchJSON(t, server, "/api/v1/bugs/"+itoa(bugID)+"/assignee", map[string]any{
		"assignee_id": 3,
	}, aliceToken)
	bobUpdated := patchJSON(t, server, "/api/v1/bugs/"+itoa(bugID), map[string]any{
		"title":            "负责人编辑 BUG",
		"description":      "Bob 修改自己负责的 BUG",
		"severity":         "major",
		"priority":         "P1",
		"module_id":        1,
		"found_version_id": 1,
		"fixed_version_id": 1,
		"assignee_id":      3,
		"reproduce_steps":  "Bob 复现",
		"expected_result":  "正常",
		"actual_result":    "异常",
	}, bobToken)
	if bobUpdated["bug"].(map[string]any)["title"] != "负责人编辑 BUG" {
		t.Fatalf("bob updated bug = %v", bobUpdated["bug"])
	}

	blank := request(t, server, http.MethodPatch, "/api/v1/bugs/"+itoa(bugID), map[string]any{
		"title":    "",
		"severity": "major",
		"priority": "P1",
	}, aliceToken)
	if blank.Code != http.StatusBadRequest {
		t.Fatalf("blank bug title status = %d, want 400; body = %s", blank.Code, blank.Body.String())
	}
}

func TestBugDetailProjectsAssigneeAndCreatorForOrdinaryMember(t *testing.T) {
	server := app.NewTestServer()
	aliceToken := login(t, server, "alice", "alice123")
	bobToken := login(t, server, "bob", "bob123")

	postJSON(t, server, "/api/v1/projects/1/members", map[string]any{
		"user_id": 3,
		"role":    "tester",
	}, aliceToken)
	created := postJSON(t, server, "/api/v1/projects/1/bugs", map[string]any{
		"title":       "普通成员可查看人员投影",
		"severity":    "major",
		"priority":    "P2",
		"assignee_id": 2,
	}, aliceToken)
	bugID := int(created["bug"].(map[string]any)["id"].(float64))

	if users := request(t, server, http.MethodGet, "/api/v1/users", nil, bobToken); users.Code != http.StatusForbidden {
		t.Fatalf("ordinary member users status = %d, want 403", users.Code)
	}
	detail := getJSON(t, server, "/api/v1/bugs/"+itoa(bugID), bobToken)
	people, ok := detail["people"].(map[string]any)
	if !ok {
		t.Fatalf("detail people = %#v, want object", detail["people"])
	}
	for _, role := range []string{"assignee", "creator"} {
		person, ok := people[role].(map[string]any)
		if !ok {
			t.Fatalf("people.%s = %#v, want person object", role, people[role])
		}
		assertNumber(t, person["id"], 2)
		if person["display_name"] != "项目负责人 Alice" {
			t.Fatalf("people.%s display_name = %#v, want 项目负责人 Alice", role, person["display_name"])
		}
		if _, exists := person["avatar_url"]; !exists {
			t.Fatalf("people.%s missing explicit avatar_url: %#v", role, person)
		}
		for _, forbiddenField := range []string{"email", "status", "company_role", "last_login_at"} {
			if _, exists := person[forbiddenField]; exists {
				t.Fatalf("people.%s leaks %s: %#v", role, forbiddenField, person)
			}
		}
	}
}

func TestBugFixedFieldsAndListAttachments(t *testing.T) {
	t.Setenv("UPLOAD_DIR", t.TempDir())
	server := app.NewTestServer()
	aliceToken := login(t, server, "alice", "alice123")

	for name, payload := range map[string]map[string]any{
		"invalid type": {
			"title": "must not create", "type": "未知", "platforms": []string{"PC"},
			"severity": "major", "priority": "P1",
		},
		"invalid platform": {
			"title": "must not create", "type": "SDK", "platforms": []string{"Web"},
			"severity": "major", "priority": "P1",
		},
	} {
		t.Run("create "+name, func(t *testing.T) {
			response := request(t, server, http.MethodPost, "/api/v1/projects/1/bugs", payload, aliceToken)
			if response.Code != http.StatusBadRequest {
				t.Fatalf("status = %d, want 400; body = %s", response.Code, response.Body.String())
			}
			if body := decodeObject(t, response.Body.Bytes()); body["error"] != "invalid bug fixed fields" {
				t.Fatalf("error = %v, want stable public error", body["error"])
			}
			if bugs := getJSON(t, server, "/api/v1/projects/1/bugs", aliceToken)["bugs"].([]any); len(bugs) != 0 {
				t.Fatalf("invalid create mutated bugs: %v", bugs)
			}
		})
	}

	createdBody := postJSON(t, server, "/api/v1/projects/1/bugs", map[string]any{
		"title":           "弱网登录失败",
		"type":            "弱网",
		"is_reproducible": true,
		"platforms":       []string{"iOS", "Android"},
		"severity":        "major",
		"priority":        "P1",
	}, aliceToken)
	created := createdBody["bug"].(map[string]any)
	bugID := int(created["id"].(float64))
	assertBugFixedFields(t, created, "弱网", true, []string{"iOS", "Android"})

	listed := getJSON(t, server, "/api/v1/projects/1/bugs", aliceToken)["bugs"].([]any)
	if len(listed) != 1 {
		t.Fatalf("bugs = %v, want one bug", listed)
	}
	assertBugFixedFields(t, listed[0].(map[string]any), "弱网", true, []string{"iOS", "Android"})

	detail := getJSON(t, server, "/api/v1/bugs/"+itoa(bugID), aliceToken)
	assertBugFixedFields(t, detail["bug"].(map[string]any), "弱网", true, []string{"iOS", "Android"})

	updatedBody := patchJSON(t, server, "/api/v1/bugs/"+itoa(bugID), map[string]any{
		"title":           "SDK 登录失败",
		"type":            "SDK",
		"is_reproducible": false,
		"platforms":       []string{"PC"},
		"severity":        "major",
		"priority":        "P1",
	}, aliceToken)
	updated := updatedBody["bug"].(map[string]any)
	assertBugFixedFields(t, updated, "SDK", false, []string{"PC"})

	for name, payload := range map[string]map[string]any{
		"invalid type": {
			"title": "must not persist", "type": "未知", "platforms": []string{"PC"},
			"severity": "major", "priority": "P1",
		},
		"invalid platform": {
			"title": "must not persist", "type": "SDK", "platforms": []string{"Web"},
			"severity": "major", "priority": "P1",
		},
	} {
		t.Run(name, func(t *testing.T) {
			response := request(t, server, http.MethodPatch, "/api/v1/bugs/"+itoa(bugID), payload, aliceToken)
			if response.Code != http.StatusBadRequest {
				t.Fatalf("status = %d, want 400; body = %s", response.Code, response.Body.String())
			}
			if body := decodeObject(t, response.Body.Bytes()); body["error"] != "invalid bug fixed fields" {
				t.Fatalf("error = %v, want stable public error", body["error"])
			}
			unchanged := getJSON(t, server, "/api/v1/bugs/"+itoa(bugID), aliceToken)["bug"].(map[string]any)
			if unchanged["title"] != "SDK 登录失败" {
				t.Fatalf("invalid update changed bug: %v", unchanged)
			}
			assertBugFixedFields(t, unchanged, "SDK", false, []string{"PC"})
		})
	}

	pngData, err := base64.StdEncoding.DecodeString("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=")
	if err != nil {
		t.Fatal(err)
	}
	pngUpload := uploadAttachment(t, server, "/api/v1/bugs/"+itoa(bugID)+"/attachments", "screen.png", "image/png", string(pngData), aliceToken)
	pngAttachment := pngUpload["attachment"].(map[string]any)
	if pngAttachment["content_type"] != "image/png" {
		t.Fatalf("PNG content_type = %v, want image/png", pngAttachment["content_type"])
	}
	pngAttachmentID := int(pngAttachment["id"].(float64))

	textBody := "real text attachment"
	textUpload := uploadAttachment(t, server, "/api/v1/bugs/"+itoa(bugID)+"/attachments", "notes.txt", "text/plain", textBody, aliceToken)
	textAttachment := textUpload["attachment"].(map[string]any)
	textAttachmentID := int(textAttachment["id"].(float64))

	listed = getJSON(t, server, "/api/v1/projects/1/bugs", aliceToken)["bugs"].([]any)
	attachments := listed[0].(map[string]any)["attachments"].([]any)
	if len(attachments) != 2 {
		t.Fatalf("list attachments = %v, want PNG and text", attachments)
	}
	assertDetailHasAttachment(t, attachments, "screen.png")
	assertDetailHasAttachment(t, attachments, "notes.txt")

	detail = getJSON(t, server, "/api/v1/bugs/"+itoa(bugID), aliceToken)
	detailAttachments := detail["attachments"].([]any)
	if len(detailAttachments) != 2 {
		t.Fatalf("detail attachments = %v, want PNG and text", detailAttachments)
	}

	pngDownload := request(t, server, http.MethodGet, "/api/v1/attachments/"+itoa(pngAttachmentID)+"/download", nil, aliceToken)
	if pngDownload.Code != http.StatusOK || !bytes.Equal(pngDownload.Body.Bytes(), pngData) {
		t.Fatalf("PNG download status = %d body = %x", pngDownload.Code, pngDownload.Body.Bytes())
	}
	textDownload := request(t, server, http.MethodGet, "/api/v1/attachments/"+itoa(textAttachmentID)+"/download", nil, aliceToken)
	if textDownload.Code != http.StatusOK || textDownload.Body.String() != textBody {
		t.Fatalf("text download status = %d body = %q", textDownload.Code, textDownload.Body.String())
	}
}

type bugFailureStore struct {
	storepkg.Store
	createErr error
	updateErr error
}

func (store bugFailureStore) CreateBug(input storepkg.CreateBugInput, actor domain.User) (domain.Bug, error) {
	if store.createErr != nil {
		return domain.Bug{}, store.createErr
	}
	return store.Store.CreateBug(input, actor)
}

func (store bugFailureStore) UpdateBug(bugID int64, input storepkg.UpdateBugInput, actor domain.User) (domain.Bug, error) {
	if store.updateErr != nil {
		return domain.Bug{}, store.updateErr
	}
	return store.Store.UpdateBug(bugID, input, actor)
}

func TestBugStoreFailuresDoNotLeak(t *testing.T) {
	const secret = "secret-sql connection details"
	var logs bytes.Buffer
	previousLogWriter := log.Writer()
	log.SetOutput(&logs)
	t.Cleanup(func() { log.SetOutput(previousLogWriter) })

	for name, test := range map[string]struct {
		store  storepkg.Store
		method string
		path   string
	}{
		"create": {
			store:  bugFailureStore{Store: storepkg.NewMemoryStore(), createErr: errors.New(secret)},
			method: http.MethodPost,
			path:   "/api/v1/projects/1/bugs",
		},
		"update": {
			store:  bugFailureStore{Store: storepkg.NewMemoryStore(), updateErr: errors.New(secret)},
			method: http.MethodPatch,
			path:   "/api/v1/bugs/1",
		},
	} {
		t.Run(name, func(t *testing.T) {
			logs.Reset()
			server := app.New(test.store, auth.NewTokenService("bug-failure-secret"), "", nil, nil).Routes()
			token := login(t, server, "alice", "alice123")
			response := request(t, server, test.method, test.path, map[string]any{
				"title": "Store failure", "type": "SDK", "platforms": []string{"PC"},
				"severity": "major", "priority": "P1",
			}, token)
			if response.Code != http.StatusInternalServerError {
				t.Fatalf("status = %d, want 500; body = %s", response.Code, response.Body.String())
			}
			if strings.Contains(response.Body.String(), secret) {
				t.Fatalf("response leaked store error: %q", response.Body.String())
			}
			if body := decodeObject(t, response.Body.Bytes()); body["error"] != "internal server error" {
				t.Fatalf("error = %v, want stable public error", body["error"])
			}
			if !strings.Contains(logs.String(), secret) {
				t.Fatalf("store error was not logged: %q", logs.String())
			}
		})
	}
}

func TestBugStoreKnownErrorsKeepHTTPMappings(t *testing.T) {
	for name, test := range map[string]struct {
		store      storepkg.Store
		method     string
		path       string
		wantStatus int
		wantError  string
	}{
		"validation": {
			store:      bugFailureStore{Store: storepkg.NewMemoryStore(), createErr: errors.New("title is required")},
			method:     http.MethodPost,
			path:       "/api/v1/projects/1/bugs",
			wantStatus: http.StatusBadRequest,
			wantError:  "title is required",
		},
		"not found": {
			store:      bugFailureStore{Store: storepkg.NewMemoryStore(), updateErr: storepkg.ErrNotFound},
			method:     http.MethodPatch,
			path:       "/api/v1/bugs/1",
			wantStatus: http.StatusNotFound,
			wantError:  "not found",
		},
		"forbidden": {
			store:      bugFailureStore{Store: storepkg.NewMemoryStore(), updateErr: storepkg.ErrUnauthorized},
			method:     http.MethodPatch,
			path:       "/api/v1/bugs/1",
			wantStatus: http.StatusForbidden,
			wantError:  "unauthorized",
		},
	} {
		t.Run(name, func(t *testing.T) {
			server := app.New(test.store, auth.NewTokenService("bug-known-error-secret"), "", nil, nil).Routes()
			token := login(t, server, "alice", "alice123")
			response := request(t, server, test.method, test.path, map[string]any{
				"title": "Known error", "type": "SDK", "platforms": []string{"PC"},
				"severity": "major", "priority": "P1",
			}, token)
			if response.Code != test.wantStatus {
				t.Fatalf("status = %d, want %d; body = %s", response.Code, test.wantStatus, response.Body.String())
			}
			if body := decodeObject(t, response.Body.Bytes()); body["error"] != test.wantError {
				t.Fatalf("error = %v, want %q", body["error"], test.wantError)
			}
		})
	}
}

func TestTestCaseLibraryReviewAndPermissions(t *testing.T) {
	server := app.NewTestServer()
	aliceToken := login(t, server, "alice", "alice123")
	bobToken := login(t, server, "bob", "bob123")

	postJSON(t, server, "/api/v1/projects/1/members", map[string]any{
		"user_id": 3,
		"role":    "tester",
	}, aliceToken)

	created := postJSON(t, server, "/api/v1/projects/1/test-cases", map[string]any{
		"module_id":      1,
		"version_id":     1,
		"source_task_id": 0,
		"title":          "项目负责人成功分配任务",
		"precondition":   "用户已登录并进入项目",
		"priority":       "P0",
		"case_type":      "functional",
		"steps": []map[string]any{
			{"action": "进入任务详情页", "expected_result": "页面展示当前负责人"},
			{"action": "选择项目成员并提交", "expected_result": "负责人更新成功"},
		},
	}, bobToken)
	testCase := created["test_case"].(map[string]any)
	caseID := int(testCase["id"].(float64))
	if testCase["status"] != "draft" {
		t.Fatalf("test case status = %v, want draft", testCase["status"])
	}
	if len(created["steps"].([]any)) != 2 {
		t.Fatalf("steps = %v, want two steps", created["steps"])
	}

	listed := getJSON(t, server, "/api/v1/projects/1/test-cases", aliceToken)
	if len(listed["test_cases"].([]any)) != 1 {
		t.Fatalf("test cases = %v, want one case", listed["test_cases"])
	}

	postJSON(t, server, "/api/v1/test-cases/"+itoa(caseID)+"/submit-review", nil, bobToken)
	reviewed := postJSON(t, server, "/api/v1/test-cases/"+itoa(caseID)+"/review", map[string]any{
		"status": "approved",
	}, aliceToken)
	if reviewed["test_case"].(map[string]any)["status"] != "approved" {
		t.Fatalf("reviewed status = %v, want approved", reviewed["test_case"])
	}

	detail := getJSON(t, server, "/api/v1/test-cases/"+itoa(caseID), bobToken)
	if len(detail["steps"].([]any)) != 2 {
		t.Fatalf("detail steps = %v, want two steps", detail["steps"])
	}

	adminToken := login(t, server, "admin", "admin123")
	project := postJSON(t, server, "/api/v1/projects", map[string]string{
		"name": "测试隔离项目",
		"code": "TCISO",
	}, adminToken)
	projectID := int(project["project"].(map[string]any)["id"].(float64))
	outsiderCase := postJSON(t, server, "/api/v1/projects/"+itoa(projectID)+"/test-cases", map[string]any{
		"title":     "隔离用例",
		"priority":  "P2",
		"case_type": "functional",
		"steps": []map[string]any{
			{"action": "访问隔离项目", "expected_result": "仅成员可见"},
		},
	}, adminToken)
	outsiderCaseID := int(outsiderCase["test_case"].(map[string]any)["id"].(float64))
	resp := request(t, server, http.MethodGet, "/api/v1/test-cases/"+itoa(outsiderCaseID), nil, bobToken)
	if resp.Code != http.StatusForbidden {
		t.Fatalf("bob isolated test case status = %d, want %d", resp.Code, http.StatusForbidden)
	}
}

func TestTestCaseCSVImportCreatesCasesAndRequiresPermission(t *testing.T) {
	server := app.NewTestServer()
	aliceToken := login(t, server, "alice", "alice123")
	bobToken := login(t, server, "bob", "bob123")

	postJSON(t, server, "/api/v1/projects/1/members", map[string]any{
		"user_id": 3,
		"role":    "tester",
	}, aliceToken)

	csvBody := strings.Join([]string{
		"title,precondition,priority,case_type,step_1_action,step_1_expected,step_2_action,step_2_expected",
		"导入登录成功,用户已注册,P0,functional,打开登录页,显示登录表单,提交正确账号,进入工作台",
		"导入登录失败,用户已注册,P1,negative,提交错误密码,提示账号或密码错误,,",
	}, "\n")
	imported := uploadAttachment(t, server, "/api/v1/projects/1/test-cases/import.csv", "test-cases.csv", "text/csv", csvBody, bobToken)
	assertNumber(t, imported["imported_count"], 2)
	cases := imported["test_cases"].([]any)
	if len(cases) != 2 {
		t.Fatalf("imported cases = %v, want two", cases)
	}

	listed := getJSON(t, server, "/api/v1/projects/1/test-cases?q=导入登录", aliceToken)
	testCases := listed["test_cases"].([]any)
	if len(testCases) != 2 {
		t.Fatalf("listed imported test cases = %v, want two", testCases)
	}
	firstCaseID := int(testCases[0].(map[string]any)["id"].(float64))
	detail := getJSON(t, server, "/api/v1/test-cases/"+itoa(firstCaseID), aliceToken)
	if len(detail["steps"].([]any)) != 2 {
		t.Fatalf("imported steps = %v, want two", detail["steps"])
	}

	adminToken := login(t, server, "admin", "admin123")
	project := postJSON(t, server, "/api/v1/projects", map[string]string{
		"name": "导入隔离项目",
		"code": "IMPORTISO",
	}, adminToken)
	privateProjectID := int(project["project"].(map[string]any)["id"].(float64))
	forbidden := multipartRequest(t, server, "/api/v1/projects/"+itoa(privateProjectID)+"/test-cases/import.csv", "blocked.csv", "text/csv", csvBody, bobToken)
	if forbidden.Code != http.StatusForbidden {
		t.Fatalf("forbidden import status = %d, want 403; body = %s", forbidden.Code, forbidden.Body.String())
	}
}

func TestTestCaseCSVImportRejectsInvalidRowsWithoutPartialImport(t *testing.T) {
	server := app.NewTestServer()
	aliceToken := login(t, server, "alice", "alice123")

	csvBody := strings.Join([]string{
		"title,precondition,priority,case_type,step_1_action,step_1_expected,step_2_action,step_2_expected",
		"Partial Import Valid,用户已注册,P0,functional,打开登录页,显示登录表单,,",
		"Partial Import Invalid,用户已注册,P1,negative,提交错误密码,提示账号或密码错误,查看提示,",
	}, "\n")
	resp := multipartRequest(t, server, "/api/v1/projects/1/test-cases/import.csv", "invalid-test-cases.csv", "text/csv", csvBody, aliceToken)
	if resp.Code != http.StatusBadRequest {
		t.Fatalf("invalid import status = %d, want 400; body = %s", resp.Code, resp.Body.String())
	}
	listed := getJSON(t, server, "/api/v1/projects/1/test-cases?q=Partial%20Import", aliceToken)
	if len(listed["test_cases"].([]any)) != 0 {
		t.Fatalf("partial import created test cases = %v, want none", listed["test_cases"])
	}
}

func TestTestCaseBaseFieldsCanBeUpdated(t *testing.T) {
	server := app.NewTestServer()
	aliceToken := login(t, server, "alice", "alice123")
	bobToken := login(t, server, "bob", "bob123")

	postJSON(t, server, "/api/v1/projects/1/members", map[string]any{
		"user_id": 3,
		"role":    "developer",
	}, aliceToken)

	created := postJSON(t, server, "/api/v1/projects/1/test-cases", map[string]any{
		"module_id":    1,
		"version_id":   1,
		"title":        "旧用例标题",
		"precondition": "旧前置条件",
		"priority":     "P2",
		"case_type":    "functional",
		"assignee_id":  3,
		"steps": []map[string]any{
			{"action": "打开页面", "expected_result": "页面可访问"},
		},
	}, aliceToken)
	caseID := int(created["test_case"].(map[string]any)["id"].(float64))

	updated := patchJSON(t, server, "/api/v1/test-cases/"+itoa(caseID), map[string]any{
		"module_id":     0,
		"version_id":    0,
		"title":         "更新后的用例标题",
		"remark":        "",
		"import_module": "Android画质",
		"precondition":  "更新后的前置条件",
		"priority":      "P0",
		"case_type":     "security",
		"assignee_id":   0,
	}, aliceToken)
	testCase := updated["test_case"].(map[string]any)
	if testCase["title"] != "更新后的用例标题" {
		t.Fatalf("updated test case title = %v", testCase)
	}
	if testCase["precondition"] != "更新后的前置条件" {
		t.Fatalf("updated test case precondition = %v", testCase)
	}
	if testCase["priority"] != "P0" || testCase["case_type"] != "security" {
		t.Fatalf("updated test case classification = %v", testCase)
	}
	if int(testCase["assignee_id"].(float64)) != 0 {
		t.Fatalf("updated test case assignee = %v, want 0", testCase["assignee_id"])
	}

	detail := getJSON(t, server, "/api/v1/test-cases/"+itoa(caseID), aliceToken)
	if len(detail["steps"].([]any)) != 1 {
		t.Fatalf("steps after test case update = %v, want unchanged", detail["steps"])
	}
	savedCase := detail["test_case"].(map[string]any)
	if savedCase["remark"] != "" || savedCase["import_module"] != "Android画质" {
		t.Fatalf("review fields after saving an empty remark = %v", savedCase)
	}

	forbidden := request(t, server, http.MethodPatch, "/api/v1/test-cases/"+itoa(caseID), map[string]any{
		"title":     "普通成员不能编辑用例",
		"priority":  "P1",
		"case_type": "functional",
	}, bobToken)
	if forbidden.Code != http.StatusForbidden {
		t.Fatalf("bob update test case status = %d, want 403; body = %s", forbidden.Code, forbidden.Body.String())
	}

	blank := request(t, server, http.MethodPatch, "/api/v1/test-cases/"+itoa(caseID), map[string]any{
		"title":     "",
		"priority":  "P1",
		"case_type": "functional",
	}, aliceToken)
	if blank.Code != http.StatusBadRequest {
		t.Fatalf("blank test case title status = %d, want 400; body = %s", blank.Code, blank.Body.String())
	}
}

func TestTestCaseStepsCanBeUpdated(t *testing.T) {
	server := app.NewTestServer()
	aliceToken := login(t, server, "alice", "alice123")
	bobToken := login(t, server, "bob", "bob123")

	postJSON(t, server, "/api/v1/projects/1/members", map[string]any{
		"user_id": 3,
		"role":    "developer",
	}, aliceToken)

	created := postJSON(t, server, "/api/v1/projects/1/test-cases", map[string]any{
		"title":        "步骤可编辑用例",
		"precondition": "已有旧步骤",
		"priority":     "P1",
		"case_type":    "functional",
		"steps": []map[string]any{
			{"action": "旧步骤一", "expected_result": "旧预期一"},
			{"action": "旧步骤二", "expected_result": "旧预期二"},
		},
	}, aliceToken)
	caseID := int(created["test_case"].(map[string]any)["id"].(float64))

	updated := patchJSON(t, server, "/api/v1/test-cases/"+itoa(caseID)+"/steps", map[string]any{
		"steps": []map[string]any{
			{"step_order": 2, "action": "提交表单", "expected_result": "保存成功"},
			{"step_order": 1, "action": "打开编辑页", "expected_result": "展示原步骤"},
		},
	}, aliceToken)
	steps := updated["steps"].([]any)
	if len(steps) != 2 {
		t.Fatalf("updated steps = %v, want two", steps)
	}
	first := steps[0].(map[string]any)
	second := steps[1].(map[string]any)
	if first["action"] != "打开编辑页" || second["action"] != "提交表单" {
		t.Fatalf("updated steps order = %v", steps)
	}

	detail := getJSON(t, server, "/api/v1/test-cases/"+itoa(caseID), aliceToken)
	detailSteps := detail["steps"].([]any)
	if len(detailSteps) != 2 || detailSteps[0].(map[string]any)["expected_result"] != "展示原步骤" {
		t.Fatalf("detail steps after update = %v", detailSteps)
	}

	forbidden := request(t, server, http.MethodPatch, "/api/v1/test-cases/"+itoa(caseID)+"/steps", map[string]any{
		"steps": []map[string]any{
			{"action": "无权限修改", "expected_result": "应被拒绝"},
		},
	}, bobToken)
	if forbidden.Code != http.StatusForbidden {
		t.Fatalf("bob update test case steps status = %d, want 403; body = %s", forbidden.Code, forbidden.Body.String())
	}

	blank := request(t, server, http.MethodPatch, "/api/v1/test-cases/"+itoa(caseID)+"/steps", map[string]any{
		"steps": []map[string]any{
			{"action": "", "expected_result": "缺少操作"},
		},
	}, aliceToken)
	if blank.Code != http.StatusBadRequest {
		t.Fatalf("blank test case step status = %d, want 400; body = %s", blank.Code, blank.Body.String())
	}
}

func TestTestCaseCanBeDeprecatedByDelete(t *testing.T) {
	server := app.NewTestServer()
	aliceToken := login(t, server, "alice", "alice123")
	bobToken := login(t, server, "bob", "bob123")

	postJSON(t, server, "/api/v1/projects/1/members", map[string]any{
		"user_id": 3,
		"role":    "developer",
	}, aliceToken)

	created := postJSON(t, server, "/api/v1/projects/1/test-cases", map[string]any{
		"title":     "Deprecated case keeps traceability",
		"priority":  "P1",
		"case_type": "functional",
		"steps": []map[string]any{
			{"action": "Open feature", "expected_result": "Feature is visible"},
		},
	}, aliceToken)
	caseID := int(created["test_case"].(map[string]any)["id"].(float64))

	forbidden := request(t, server, http.MethodDelete, "/api/v1/test-cases/"+itoa(caseID), nil, bobToken)
	if forbidden.Code != http.StatusForbidden {
		t.Fatalf("bob deprecate test case status = %d, want 403; body = %s", forbidden.Code, forbidden.Body.String())
	}

	deprecated := deleteJSON(t, server, "/api/v1/test-cases/"+itoa(caseID), aliceToken)
	testCase := deprecated["test_case"].(map[string]any)
	if testCase["status"] != "deprecated" {
		t.Fatalf("deprecated test case status = %v, want deprecated", testCase["status"])
	}

	detail := getJSON(t, server, "/api/v1/test-cases/"+itoa(caseID), aliceToken)
	if detail["test_case"].(map[string]any)["status"] != "deprecated" {
		t.Fatalf("deprecated detail = %v", detail["test_case"])
	}
	if len(detail["steps"].([]any)) != 1 {
		t.Fatalf("deprecated case steps = %v, want retained steps", detail["steps"])
	}

	filtered := getJSON(t, server, "/api/v1/projects/1/test-cases?status=deprecated", aliceToken)
	assertOnlyItemID(t, filtered["test_cases"].([]any), caseID)

	logs := getJSON(t, server, "/api/v1/projects/1/activity-logs", aliceToken)["activity_logs"].([]any)
	assertActivityLog(t, logs, "test_case", caseID, "deprecated")
}

func TestDeprecatedTestCaseCannotReceiveNewExecutionResult(t *testing.T) {
	server := app.NewTestServer()
	aliceToken := login(t, server, "alice", "alice123")

	created := postJSON(t, server, "/api/v1/projects/1/test-cases", map[string]any{
		"title":     "Deprecated case cannot be executed",
		"priority":  "P1",
		"case_type": "functional",
		"steps": []map[string]any{
			{"action": "Open old feature", "expected_result": "Old feature is hidden"},
		},
	}, aliceToken)
	caseID := int(created["test_case"].(map[string]any)["id"].(float64))
	deleteJSON(t, server, "/api/v1/test-cases/"+itoa(caseID), aliceToken)

	run := postJSON(t, server, "/api/v1/projects/1/test-runs", map[string]any{
		"name": "Deprecated execution guard",
	}, aliceToken)
	runID := int(run["test_run"].(map[string]any)["id"].(float64))
	rejected := request(t, server, http.MethodPost, "/api/v1/test-runs/"+itoa(runID)+"/results", map[string]any{
		"test_case_id": caseID,
		"executor_id":  2,
		"result":       "passed",
	}, aliceToken)
	if rejected.Code != http.StatusBadRequest {
		t.Fatalf("deprecated case execution status = %d, want 400; body = %s", rejected.Code, rejected.Body.String())
	}
}

func TestWorkItemDetailsReturnRelatedTraceability(t *testing.T) {
	server := app.NewTestServer()
	aliceToken := login(t, server, "alice", "alice123")

	task := postJSON(t, server, "/api/v1/projects/1/tasks", map[string]any{
		"title":       "会员导出需求",
		"description": "管理员可以导出会员报表",
		"type":        "requirement",
		"priority":    "P1",
	}, aliceToken)
	taskID := int(task["task"].(map[string]any)["id"].(float64))

	testCase := postJSON(t, server, "/api/v1/projects/1/test-cases", map[string]any{
		"source_task_id": taskID,
		"title":          "导出会员报表成功",
		"priority":       "P1",
		"case_type":      "functional",
		"steps": []map[string]any{
			{"action": "点击导出", "expected_result": "下载报表文件"},
		},
	}, aliceToken)
	caseID := int(testCase["test_case"].(map[string]any)["id"].(float64))

	bug := postJSON(t, server, "/api/v1/projects/1/bugs", map[string]any{
		"related_task_id":      taskID,
		"related_test_case_id": caseID,
		"title":                "导出报表文件为空",
		"severity":             "major",
		"priority":             "P1",
	}, aliceToken)
	bugID := int(bug["bug"].(map[string]any)["id"].(float64))

	taskDetail := getJSON(t, server, "/api/v1/tasks/"+itoa(taskID), aliceToken)
	assertOnlyItemID(t, taskDetail["related_test_cases"].([]any), caseID)
	assertOnlyItemID(t, taskDetail["related_bugs"].([]any), bugID)

	caseDetail := getJSON(t, server, "/api/v1/test-cases/"+itoa(caseID), aliceToken)
	assertNumber(t, caseDetail["source_task"].(map[string]any)["id"], taskID)
	assertOnlyItemID(t, caseDetail["related_bugs"].([]any), bugID)

	bugDetail := getJSON(t, server, "/api/v1/bugs/"+itoa(bugID), aliceToken)
	assertNumber(t, bugDetail["related_task"].(map[string]any)["id"], taskID)
	assertNumber(t, bugDetail["related_test_case"].(map[string]any)["id"], caseID)

	filteredCases := getJSON(t, server, "/api/v1/projects/1/test-cases?source_task_id="+itoa(taskID), aliceToken)
	assertOnlyItemID(t, filteredCases["test_cases"].([]any), caseID)

	filteredBugsByTask := getJSON(t, server, "/api/v1/projects/1/bugs?related_task_id="+itoa(taskID), aliceToken)
	assertOnlyItemID(t, filteredBugsByTask["bugs"].([]any), bugID)

	filteredBugsByCase := getJSON(t, server, "/api/v1/projects/1/bugs?related_test_case_id="+itoa(caseID), aliceToken)
	assertOnlyItemID(t, filteredBugsByCase["bugs"].([]any), bugID)
}

func TestTaskDetailReturnsDirectSubtasksAndRejectsCrossProjectParent(t *testing.T) {
	server := app.NewTestServer()
	aliceToken := login(t, server, "alice", "alice123")
	adminToken := login(t, server, "admin", "admin123")

	parent := postJSON(t, server, "/api/v1/projects/1/tasks", map[string]any{
		"title":    "Parent task",
		"type":     "development",
		"priority": "P2",
	}, aliceToken)
	parentID := int(parent["task"].(map[string]any)["id"].(float64))
	child := postJSON(t, server, "/api/v1/projects/1/tasks", map[string]any{
		"title":          "Child task",
		"type":           "development",
		"priority":       "P2",
		"parent_task_id": parentID,
	}, aliceToken)
	childID := int(child["task"].(map[string]any)["id"].(float64))

	detail := getJSON(t, server, "/api/v1/tasks/"+itoa(parentID), aliceToken)
	subtasks, ok := detail["subtasks"].([]any)
	if !ok {
		t.Fatalf("subtasks = %T, want []any", detail["subtasks"])
	}
	assertOnlyItemID(t, subtasks, childID)

	otherProject := postJSON(t, server, "/api/v1/projects", map[string]string{
		"name": "Subtask isolation project",
		"code": "SUBISO",
	}, adminToken)
	otherProjectID := int(otherProject["project"].(map[string]any)["id"].(float64))
	foreignParent := postJSON(t, server, "/api/v1/projects/"+itoa(otherProjectID)+"/tasks", map[string]any{
		"title":    "Foreign parent",
		"type":     "development",
		"priority": "P2",
	}, adminToken)
	foreignParentID := int(foreignParent["task"].(map[string]any)["id"].(float64))

	rejected := request(t, server, http.MethodPost, "/api/v1/projects/1/tasks", map[string]any{
		"title":          "Rejected child",
		"type":           "development",
		"priority":       "P2",
		"parent_task_id": foreignParentID,
	}, aliceToken)
	if rejected.Code != http.StatusBadRequest {
		t.Fatalf("cross-project parent status = %d, want %d; body = %s", rejected.Code, http.StatusBadRequest, rejected.Body.String())
	}
}

func TestWorkItemCommentsAreCreatedAndReturnedInDetails(t *testing.T) {
	server := app.NewTestServer()
	aliceToken := login(t, server, "alice", "alice123")
	bobToken := login(t, server, "bob", "bob123")

	postJSON(t, server, "/api/v1/projects/1/members", map[string]any{
		"user_id": 3,
		"role":    "developer",
	}, aliceToken)

	task := postJSON(t, server, "/api/v1/projects/1/tasks", map[string]any{
		"title":    "Commentable task",
		"type":     "development",
		"priority": "P1",
	}, aliceToken)
	taskID := int(task["task"].(map[string]any)["id"].(float64))

	bug := postJSON(t, server, "/api/v1/projects/1/bugs", map[string]any{
		"title":    "Commentable bug",
		"severity": "major",
		"priority": "P1",
	}, aliceToken)
	bugID := int(bug["bug"].(map[string]any)["id"].(float64))

	testCase := postJSON(t, server, "/api/v1/projects/1/test-cases", map[string]any{
		"title":     "Commentable case",
		"priority":  "P1",
		"case_type": "functional",
		"steps": []map[string]any{
			{"action": "Open detail", "expected_result": "Comments are visible"},
		},
	}, aliceToken)
	caseID := int(testCase["test_case"].(map[string]any)["id"].(float64))

	taskComment := postJSON(t, server, "/api/v1/tasks/"+itoa(taskID)+"/comments", map[string]any{
		"content": "Please check the acceptance criteria.",
	}, bobToken)
	assertComment(t, taskComment["comment"].(map[string]any), "task", taskID, 3, "acceptance criteria")

	bugComment := postJSON(t, server, "/api/v1/bugs/"+itoa(bugID)+"/comments", map[string]any{
		"content": "Reproduced on the latest build.",
	}, bobToken)
	assertComment(t, bugComment["comment"].(map[string]any), "bug", bugID, 3, "latest build")

	caseComment := postJSON(t, server, "/api/v1/test-cases/"+itoa(caseID)+"/comments", map[string]any{
		"content": "Add a negative path before approval.",
	}, bobToken)
	assertComment(t, caseComment["comment"].(map[string]any), "test_case", caseID, 3, "negative path")

	taskDetail := getJSON(t, server, "/api/v1/tasks/"+itoa(taskID), aliceToken)
	assertDetailHasComment(t, taskDetail["comments"].([]any), "acceptance criteria")
	bugDetail := getJSON(t, server, "/api/v1/bugs/"+itoa(bugID), aliceToken)
	assertDetailHasComment(t, bugDetail["comments"].([]any), "latest build")
	caseDetail := getJSON(t, server, "/api/v1/test-cases/"+itoa(caseID), aliceToken)
	assertDetailHasComment(t, caseDetail["comments"].([]any), "negative path")

	adminToken := login(t, server, "admin", "admin123")
	project := postJSON(t, server, "/api/v1/projects", map[string]string{
		"name": "Comment isolation",
		"code": "CISO",
	}, adminToken)
	projectID := int(project["project"].(map[string]any)["id"].(float64))
	isolatedTask := postJSON(t, server, "/api/v1/projects/"+itoa(projectID)+"/tasks", map[string]any{
		"title":    "Private task",
		"type":     "development",
		"priority": "P2",
	}, adminToken)
	isolatedTaskID := int(isolatedTask["task"].(map[string]any)["id"].(float64))
	forbidden := request(t, server, http.MethodPost, "/api/v1/tasks/"+itoa(isolatedTaskID)+"/comments", map[string]any{
		"content": "I should not be able to comment here.",
	}, bobToken)
	if forbidden.Code != http.StatusForbidden {
		t.Fatalf("outsider comment status = %d, want 403; body = %s", forbidden.Code, forbidden.Body.String())
	}

	blank := request(t, server, http.MethodPost, "/api/v1/tasks/"+itoa(taskID)+"/comments", map[string]any{
		"content": "  ",
	}, bobToken)
	if blank.Code != http.StatusBadRequest {
		t.Fatalf("blank comment status = %d, want 400; body = %s", blank.Code, blank.Body.String())
	}
}

func TestTaskMultipartCommentsCreateAttachmentsAndPreserveStandaloneAttachments(t *testing.T) {
	uploadDir := t.TempDir()
	t.Setenv("UPLOAD_DIR", uploadDir)
	server := app.NewTestServer()
	aliceToken := login(t, server, "alice", "alice123")
	bobToken := login(t, server, "bob", "bob123")
	postJSON(t, server, "/api/v1/projects/1/members", map[string]any{
		"user_id": 3,
		"role":    "developer",
	}, aliceToken)
	task := postJSON(t, server, "/api/v1/projects/1/tasks", map[string]any{
		"title":    "Multipart comment task",
		"type":     "development",
		"priority": "P1",
	}, aliceToken)
	taskID := int(task["task"].(map[string]any)["id"].(float64))
	commentPath := "/api/v1/tasks/" + itoa(taskID) + "/comments"

	created := multipartCommentRequest(t, server, commentPath, "Review both files", []multipartCommentAttachment{
		{filename: `..\screen.png`, contentType: "image/png", content: "\x89PNG\r\n\x1a\n"},
		{filename: "notes.txt", contentType: "text/plain", content: "notes body"},
	}, bobToken)
	if created.Code != http.StatusCreated {
		t.Fatalf("multipart comment status = %d, want 201; body = %s", created.Code, created.Body.String())
	}
	comment := decodeObject(t, created.Body.Bytes())["comment"].(map[string]any)
	assertComment(t, comment, "task", taskID, 3, "Review both files")
	commentID := int(comment["id"].(float64))
	attachments := comment["attachments"].([]any)
	if len(attachments) != 2 {
		t.Fatalf("comment attachments = %v, want two", attachments)
	}
	attachmentIDs := make([]int, 0, 2)
	for _, item := range attachments {
		attachment := item.(map[string]any)
		assertNumber(t, attachment["comment_id"], commentID)
		attachmentIDs = append(attachmentIDs, int(attachment["id"].(float64)))
	}

	attachmentOnly := multipartCommentRequest(t, server, commentPath, "", []multipartCommentAttachment{
		{filename: "only.pdf", contentType: "application/pdf", content: "pdf body"},
	}, bobToken)
	if attachmentOnly.Code != http.StatusCreated {
		t.Fatalf("attachment-only comment status = %d, want 201; body = %s", attachmentOnly.Code, attachmentOnly.Body.String())
	}
	attachmentOnlyComment := decodeObject(t, attachmentOnly.Body.Bytes())["comment"].(map[string]any)
	if len(attachmentOnlyComment["attachments"].([]any)) != 1 {
		t.Fatalf("attachment-only comment = %v, want one attachment", attachmentOnlyComment)
	}

	empty := multipartCommentRequest(t, server, commentPath, "", nil, bobToken)
	if empty.Code != http.StatusBadRequest {
		t.Fatalf("empty multipart comment status = %d, want 400; body = %s", empty.Code, empty.Body.String())
	}

	adminToken := login(t, server, "admin", "admin123")
	privateProject := postJSON(t, server, "/api/v1/projects", map[string]string{"name": "Private multipart comments", "code": "PMC"}, adminToken)
	privateProjectID := int(privateProject["project"].(map[string]any)["id"].(float64))
	privateTask := postJSON(t, server, "/api/v1/projects/"+itoa(privateProjectID)+"/tasks", map[string]any{
		"title": "Private task", "type": "development", "priority": "P2",
	}, adminToken)
	privateTaskID := int(privateTask["task"].(map[string]any)["id"].(float64))
	before, err := os.ReadDir(uploadDir)
	if err != nil {
		t.Fatal(err)
	}
	forbidden := multipartCommentRequest(t, server, "/api/v1/tasks/"+itoa(privateTaskID)+"/comments", "hidden", []multipartCommentAttachment{
		{filename: "blocked.txt", contentType: "text/plain", content: "must not persist"},
	}, bobToken)
	if forbidden.Code != http.StatusForbidden {
		t.Fatalf("outsider multipart comment status = %d, want 403; body = %s", forbidden.Code, forbidden.Body.String())
	}
	after, err := os.ReadDir(uploadDir)
	if err != nil {
		t.Fatal(err)
	}
	if len(after) != len(before) {
		t.Fatalf("outsider upload left files: before=%d after=%d", len(before), len(after))
	}

	detail := getJSON(t, server, "/api/v1/tasks/"+itoa(taskID), aliceToken)
	detailComments := detail["comments"].([]any)
	if len(detailComments) != 2 || len(detailComments[0].(map[string]any)["attachments"].([]any)) != 2 {
		t.Fatalf("task detail comments = %v, want hydrated multipart comments", detailComments)
	}
	if topLevel := detail["attachments"].([]any); len(topLevel) != 0 {
		t.Fatalf("top-level attachments = %v, want no comment attachments", topLevel)
	}

	for index, want := range []struct {
		body        string
		contentType string
		filename    string
	}{{"\x89PNG\r\n\x1a\n", "image/png", "screen.png"}, {"notes body", "text/plain; charset=utf-8", "notes.txt"}} {
		download := request(t, server, http.MethodGet, "/api/v1/attachments/"+itoa(attachmentIDs[index])+"/download", nil, aliceToken)
		if download.Code != http.StatusOK || download.Body.String() != want.body {
			t.Fatalf("download %d status/body = %d/%q, want 200/%q", index, download.Code, download.Body.String(), want.body)
		}
		if got := download.Header().Get("Content-Type"); got != want.contentType {
			t.Fatalf("download %d Content-Type = %q, want %q", index, got, want.contentType)
		}
		if got := download.Header().Get("Content-Disposition"); !strings.Contains(got, want.filename) {
			t.Fatalf("download %d Content-Disposition = %q, want filename %q", index, got, want.filename)
		}
	}

	standalone := uploadAttachment(t, server, "/api/v1/tasks/"+itoa(taskID)+"/attachments", "standalone.txt", "text/plain", "standalone body", bobToken)
	standaloneAttachment := standalone["attachment"].(map[string]any)
	if _, exists := standaloneAttachment["comment_id"]; exists {
		t.Fatalf("standalone attachment comment_id = %v, want omitted", standaloneAttachment["comment_id"])
	}
	detail = getJSON(t, server, "/api/v1/tasks/"+itoa(taskID), aliceToken)
	topLevel := detail["attachments"].([]any)
	if len(topLevel) != 1 || topLevel[0].(map[string]any)["file_name"] != "standalone.txt" {
		t.Fatalf("top-level attachments = %v, want standalone attachment only", topLevel)
	}
}

func TestTaskMultipartCommentDetectsContentTypeInsteadOfTrustingUploadHeader(t *testing.T) {
	t.Setenv("UPLOAD_DIR", t.TempDir())
	server := app.NewTestServer()
	token := login(t, server, "alice", "alice123")
	task := postJSON(t, server, "/api/v1/projects/1/tasks", map[string]any{
		"title": "Spoofed attachment MIME", "type": "development", "priority": "P1",
	}, token)
	taskID := int(task["task"].(map[string]any)["id"].(float64))
	resp := multipartCommentRequest(t, server, "/api/v1/tasks/"+itoa(taskID)+"/comments", "mime", []multipartCommentAttachment{
		{filename: `folder\proof.txt`, contentType: "image/png", content: "plain evidence"},
	}, token)
	if resp.Code != http.StatusCreated {
		t.Fatalf("spoofed MIME comment status = %d, want 201; body = %s", resp.Code, resp.Body.String())
	}
	attachment := decodeObject(t, resp.Body.Bytes())["comment"].(map[string]any)["attachments"].([]any)[0].(map[string]any)
	if attachment["file_name"] != "proof.txt" {
		t.Fatalf("file_name = %v, want cross-platform base name proof.txt", attachment["file_name"])
	}
	if attachment["content_type"] != "text/plain; charset=utf-8" {
		t.Fatalf("content_type = %v, want detected text/plain", attachment["content_type"])
	}
	download := request(t, server, http.MethodGet, "/api/v1/attachments/"+itoa(int(attachment["id"].(float64)))+"/download", nil, token)
	if got := download.Header().Get("Content-Type"); got != "text/plain; charset=utf-8" {
		t.Fatalf("download Content-Type = %q, want detected text/plain", got)
	}
}

func TestMultipartUploadCleanupAndPermissionsSourceContract(t *testing.T) {
	raw, err := os.ReadFile("app.go")
	if err != nil {
		t.Fatal(err)
	}
	source := string(raw)
	for _, contract := range []string{
		`defer func() {`,
		`if r.MultipartForm != nil {`,
		`r.MultipartForm.RemoveAll()`,
		`os.MkdirAll(uploadDir, 0700)`,
		`os.WriteFile(targetPath, fileData, 0600)`,
		`_ = os.Remove(targetPath)`,
		`_ = app.minio.DeleteObject(storageKey)`,
		`http.DetectContentType(fileData)`,
		`strings.ReplaceAll(strings.TrimSpace(header.Filename), "\\", "/")`,
	} {
		if !strings.Contains(source, contract) {
			t.Errorf("app.go missing multipart safety contract %q", contract)
		}
	}
}

func TestTaskMultipartCommentCleansStagedFilesWhenLaterAttachmentFails(t *testing.T) {
	uploadDir := t.TempDir()
	t.Setenv("UPLOAD_DIR", uploadDir)
	server := app.NewTestServer()
	aliceToken := login(t, server, "alice", "alice123")
	task := postJSON(t, server, "/api/v1/projects/1/tasks", map[string]any{
		"title": "Cleanup staged comment files", "type": "development", "priority": "P1",
	}, aliceToken)
	taskID := int(task["task"].(map[string]any)["id"].(float64))

	resp := multipartCommentRequest(t, server, "/api/v1/tasks/"+itoa(taskID)+"/comments", "cleanup", []multipartCommentAttachment{
		{filename: "staged.txt", contentType: "text/plain", content: "persisted before failure"},
		{filename: "empty.txt", contentType: "text/plain", content: ""},
	}, aliceToken)
	if resp.Code != http.StatusBadRequest {
		t.Fatalf("partially invalid multipart status = %d, want 400; body = %s", resp.Code, resp.Body.String())
	}
	files, err := os.ReadDir(uploadDir)
	if err != nil {
		t.Fatal(err)
	}
	if len(files) != 0 {
		t.Fatalf("staged upload files after failure = %v, want empty directory", files)
	}
}

func TestTaskWorkLogsCanBeCreatedAndListed(t *testing.T) {
	server := app.NewTestServer()
	aliceToken := login(t, server, "alice", "alice123")
	bobToken := login(t, server, "bob", "bob123")

	postJSON(t, server, "/api/v1/projects/1/members", map[string]any{
		"user_id": 3,
		"role":    "developer",
	}, aliceToken)

	task := postJSON(t, server, "/api/v1/projects/1/tasks", map[string]any{
		"title":       "Log implementation time",
		"type":        "development",
		"priority":    "P1",
		"assignee_id": 3,
	}, aliceToken)
	taskID := int(task["task"].(map[string]any)["id"].(float64))

	created := postJSON(t, server, "/api/v1/tasks/"+itoa(taskID)+"/work-logs", map[string]any{
		"minutes":     90,
		"work_date":   "2026-07-03",
		"description": "Implemented task work log API",
	}, bobToken)
	workLog := created["work_log"].(map[string]any)
	assertNumber(t, workLog["task_id"], taskID)
	assertNumber(t, workLog["project_id"], 1)
	assertNumber(t, workLog["user_id"], 3)
	assertNumber(t, workLog["minutes"], 90)
	if workLog["work_date"] != "2026-07-03" {
		t.Fatalf("work_date = %v, want 2026-07-03", workLog["work_date"])
	}

	listed := getJSON(t, server, "/api/v1/tasks/"+itoa(taskID)+"/work-logs", aliceToken)
	workLogs := listed["work_logs"].([]any)
	if len(workLogs) != 1 {
		t.Fatalf("listed work logs = %v, want one item", workLogs)
	}
	assertNumber(t, workLogs[0].(map[string]any)["minutes"], 90)

	taskDetail := getJSON(t, server, "/api/v1/tasks/"+itoa(taskID), aliceToken)
	detailLogs := taskDetail["work_logs"].([]any)
	if len(detailLogs) != 1 {
		t.Fatalf("detail work logs = %v, want one item", detailLogs)
	}
	assertNumber(t, detailLogs[0].(map[string]any)["minutes"], 90)

	statsBody := getJSON(t, server, "/api/v1/projects/1/stats", aliceToken)
	stats := statsBody["stats"].(map[string]any)
	assertNumber(t, stats["work_log_minutes_total"], 90)

	reportBody := getJSON(t, server, "/api/v1/projects/1/report", aliceToken)
	reportSummary := reportBody["report"].(map[string]any)["summary"].(map[string]any)
	assertNumber(t, reportSummary["work_log_minutes_total"], 90)

	invalid := request(t, server, http.MethodPost, "/api/v1/tasks/"+itoa(taskID)+"/work-logs", map[string]any{
		"minutes": 0,
	}, bobToken)
	if invalid.Code != http.StatusBadRequest {
		t.Fatalf("invalid work log status = %d, want 400; body = %s", invalid.Code, invalid.Body.String())
	}

	adminToken := login(t, server, "admin", "admin123")
	project := postJSON(t, server, "/api/v1/projects", map[string]string{
		"name": "Work log isolation",
		"code": "WISO",
	}, adminToken)
	projectID := int(project["project"].(map[string]any)["id"].(float64))
	isolatedTask := postJSON(t, server, "/api/v1/projects/"+itoa(projectID)+"/tasks", map[string]any{
		"title":    "Private task",
		"type":     "development",
		"priority": "P2",
	}, adminToken)
	isolatedTaskID := int(isolatedTask["task"].(map[string]any)["id"].(float64))

	forbiddenCreate := request(t, server, http.MethodPost, "/api/v1/tasks/"+itoa(isolatedTaskID)+"/work-logs", map[string]any{
		"minutes": 30,
	}, bobToken)
	if forbiddenCreate.Code != http.StatusForbidden {
		t.Fatalf("outsider work log status = %d, want 403; body = %s", forbiddenCreate.Code, forbiddenCreate.Body.String())
	}

	forbiddenList := request(t, server, http.MethodGet, "/api/v1/tasks/"+itoa(isolatedTaskID)+"/work-logs", nil, bobToken)
	if forbiddenList.Code != http.StatusForbidden {
		t.Fatalf("outsider work log list status = %d, want 403; body = %s", forbiddenList.Code, forbiddenList.Body.String())
	}
}

func TestWorkLogCenterListsVisibleLogsAndSummary(t *testing.T) {
	server := app.NewTestServer()
	adminToken := login(t, server, "admin", "admin123")
	aliceToken := login(t, server, "alice", "alice123")
	bobToken := login(t, server, "bob", "bob123")

	postJSON(t, server, "/api/v1/projects/1/members", map[string]any{
		"user_id": 3,
		"role":    "developer",
	}, aliceToken)

	bobTask := postJSON(t, server, "/api/v1/projects/1/tasks", map[string]any{
		"title":       "Bob work log task",
		"type":        "development",
		"priority":    "P1",
		"assignee_id": 3,
	}, aliceToken)
	bobTaskID := int(bobTask["task"].(map[string]any)["id"].(float64))
	aliceTask := postJSON(t, server, "/api/v1/projects/1/tasks", map[string]any{
		"title":       "Alice review task",
		"type":        "testing",
		"priority":    "P2",
		"assignee_id": 2,
	}, aliceToken)
	aliceTaskID := int(aliceTask["task"].(map[string]any)["id"].(float64))

	postJSON(t, server, "/api/v1/tasks/"+itoa(bobTaskID)+"/work-logs", map[string]any{
		"minutes":     90,
		"work_date":   "2026-07-03",
		"description": "Backend implementation",
	}, bobToken)
	postJSON(t, server, "/api/v1/tasks/"+itoa(aliceTaskID)+"/work-logs", map[string]any{
		"minutes":     30,
		"work_date":   "2026-07-03",
		"description": "Review and acceptance",
	}, aliceToken)

	isolatedProject := postJSON(t, server, "/api/v1/projects", map[string]string{
		"name": "Work log hidden project",
		"code": "WLH",
	}, adminToken)
	isolatedProjectID := int(isolatedProject["project"].(map[string]any)["id"].(float64))
	isolatedTask := postJSON(t, server, "/api/v1/projects/"+itoa(isolatedProjectID)+"/tasks", map[string]any{
		"title":    "Hidden work",
		"type":     "development",
		"priority": "P2",
	}, adminToken)
	isolatedTaskID := int(isolatedTask["task"].(map[string]any)["id"].(float64))
	postJSON(t, server, "/api/v1/tasks/"+itoa(isolatedTaskID)+"/work-logs", map[string]any{
		"minutes":   60,
		"work_date": "2026-07-04",
	}, adminToken)

	center := getJSON(t, server, "/api/v1/work-logs?project_id=1", aliceToken)
	logs := center["work_logs"].([]any)
	if len(logs) != 2 {
		t.Fatalf("work log center logs = %v, want two visible logs", logs)
	}
	first := logs[0].(map[string]any)
	assertNumber(t, first["task_id"], bobTaskID)
	if first["task_title"] != "Bob work log task" {
		t.Fatalf("task_title = %v, want Bob work log task", first["task_title"])
	}
	summary := center["summary"].(map[string]any)
	assertNumber(t, summary["total_minutes"], 120)
	assertNumber(t, summary["log_count"], 2)
	assertWorkLogUserMinutes(t, summary["user_minutes"].([]any), 2, 30)
	assertWorkLogUserMinutes(t, summary["user_minutes"].([]any), 3, 90)

	bobFiltered := getJSON(t, server, "/api/v1/work-logs?project_id=1&user_id=3&date_from=2026-07-03&date_to=2026-07-03", bobToken)
	filteredLogs := bobFiltered["work_logs"].([]any)
	if len(filteredLogs) != 1 {
		t.Fatalf("filtered work logs = %v, want one Bob log", filteredLogs)
	}
	assertNumber(t, bobFiltered["summary"].(map[string]any)["total_minutes"], 90)

	bobAll := getJSON(t, server, "/api/v1/work-logs", bobToken)
	assertNumber(t, bobAll["summary"].(map[string]any)["total_minutes"], 120)

	forbidden := request(t, server, http.MethodGet, "/api/v1/work-logs?project_id="+itoa(isolatedProjectID), nil, bobToken)
	if forbidden.Code != http.StatusForbidden {
		t.Fatalf("hidden project work log status = %d, want 403; body = %s", forbidden.Code, forbidden.Body.String())
	}
}

func TestTaskAttachmentDeleteLifecycleAndPermissions(t *testing.T) {
	uploadDir := t.TempDir()
	t.Setenv("UPLOAD_DIR", uploadDir)
	server := app.NewTestServer()
	aliceToken := login(t, server, "alice", "alice123")
	bobToken := login(t, server, "bob", "bob123")
	adminToken := login(t, server, "admin", "admin123")

	postJSON(t, server, "/api/v1/projects/1/members", map[string]any{
		"user_id": 3,
		"role":    "tester",
	}, aliceToken)
	task := postJSON(t, server, "/api/v1/projects/1/tasks", map[string]any{
		"title":    "Delete task attachment",
		"type":     "development",
		"priority": "P1",
	}, aliceToken)
	taskID := int(task["task"].(map[string]any)["id"].(float64))
	taskPath := "/api/v1/tasks/" + itoa(taskID)

	aliceAttachment := uploadAttachment(t, server, taskPath+"/attachments", "alice.txt", "text/plain", "alice attachment", aliceToken)["attachment"].(map[string]any)
	aliceAttachmentID := int(aliceAttachment["id"].(float64))
	aliceAttachmentPath := filepath.Join(uploadDir, aliceAttachment["storage_key"].(string))
	if _, err := os.Stat(aliceAttachmentPath); err != nil {
		t.Fatalf("uploaded local attachment missing: %v", err)
	}

	unauthorized := request(t, server, http.MethodDelete, "/api/v1/attachments/"+itoa(aliceAttachmentID), nil, "")
	if unauthorized.Code != http.StatusUnauthorized {
		t.Fatalf("unauthenticated delete status = %d, want 401; body = %s", unauthorized.Code, unauthorized.Body.String())
	}
	downloadDelete := request(t, server, http.MethodDelete, "/api/v1/attachments/"+itoa(aliceAttachmentID)+"/download", nil, aliceToken)
	if downloadDelete.Code != http.StatusNotFound {
		t.Fatalf("DELETE download status = %d, want 404; body = %s", downloadDelete.Code, downloadDelete.Body.String())
	}

	forbidden := request(t, server, http.MethodDelete, "/api/v1/attachments/"+itoa(aliceAttachmentID), nil, bobToken)
	if forbidden.Code != http.StatusForbidden {
		t.Fatalf("member delete status = %d, want 403; body = %s", forbidden.Code, forbidden.Body.String())
	}
	if _, err := os.Stat(aliceAttachmentPath); err != nil {
		t.Fatalf("forbidden delete removed local attachment: %v", err)
	}
	if detail := getJSON(t, server, taskPath, aliceToken); len(detail["attachments"].([]any)) != 1 {
		t.Fatalf("attachments after forbidden delete = %v, want original record", detail["attachments"])
	}
	if download := request(t, server, http.MethodGet, "/api/v1/attachments/"+itoa(aliceAttachmentID)+"/download", nil, aliceToken); download.Code != http.StatusOK {
		t.Fatalf("download after forbidden delete status = %d, want 200; body = %s", download.Code, download.Body.String())
	}
	attachmentProjected := false
	for _, item := range getJSON(t, server, "/api/v1/projects/1/task-activity-logs", aliceToken)["activity_logs"].([]any) {
		activity := item.(map[string]any)
		attachment, exists := activity["attachment"].(map[string]any)
		if exists && int(attachment["id"].(float64)) == aliceAttachmentID {
			attachmentProjected = true
		}
	}
	if !attachmentProjected {
		t.Fatal("uploaded attachment was not projected in task activity before deletion")
	}

	deleted := request(t, server, http.MethodDelete, "/api/v1/attachments/"+itoa(aliceAttachmentID), nil, aliceToken)
	if deleted.Code != http.StatusNoContent || deleted.Body.Len() != 0 {
		t.Fatalf("uploader delete status/body = %d/%q, want 204/empty", deleted.Code, deleted.Body.String())
	}
	if _, err := os.Stat(aliceAttachmentPath); !os.IsNotExist(err) {
		t.Fatalf("deleted local attachment stat error = %v, want not exist", err)
	}
	if detail := getJSON(t, server, taskPath, aliceToken); len(detail["attachments"].([]any)) != 0 {
		t.Fatalf("attachments after delete = %v, want empty", detail["attachments"])
	}
	for _, item := range getJSON(t, server, "/api/v1/projects/1/task-activity-logs", aliceToken)["activity_logs"].([]any) {
		activity := item.(map[string]any)
		attachment, exists := activity["attachment"].(map[string]any)
		if exists && int(attachment["id"].(float64)) == aliceAttachmentID {
			t.Fatalf("deleted attachment remains projected in task activity: %v", activity)
		}
	}
	if download := request(t, server, http.MethodGet, "/api/v1/attachments/"+itoa(aliceAttachmentID)+"/download", nil, aliceToken); download.Code != http.StatusNotFound {
		t.Fatalf("download after delete status = %d, want 404; body = %s", download.Code, download.Body.String())
	}
	if repeated := request(t, server, http.MethodDelete, "/api/v1/attachments/"+itoa(aliceAttachmentID), nil, aliceToken); repeated.Code != http.StatusNotFound {
		t.Fatalf("repeated delete status = %d, want 404; body = %s", repeated.Code, repeated.Body.String())
	}

	comment := multipartCommentRequest(t, server, taskPath+"/comments", "comment evidence", []multipartCommentAttachment{{filename: "comment.txt", contentType: "text/plain", content: "comment attachment"}}, aliceToken)
	if comment.Code != http.StatusCreated {
		t.Fatalf("create comment attachment status = %d, want 201; body = %s", comment.Code, comment.Body.String())
	}
	commentAttachment := decodeObject(t, comment.Body.Bytes())["comment"].(map[string]any)["attachments"].([]any)[0].(map[string]any)
	commentAttachmentID := int(commentAttachment["id"].(float64))
	commentAttachmentPath := filepath.Join(uploadDir, commentAttachment["storage_key"].(string))
	if rejected := request(t, server, http.MethodDelete, "/api/v1/attachments/"+itoa(commentAttachmentID), nil, aliceToken); rejected.Code != http.StatusNotFound {
		t.Fatalf("comment attachment delete status = %d, want 404; body = %s", rejected.Code, rejected.Body.String())
	}
	if _, err := os.Stat(commentAttachmentPath); err != nil {
		t.Fatalf("comment attachment removed by rejected delete: %v", err)
	}
	if download := request(t, server, http.MethodGet, "/api/v1/attachments/"+itoa(commentAttachmentID)+"/download", nil, aliceToken); download.Code != http.StatusOK {
		t.Fatalf("comment attachment download status = %d, want 200; body = %s", download.Code, download.Body.String())
	}

	ownerAttachment := uploadAttachment(t, server, taskPath+"/attachments", "member.txt", "text/plain", "owner delete", bobToken)["attachment"].(map[string]any)
	ownerAttachmentID := int(ownerAttachment["id"].(float64))
	ownerAttachmentPath := filepath.Join(uploadDir, ownerAttachment["storage_key"].(string))
	if ownerDelete := request(t, server, http.MethodDelete, "/api/v1/attachments/"+itoa(ownerAttachmentID), nil, aliceToken); ownerDelete.Code != http.StatusNoContent || ownerDelete.Body.Len() != 0 {
		t.Fatalf("project owner delete status/body = %d/%q, want 204/empty", ownerDelete.Code, ownerDelete.Body.String())
	}
	if _, err := os.Stat(ownerAttachmentPath); !os.IsNotExist(err) {
		t.Fatalf("project owner delete left local attachment: %v", err)
	}

	adminAttachment := uploadAttachment(t, server, taskPath+"/attachments", "admin.txt", "text/plain", "admin delete", aliceToken)["attachment"].(map[string]any)
	adminAttachmentID := int(adminAttachment["id"].(float64))
	adminAttachmentPath := filepath.Join(uploadDir, adminAttachment["storage_key"].(string))
	if adminDelete := request(t, server, http.MethodDelete, "/api/v1/attachments/"+itoa(adminAttachmentID), nil, adminToken); adminDelete.Code != http.StatusNoContent || adminDelete.Body.Len() != 0 {
		t.Fatalf("system admin delete status/body = %d/%q, want 204/empty", adminDelete.Code, adminDelete.Body.String())
	}
	if _, err := os.Stat(adminAttachmentPath); !os.IsNotExist(err) {
		t.Fatalf("system admin delete left local attachment: %v", err)
	}
}

func TestTaskAttachmentDeleteCleanupIsBestEffort(t *testing.T) {
	uploadDir := t.TempDir()
	t.Setenv("UPLOAD_DIR", uploadDir)
	deleteObjectCalls := 0
	minioServer := newInProcessHTTPServer(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodDelete {
			deleteObjectCalls++
		}
		w.WriteHeader(http.StatusInternalServerError)
	}))
	minioClient := storage.NewMinIOClient(storage.MinIOConfig{
		HTTPClient: minioServer.Client(),
		Endpoint:   strings.TrimPrefix(minioServer.URL, "http://"),
		AccessKey:  "test-access-key",
		SecretKey:  "test-secret-key",
		Bucket:     "attachments",
	})
	server := app.New(storepkg.NewMemoryStore(), auth.NewTokenService("local-test-secret"), "", nil, minioClient).Routes()
	aliceToken := login(t, server, "alice", "alice123")
	task := postJSON(t, server, "/api/v1/projects/1/tasks", map[string]any{
		"title": "Best effort attachment cleanup", "type": "development", "priority": "P1",
	}, aliceToken)
	taskPath := "/api/v1/tasks/" + itoa(int(task["task"].(map[string]any)["id"].(float64)))

	upload := func(name string) (int, string) {
		attachment := uploadAttachment(t, server, taskPath+"/attachments", name, "text/plain", name, aliceToken)["attachment"].(map[string]any)
		return int(attachment["id"].(float64)), filepath.Join(uploadDir, attachment["storage_key"].(string))
	}
	deleteAttachment := func(attachmentID int) *httptest.ResponseRecorder {
		return request(t, server, http.MethodDelete, "/api/v1/attachments/"+itoa(attachmentID), nil, aliceToken)
	}

	minioFailureID, minioFailurePath := upload("minio-failure.txt")
	deleteCallsBefore := deleteObjectCalls
	if deleted := deleteAttachment(minioFailureID); deleted.Code != http.StatusNoContent || deleted.Body.Len() != 0 {
		t.Fatalf("delete after MinIO failure status/body = %d/%q, want 204/empty", deleted.Code, deleted.Body.String())
	}
	if deleteObjectCalls != deleteCallsBefore+1 {
		t.Fatalf("MinIO delete calls after attachment delete = %d, want %d", deleteObjectCalls, deleteCallsBefore+1)
	}
	if _, err := os.Stat(minioFailurePath); !os.IsNotExist(err) {
		t.Fatalf("local attachment remains after MinIO delete failure: %v", err)
	}

	localFailureID, localFailurePath := upload("local-failure.txt")
	if err := os.Remove(localFailurePath); err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(localFailurePath, 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(localFailurePath, "keep"), []byte("keep"), 0600); err != nil {
		t.Fatal(err)
	}
	if deleted := deleteAttachment(localFailureID); deleted.Code != http.StatusNoContent || deleted.Body.Len() != 0 {
		t.Fatalf("delete after local cleanup failure status/body = %d/%q, want 204/empty", deleted.Code, deleted.Body.String())
	}

	missingFileID, missingFilePath := upload("missing-file.txt")
	if err := os.Remove(missingFilePath); err != nil {
		t.Fatal(err)
	}
	if deleted := deleteAttachment(missingFileID); deleted.Code != http.StatusNoContent || deleted.Body.Len() != 0 {
		t.Fatalf("delete after missing local file status/body = %d/%q, want 204/empty", deleted.Code, deleted.Body.String())
	}
}

func TestBugAttachmentDeleteLifecycle(t *testing.T) {
	uploadDir := t.TempDir()
	t.Setenv("UPLOAD_DIR", uploadDir)
	server := app.New(storepkg.NewMemoryStore(), auth.NewTokenService("local-test-secret"), "", nil, nil).Routes()
	aliceToken := login(t, server, "alice", "alice123")
	bug := postJSON(t, server, "/api/v1/projects/1/bugs", map[string]any{
		"title": "Bug attachment delete", "type": "功能", "priority": "P1",
	}, aliceToken)["bug"].(map[string]any)
	bugPath := "/api/v1/bugs/" + itoa(int(bug["id"].(float64)))
	attachment := uploadAttachment(t, server, bugPath+"/attachments", "evidence.txt", "text/plain", "proof", aliceToken)["attachment"].(map[string]any)
	attachmentID := int(attachment["id"].(float64))
	attachmentPath := filepath.Join(uploadDir, attachment["storage_key"].(string))

	deleted := request(t, server, http.MethodDelete, "/api/v1/attachments/"+itoa(attachmentID), nil, aliceToken)
	if deleted.Code != http.StatusNoContent || deleted.Body.Len() != 0 {
		t.Fatalf("bug attachment delete status/body = %d/%q, want 204/empty", deleted.Code, deleted.Body.String())
	}
	if _, err := os.Stat(attachmentPath); !os.IsNotExist(err) {
		t.Fatalf("deleted bug attachment remains on disk: %v", err)
	}
	detail := getJSON(t, server, bugPath, aliceToken)
	if attachments := detail["attachments"].([]any); len(attachments) != 0 {
		t.Fatalf("bug detail attachments after delete = %v, want empty", attachments)
	}
}

type attachmentDeleteFailureStore struct {
	storepkg.Store
	err error
}

func (store attachmentDeleteFailureStore) DeleteAttachment(int64, domain.User) (domain.Attachment, error) {
	return domain.Attachment{}, store.err
}

type attachmentDeleteResultStore struct {
	storepkg.Store
	result domain.Attachment
}

func (store attachmentDeleteResultStore) DeleteAttachment(int64, domain.User) (domain.Attachment, error) {
	return store.result, nil
}

func TestTaskAttachmentDeleteStoreFailureDoesNotLeakAndSkipsCleanup(t *testing.T) {
	uploadDir := t.TempDir()
	t.Setenv("UPLOAD_DIR", uploadDir)
	deleteObjectCalls := 0
	minioServer := newInProcessHTTPServer(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodDelete {
			deleteObjectCalls++
		}
		w.WriteHeader(http.StatusInternalServerError)
	}))
	minioClient := storage.NewMinIOClient(storage.MinIOConfig{
		HTTPClient: minioServer.Client(),
		Endpoint:   strings.TrimPrefix(minioServer.URL, "http://"), AccessKey: "test-access-key", SecretKey: "test-secret-key", Bucket: "attachments",
	})
	secret := "DELETE FROM attachments WHERE password='secret-sql'"
	data := storepkg.NewMemoryStore()
	server := app.New(attachmentDeleteFailureStore{Store: data, err: errors.New(secret)}, auth.NewTokenService("local-test-secret"), "", nil, minioClient).Routes()
	aliceToken := login(t, server, "alice", "alice123")
	task := postJSON(t, server, "/api/v1/projects/1/tasks", map[string]any{
		"title": "Store failure attachment", "type": "development", "priority": "P1",
	}, aliceToken)
	taskPath := "/api/v1/tasks/" + itoa(int(task["task"].(map[string]any)["id"].(float64)))
	attachment := uploadAttachment(t, server, taskPath+"/attachments", "failure.txt", "text/plain", "keep me", aliceToken)["attachment"].(map[string]any)
	attachmentID := int(attachment["id"].(float64))
	attachmentPath := filepath.Join(uploadDir, attachment["storage_key"].(string))
	if _, err := os.Stat(attachmentPath); err != nil {
		t.Fatalf("uploaded local attachment missing: %v", err)
	}
	deleteCallsBefore := deleteObjectCalls

	var logs bytes.Buffer
	previousLogWriter := log.Writer()
	log.SetOutput(&logs)
	t.Cleanup(func() { log.SetOutput(previousLogWriter) })
	response := request(t, server, http.MethodDelete, "/api/v1/attachments/"+itoa(attachmentID), nil, aliceToken)
	if response.Code != http.StatusInternalServerError {
		t.Fatalf("store failure delete status = %d, want 500; body = %s", response.Code, response.Body.String())
	}
	if strings.Contains(response.Body.String(), secret) || response.Body.String() != `{"error":"could not delete attachment"}`+"\n" {
		t.Fatalf("store failure response leaked or changed details: %q", response.Body.String())
	}
	if !strings.Contains(logs.String(), secret) {
		t.Fatalf("store failure was not logged: %q", logs.String())
	}
	if deleteObjectCalls != deleteCallsBefore {
		t.Fatalf("store failure triggered MinIO cleanup: calls=%d want %d", deleteObjectCalls, deleteCallsBefore)
	}
	if _, err := os.Stat(attachmentPath); err != nil {
		t.Fatalf("store failure removed local attachment: %v", err)
	}
}

func TestTaskAttachmentDeleteRejectsUnsafeStorageKeys(t *testing.T) {
	uploadDir := t.TempDir()
	t.Setenv("UPLOAD_DIR", uploadDir)
	if err := os.WriteFile(filepath.Join(uploadDir, "root-sentinel"), []byte("do not remove"), 0600); err != nil {
		t.Fatal(err)
	}
	outsideDir := filepath.Join(filepath.Dir(uploadDir), "outside")
	if err := os.Mkdir(outsideDir, 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(outsideDir, "sentinel"), []byte("do not remove"), 0600); err != nil {
		t.Fatal(err)
	}
	deleteObjectCalls := 0
	minioServer := newInProcessHTTPServer(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodDelete {
			deleteObjectCalls++
		}
		w.WriteHeader(http.StatusNoContent)
	}))
	minioClient := storage.NewMinIOClient(storage.MinIOConfig{
		HTTPClient: minioServer.Client(),
		Endpoint:   strings.TrimPrefix(minioServer.URL, "http://"), AccessKey: "test-access-key", SecretKey: "test-secret-key", Bucket: "attachments",
	})
	unsafeKeys := []string{filepath.Join(outsideDir), `..\outside`, "../outside", ".", ""}
	for _, storageKey := range unsafeKeys {
		t.Run(storageKey, func(t *testing.T) {
			data := storepkg.NewMemoryStore()
			server := app.New(attachmentDeleteResultStore{
				Store:  data,
				result: domain.Attachment{ID: 9, ProjectID: 1, TargetType: "task", TargetID: 1, StorageKey: storageKey},
			}, auth.NewTokenService("local-test-secret"), "", nil, minioClient).Routes()
			aliceToken := login(t, server, "alice", "alice123")
			var logs bytes.Buffer
			previousLogWriter := log.Writer()
			log.SetOutput(&logs)
			t.Cleanup(func() { log.SetOutput(previousLogWriter) })
			deleteCallsBefore := deleteObjectCalls
			response := request(t, server, http.MethodDelete, "/api/v1/attachments/9", nil, aliceToken)
			if response.Code != http.StatusNoContent {
				t.Fatalf("unsafe key delete status = %d, want 204; body = %s", response.Code, response.Body.String())
			}
			if _, err := os.Stat(filepath.Join(outsideDir, "sentinel")); err != nil {
				t.Fatalf("unsafe key removed outside sentinel: %v", err)
			}
			if _, err := os.Stat(filepath.Join(uploadDir, "root-sentinel")); err != nil {
				t.Fatalf("unsafe key removed upload root sentinel: %v", err)
			}
			if deleteObjectCalls != deleteCallsBefore {
				t.Fatalf("unsafe key triggered MinIO cleanup: calls=%d want %d", deleteObjectCalls, deleteCallsBefore)
			}
			if !strings.Contains(logs.String(), "unsafe attachment storage key") {
				t.Fatalf("unsafe key was not rejected: logs=%q", logs.String())
			}
			if strings.Contains(logs.String(), "local attachment delete failed") {
				t.Fatalf("unsafe key attempted local cleanup: logs=%q", logs.String())
			}
		})
	}

	data := storepkg.NewMemoryStore()
	if err := os.MkdirAll(uploadDir, 0700); err != nil {
		t.Fatal(err)
	}
	safePath := filepath.Join(uploadDir, "safe.txt")
	if err := os.WriteFile(safePath, []byte("safe"), 0600); err != nil {
		t.Fatal(err)
	}
	server := app.New(attachmentDeleteResultStore{
		Store:  data,
		result: domain.Attachment{ID: 10, ProjectID: 1, TargetType: "task", TargetID: 1, StorageKey: "safe.txt"},
	}, auth.NewTokenService("local-test-secret"), "", nil, nil).Routes()
	aliceToken := login(t, server, "alice", "alice123")
	if response := request(t, server, http.MethodDelete, "/api/v1/attachments/10", nil, aliceToken); response.Code != http.StatusNoContent {
		t.Fatalf("safe key delete status = %d, want 204; body = %s", response.Code, response.Body.String())
	}
	if _, err := os.Stat(safePath); !os.IsNotExist(err) {
		t.Fatalf("safe key was not resolved under upload root: %v", err)
	}
}

func TestWorkItemAttachmentsUploadDownloadAndPermissions(t *testing.T) {
	t.Setenv("UPLOAD_DIR", t.TempDir())
	server := app.NewTestServer()
	aliceToken := login(t, server, "alice", "alice123")
	bobToken := login(t, server, "bob", "bob123")

	postJSON(t, server, "/api/v1/projects/1/members", map[string]any{
		"user_id": 3,
		"role":    "tester",
	}, aliceToken)

	task := postJSON(t, server, "/api/v1/projects/1/tasks", map[string]any{
		"title":    "Attachment task",
		"type":     "development",
		"priority": "P1",
	}, aliceToken)
	taskID := int(task["task"].(map[string]any)["id"].(float64))
	bug := postJSON(t, server, "/api/v1/projects/1/bugs", map[string]any{
		"title":    "Attachment bug",
		"severity": "major",
		"priority": "P1",
	}, aliceToken)
	bugID := int(bug["bug"].(map[string]any)["id"].(float64))
	testCase := postJSON(t, server, "/api/v1/projects/1/test-cases", map[string]any{
		"title":     "Attachment case",
		"priority":  "P1",
		"case_type": "functional",
		"steps": []map[string]any{
			{"action": "Upload evidence", "expected_result": "Attachment is listed"},
		},
	}, aliceToken)
	caseID := int(testCase["test_case"].(map[string]any)["id"].(float64))

	taskAttachment := uploadAttachment(t, server, "/api/v1/tasks/"+itoa(taskID)+"/attachments", "task-note.txt", "text/plain", "task attachment body", bobToken)
	taskAttachmentID := int(taskAttachment["attachment"].(map[string]any)["id"].(float64))
	assertAttachment(t, taskAttachment["attachment"].(map[string]any), "task", taskID, 3, "task-note.txt")

	bugAttachment := uploadAttachment(t, server, "/api/v1/bugs/"+itoa(bugID)+"/attachments", "bug-log.txt", "text/plain", "bug attachment body", bobToken)
	assertAttachment(t, bugAttachment["attachment"].(map[string]any), "bug", bugID, 3, "bug-log.txt")

	caseAttachment := uploadAttachment(t, server, "/api/v1/test-cases/"+itoa(caseID)+"/attachments", "case-proof.txt", "text/plain", "case attachment body", bobToken)
	assertAttachment(t, caseAttachment["attachment"].(map[string]any), "test_case", caseID, 3, "case-proof.txt")

	taskDetail := getJSON(t, server, "/api/v1/tasks/"+itoa(taskID), aliceToken)
	assertDetailHasAttachment(t, taskDetail["attachments"].([]any), "task-note.txt")
	bugDetail := getJSON(t, server, "/api/v1/bugs/"+itoa(bugID), aliceToken)
	assertDetailHasAttachment(t, bugDetail["attachments"].([]any), "bug-log.txt")
	caseDetail := getJSON(t, server, "/api/v1/test-cases/"+itoa(caseID), aliceToken)
	assertDetailHasAttachment(t, caseDetail["attachments"].([]any), "case-proof.txt")

	download := request(t, server, http.MethodGet, "/api/v1/attachments/"+itoa(taskAttachmentID)+"/download", nil, aliceToken)
	if download.Code != http.StatusOK {
		t.Fatalf("download status = %d, body = %s", download.Code, download.Body.String())
	}
	if download.Body.String() != "task attachment body" {
		t.Fatalf("download body = %q, want task attachment body", download.Body.String())
	}
	if disposition := download.Header().Get("Content-Disposition"); !strings.Contains(disposition, "task-note.txt") {
		t.Fatalf("download disposition = %q, want filename", disposition)
	}

	adminToken := login(t, server, "admin", "admin123")
	project := postJSON(t, server, "/api/v1/projects", map[string]string{
		"name": "Attachment isolation",
		"code": "AISO",
	}, adminToken)
	projectID := int(project["project"].(map[string]any)["id"].(float64))
	isolatedTask := postJSON(t, server, "/api/v1/projects/"+itoa(projectID)+"/tasks", map[string]any{
		"title":    "Private attachment task",
		"type":     "development",
		"priority": "P2",
	}, adminToken)
	isolatedTaskID := int(isolatedTask["task"].(map[string]any)["id"].(float64))
	isolatedAttachment := uploadAttachment(t, server, "/api/v1/tasks/"+itoa(isolatedTaskID)+"/attachments", "private.txt", "text/plain", "private", adminToken)
	isolatedAttachmentID := int(isolatedAttachment["attachment"].(map[string]any)["id"].(float64))

	forbiddenUpload := multipartRequest(t, server, "/api/v1/tasks/"+itoa(isolatedTaskID)+"/attachments", "blocked.txt", "text/plain", "blocked", bobToken)
	if forbiddenUpload.Code != http.StatusForbidden {
		t.Fatalf("outsider attachment upload status = %d, want 403; body = %s", forbiddenUpload.Code, forbiddenUpload.Body.String())
	}
	forbiddenDownload := request(t, server, http.MethodGet, "/api/v1/attachments/"+itoa(isolatedAttachmentID)+"/download", nil, bobToken)
	if forbiddenDownload.Code != http.StatusForbidden {
		t.Fatalf("outsider attachment download status = %d, want 403; body = %s", forbiddenDownload.Code, forbiddenDownload.Body.String())
	}
}

func TestTestRunRecordsResultsAndLinksBugs(t *testing.T) {
	server := app.NewTestServer()
	aliceToken := login(t, server, "alice", "alice123")
	bobToken := login(t, server, "bob", "bob123")

	postJSON(t, server, "/api/v1/projects/1/members", map[string]any{
		"user_id": 3,
		"role":    "tester",
	}, aliceToken)

	createdCase := postJSON(t, server, "/api/v1/projects/1/test-cases", map[string]any{
		"title":     "登录后展示项目列表",
		"priority":  "P1",
		"case_type": "functional",
		"steps": []map[string]any{
			{"action": "登录系统", "expected_result": "进入全部项目页"},
		},
	}, bobToken)
	caseID := int(createdCase["test_case"].(map[string]any)["id"].(float64))
	postJSON(t, server, "/api/v1/test-cases/"+itoa(caseID)+"/submit-review", nil, bobToken)
	postJSON(t, server, "/api/v1/test-cases/"+itoa(caseID)+"/review", map[string]any{
		"status": "approved",
	}, aliceToken)

	run := postJSON(t, server, "/api/v1/projects/1/test-runs", map[string]any{
		"version_id": 1,
		"name":       "v0.1 冒烟测试",
	}, aliceToken)
	runID := int(run["test_run"].(map[string]any)["id"].(float64))
	if run["test_run"].(map[string]any)["status"] != "running" {
		t.Fatalf("test run status = %v, want running", run["test_run"])
	}

	bug := postJSON(t, server, "/api/v1/projects/1/bugs", map[string]any{
		"title":            "登录后项目列表为空",
		"severity":         "major",
		"priority":         "P1",
		"found_version_id": 1,
		"assignee_id":      3,
	}, bobToken)
	bugID := int(bug["bug"].(map[string]any)["id"].(float64))

	result := postJSON(t, server, "/api/v1/test-runs/"+itoa(runID)+"/results", map[string]any{
		"test_case_id":  caseID,
		"executor_id":   3,
		"result":        "failed",
		"actual_result": "项目列表没有数据",
		"bug_id":        bugID,
	}, bobToken)
	if result["result"].(map[string]any)["result"] != "failed" {
		t.Fatalf("run result = %v, want failed", result["result"])
	}
	if int(result["result"].(map[string]any)["bug_id"].(float64)) != bugID {
		t.Fatalf("run result bug = %v, want %d", result["result"], bugID)
	}

	detail := getJSON(t, server, "/api/v1/test-runs/"+itoa(runID), aliceToken)
	if len(detail["results"].([]any)) != 1 {
		t.Fatalf("test run results = %v, want one result", detail["results"])
	}

	updated := patchJSON(t, server, "/api/v1/test-run-results/"+itoa(int(result["result"].(map[string]any)["id"].(float64))), map[string]any{
		"result":        "passed",
		"actual_result": "回归通过",
	}, aliceToken)
	if updated["result"].(map[string]any)["result"] != "passed" {
		t.Fatalf("updated result = %v, want passed", updated["result"])
	}

	adminToken := login(t, server, "admin", "admin123")
	project := postJSON(t, server, "/api/v1/projects", map[string]string{
		"name": "执行隔离项目",
		"code": "RUNISO",
	}, adminToken)
	projectID := int(project["project"].(map[string]any)["id"].(float64))
	isolatedRun := postJSON(t, server, "/api/v1/projects/"+itoa(projectID)+"/test-runs", map[string]any{
		"name": "隔离执行",
	}, adminToken)
	isolatedRunID := int(isolatedRun["test_run"].(map[string]any)["id"].(float64))
	resp := request(t, server, http.MethodGet, "/api/v1/test-runs/"+itoa(isolatedRunID), nil, bobToken)
	if resp.Code != http.StatusForbidden {
		t.Fatalf("bob isolated test run status = %d, want %d", resp.Code, http.StatusForbidden)
	}
}

func TestTestRunResultAttachmentsUploadDownloadAndPermissions(t *testing.T) {
	t.Setenv("UPLOAD_DIR", t.TempDir())
	server := app.NewTestServer()
	aliceToken := login(t, server, "alice", "alice123")
	bobToken := login(t, server, "bob", "bob123")

	postJSON(t, server, "/api/v1/projects/1/members", map[string]any{
		"user_id": 3,
		"role":    "tester",
	}, aliceToken)

	createdCase := postJSON(t, server, "/api/v1/projects/1/test-cases", map[string]any{
		"title":     "上传失败截图",
		"priority":  "P1",
		"case_type": "functional",
		"steps": []map[string]any{
			{"action": "执行失败操作", "expected_result": "失败证据可以上传"},
		},
	}, bobToken)
	caseID := int(createdCase["test_case"].(map[string]any)["id"].(float64))

	run := postJSON(t, server, "/api/v1/projects/1/test-runs", map[string]any{
		"name": "附件执行批次",
	}, aliceToken)
	runID := int(run["test_run"].(map[string]any)["id"].(float64))

	result := postJSON(t, server, "/api/v1/test-runs/"+itoa(runID)+"/results", map[string]any{
		"test_case_id":  caseID,
		"executor_id":   3,
		"result":        "failed",
		"actual_result": "页面报错",
	}, bobToken)
	resultID := int(result["result"].(map[string]any)["id"].(float64))

	attachment := uploadAttachment(t, server, "/api/v1/test-run-results/"+itoa(resultID)+"/attachments", "failure-proof.txt", "text/plain", "test run result attachment body", bobToken)
	attachmentID := int(attachment["attachment"].(map[string]any)["id"].(float64))
	assertAttachment(t, attachment["attachment"].(map[string]any), "test_run_result", resultID, 3, "failure-proof.txt")

	detail := getJSON(t, server, "/api/v1/test-runs/"+itoa(runID), aliceToken)
	results := detail["results"].([]any)
	if len(results) != 1 {
		t.Fatalf("test run detail results = %v, want one result", results)
	}
	assertDetailHasAttachment(t, results[0].(map[string]any)["attachments"].([]any), "failure-proof.txt")

	download := request(t, server, http.MethodGet, "/api/v1/attachments/"+itoa(attachmentID)+"/download", nil, aliceToken)
	if download.Code != http.StatusOK {
		t.Fatalf("result attachment download status = %d, body = %s", download.Code, download.Body.String())
	}
	if download.Body.String() != "test run result attachment body" {
		t.Fatalf("result attachment body = %q", download.Body.String())
	}

	adminToken := login(t, server, "admin", "admin123")
	project := postJSON(t, server, "/api/v1/projects", map[string]string{
		"name": "执行附件隔离项目",
		"code": "RUNATTISO",
	}, adminToken)
	projectID := int(project["project"].(map[string]any)["id"].(float64))
	isolatedRun := postJSON(t, server, "/api/v1/projects/"+itoa(projectID)+"/test-runs", map[string]any{
		"name": "隔离附件执行",
	}, adminToken)
	isolatedRunID := int(isolatedRun["test_run"].(map[string]any)["id"].(float64))
	isolatedCase := postJSON(t, server, "/api/v1/projects/"+itoa(projectID)+"/test-cases", map[string]any{
		"title":     "隔离执行用例",
		"priority":  "P2",
		"case_type": "functional",
		"steps": []map[string]any{
			{"action": "执行隔离用例", "expected_result": "只有项目成员可上传附件"},
		},
	}, adminToken)
	isolatedCaseID := int(isolatedCase["test_case"].(map[string]any)["id"].(float64))
	isolatedResult := postJSON(t, server, "/api/v1/test-runs/"+itoa(isolatedRunID)+"/results", map[string]any{
		"test_case_id": isolatedCaseID,
		"executor_id":  1,
		"result":       "failed",
	}, adminToken)
	isolatedResultID := int(isolatedResult["result"].(map[string]any)["id"].(float64))
	forbiddenUpload := multipartRequest(t, server, "/api/v1/test-run-results/"+itoa(isolatedResultID)+"/attachments", "blocked.txt", "text/plain", "blocked", bobToken)
	if forbiddenUpload.Code != http.StatusForbidden {
		t.Fatalf("outsider result attachment upload status = %d, want 403; body = %s", forbiddenUpload.Code, forbiddenUpload.Body.String())
	}
}

func TestFailedTestRunResultCanCreateBug(t *testing.T) {
	t.Setenv("UPLOAD_DIR", t.TempDir())
	server := app.NewTestServer()
	aliceToken := login(t, server, "alice", "alice123")
	bobToken := login(t, server, "bob", "bob123")

	postJSON(t, server, "/api/v1/projects/1/members", map[string]any{
		"user_id": 3,
		"role":    "tester",
	}, aliceToken)

	createdCase := postJSON(t, server, "/api/v1/projects/1/test-cases", map[string]any{
		"title":     "支付失败时展示错误提示",
		"priority":  "P1",
		"case_type": "functional",
		"steps": []map[string]any{
			{"action": "提交失败支付", "expected_result": "展示明确错误提示"},
		},
	}, bobToken)
	caseID := int(createdCase["test_case"].(map[string]any)["id"].(float64))

	run := postJSON(t, server, "/api/v1/projects/1/test-runs", map[string]any{
		"version_id": 1,
		"name":       "失败转 BUG 执行",
	}, aliceToken)
	runID := int(run["test_run"].(map[string]any)["id"].(float64))

	result := postJSON(t, server, "/api/v1/test-runs/"+itoa(runID)+"/results", map[string]any{
		"test_case_id":  caseID,
		"executor_id":   3,
		"result":        "failed",
		"actual_result": "页面没有任何错误提示",
	}, bobToken)
	resultID := int(result["result"].(map[string]any)["id"].(float64))
	uploadAttachment(t, server, "/api/v1/test-run-results/"+itoa(resultID)+"/attachments", "payment-error.log", "text/plain", "payment evidence body", bobToken)

	body := postJSON(t, server, "/api/v1/test-run-results/"+itoa(resultID)+"/bug", map[string]any{
		"title":       "支付失败未展示错误提示",
		"severity":    "critical",
		"priority":    "P0",
		"assignee_id": 3,
	}, bobToken)
	bug := body["bug"].(map[string]any)
	if bug["title"] != "支付失败未展示错误提示" {
		t.Fatalf("created bug = %v, want custom title", bug)
	}
	if int(bug["related_test_case_id"].(float64)) != caseID {
		t.Fatalf("related test case = %v, want %d", bug["related_test_case_id"], caseID)
	}
	if int(bug["found_version_id"].(float64)) != 1 {
		t.Fatalf("found version = %v, want 1", bug["found_version_id"])
	}
	if bug["actual_result"] != "页面没有任何错误提示" {
		t.Fatalf("actual result = %v, want copied result", bug["actual_result"])
	}
	updatedResult := body["result"].(map[string]any)
	bugID := int(bug["id"].(float64))
	if int(updatedResult["bug_id"].(float64)) != bugID {
		t.Fatalf("result bug id = %v, want %d", updatedResult["bug_id"], bugID)
	}

	bugDetail := getJSON(t, server, "/api/v1/bugs/"+itoa(bugID), aliceToken)
	bugAttachments := bugDetail["attachments"].([]any)
	assertDetailHasAttachment(t, bugAttachments, "payment-error.log")
	bugAttachmentID := int(bugAttachments[0].(map[string]any)["id"].(float64))
	download := request(t, server, http.MethodGet, "/api/v1/attachments/"+itoa(bugAttachmentID)+"/download", nil, aliceToken)
	if download.Code != http.StatusOK {
		t.Fatalf("copied bug attachment download status = %d, body = %s", download.Code, download.Body.String())
	}
	if download.Body.String() != "payment evidence body" {
		t.Fatalf("copied bug attachment body = %q", download.Body.String())
	}

	detail := getJSON(t, server, "/api/v1/test-runs/"+itoa(runID), aliceToken)
	results := detail["results"].([]any)
	if int(results[0].(map[string]any)["bug_id"].(float64)) != bugID {
		t.Fatalf("detail result bug id = %v, want %d", results[0], bugID)
	}

	duplicate := request(t, server, http.MethodPost, "/api/v1/test-run-results/"+itoa(resultID)+"/bug", map[string]any{
		"title": "重复创建 BUG",
	}, bobToken)
	if duplicate.Code != http.StatusConflict {
		t.Fatalf("duplicate bug status = %d, want 409; body = %s", duplicate.Code, duplicate.Body.String())
	}

	passedResult := postJSON(t, server, "/api/v1/test-runs/"+itoa(runID)+"/results", map[string]any{
		"test_case_id":  caseID,
		"executor_id":   3,
		"result":        "passed",
		"actual_result": "通过",
	}, bobToken)
	passedResultID := int(passedResult["result"].(map[string]any)["id"].(float64))
	notFailed := request(t, server, http.MethodPost, "/api/v1/test-run-results/"+itoa(passedResultID)+"/bug", map[string]any{
		"title": "通过结果不能提 BUG",
	}, bobToken)
	if notFailed.Code != http.StatusBadRequest {
		t.Fatalf("passed result bug status = %d, want 400; body = %s", notFailed.Code, notFailed.Body.String())
	}
}

func TestTestRunStatusCanBeFinished(t *testing.T) {
	server := app.NewTestServer()
	aliceToken := login(t, server, "alice", "alice123")
	bobToken := login(t, server, "bob", "bob123")

	postJSON(t, server, "/api/v1/projects/1/members", map[string]any{
		"user_id": 3,
		"role":    "developer",
	}, aliceToken)

	run := postJSON(t, server, "/api/v1/projects/1/test-runs", map[string]any{
		"version_id": 1,
		"name":       "v0.1 回归测试",
	}, aliceToken)
	runID := int(run["test_run"].(map[string]any)["id"].(float64))

	finished := patchJSON(t, server, "/api/v1/test-runs/"+itoa(runID)+"/status", map[string]any{
		"status": "finished",
	}, aliceToken)
	testRun := finished["test_run"].(map[string]any)
	if testRun["status"] != "finished" {
		t.Fatalf("test run status = %v, want finished", testRun)
	}
	if _, ok := testRun["finished_at"]; !ok {
		t.Fatalf("test run finished_at missing: %v", testRun)
	}

	detail := getJSON(t, server, "/api/v1/test-runs/"+itoa(runID), aliceToken)
	if detail["test_run"].(map[string]any)["status"] != "finished" {
		t.Fatalf("test run detail status = %v, want finished", detail["test_run"])
	}

	forbidden := request(t, server, http.MethodPatch, "/api/v1/test-runs/"+itoa(runID)+"/status", map[string]any{
		"status": "running",
	}, bobToken)
	if forbidden.Code != http.StatusForbidden {
		t.Fatalf("bob update test run status = %d, want 403; body = %s", forbidden.Code, forbidden.Body.String())
	}

	invalid := request(t, server, http.MethodPatch, "/api/v1/test-runs/"+itoa(runID)+"/status", map[string]any{
		"status": "closed",
	}, aliceToken)
	if invalid.Code != http.StatusBadRequest {
		t.Fatalf("invalid test run status = %d, want 400; body = %s", invalid.Code, invalid.Body.String())
	}
}

func TestTestRunReportSummarizesResults(t *testing.T) {
	server := app.NewTestServer()
	aliceToken := login(t, server, "alice", "alice123")
	bobToken := login(t, server, "bob", "bob123")

	postJSON(t, server, "/api/v1/projects/1/members", map[string]any{
		"user_id": 3,
		"role":    "tester",
	}, aliceToken)

	caseIDs := make([]int, 0, 4)
	for _, title := range []string{"登录成功", "登录失败", "支付阻塞", "导出跳过"} {
		createdCase := postJSON(t, server, "/api/v1/projects/1/test-cases", map[string]any{
			"title":     title,
			"priority":  "P1",
			"case_type": "functional",
			"steps": []map[string]any{
				{"action": "执行" + title, "expected_result": "结果符合预期"},
			},
		}, aliceToken)
		caseIDs = append(caseIDs, int(createdCase["test_case"].(map[string]any)["id"].(float64)))
	}

	run := postJSON(t, server, "/api/v1/projects/1/test-runs", map[string]any{
		"version_id": 1,
		"name":       "v0.2 回归报表",
	}, aliceToken)
	runID := int(run["test_run"].(map[string]any)["id"].(float64))

	bug := postJSON(t, server, "/api/v1/projects/1/bugs", map[string]any{
		"title":            "登录失败报错",
		"severity":         "major",
		"priority":         "P1",
		"found_version_id": 1,
		"assignee_id":      3,
	}, bobToken)
	bugID := int(bug["bug"].(map[string]any)["id"].(float64))

	for index, result := range []string{"passed", "failed", "blocked", "skipped"} {
		payload := map[string]any{
			"test_case_id":  caseIDs[index],
			"executor_id":   3,
			"result":        result,
			"actual_result": "执行结果：" + result,
		}
		if result == "failed" {
			payload["bug_id"] = bugID
		}
		postJSON(t, server, "/api/v1/test-runs/"+itoa(runID)+"/results", payload, bobToken)
	}

	report := getJSON(t, server, "/api/v1/test-runs/"+itoa(runID)+"/report", aliceToken)
	summary := report["summary"].(map[string]any)
	if int(summary["total"].(float64)) != 4 {
		t.Fatalf("summary total = %v, want 4", summary)
	}
	if int(summary["passed"].(float64)) != 1 || int(summary["failed"].(float64)) != 1 || int(summary["blocked"].(float64)) != 1 || int(summary["skipped"].(float64)) != 1 {
		t.Fatalf("summary distribution = %v, want one per status", summary)
	}
	if summary["pass_rate"].(float64) != 25 {
		t.Fatalf("pass rate = %v, want 25", summary["pass_rate"])
	}
	if int(report["bug_count"].(float64)) != 1 {
		t.Fatalf("bug count = %v, want 1", report["bug_count"])
	}
	if len(report["results"].([]any)) != 4 {
		t.Fatalf("report results = %v, want four rows", report["results"])
	}

	adminToken := login(t, server, "admin", "admin123")
	project := postJSON(t, server, "/api/v1/projects", map[string]string{
		"name": "报表隔离项目",
		"code": "REPISO",
	}, adminToken)
	projectID := int(project["project"].(map[string]any)["id"].(float64))
	isolatedRun := postJSON(t, server, "/api/v1/projects/"+itoa(projectID)+"/test-runs", map[string]any{
		"name": "隔离报表",
	}, adminToken)
	isolatedRunID := int(isolatedRun["test_run"].(map[string]any)["id"].(float64))
	forbidden := request(t, server, http.MethodGet, "/api/v1/test-runs/"+itoa(isolatedRunID)+"/report", nil, bobToken)
	if forbidden.Code != http.StatusForbidden {
		t.Fatalf("bob isolated report status = %d, want 403; body = %s", forbidden.Code, forbidden.Body.String())
	}
}

func TestTestRunReportCSVExportsSummaryAndResults(t *testing.T) {
	server := app.NewTestServer()
	aliceToken := login(t, server, "alice", "alice123")

	firstCase := postJSON(t, server, "/api/v1/projects/1/test-cases", map[string]any{
		"title":     "CSV 报表通过用例",
		"priority":  "P1",
		"case_type": "functional",
		"steps": []map[string]any{
			{"action": "执行通过路径", "expected_result": "通过"},
		},
	}, aliceToken)
	secondCase := postJSON(t, server, "/api/v1/projects/1/test-cases", map[string]any{
		"title":     "CSV 报表失败用例",
		"priority":  "P1",
		"case_type": "functional",
		"steps": []map[string]any{
			{"action": "执行失败路径", "expected_result": "失败"},
		},
	}, aliceToken)
	firstCaseID := int(firstCase["test_case"].(map[string]any)["id"].(float64))
	secondCaseID := int(secondCase["test_case"].(map[string]any)["id"].(float64))

	run := postJSON(t, server, "/api/v1/projects/1/test-runs", map[string]any{
		"name":       "CSV 执行报表",
		"version_id": 1,
	}, aliceToken)
	runID := int(run["test_run"].(map[string]any)["id"].(float64))

	bug := postJSON(t, server, "/api/v1/projects/1/bugs", map[string]any{
		"title":            "CSV 报表关联 BUG",
		"severity":         "major",
		"priority":         "P1",
		"found_version_id": 1,
		"assignee_id":      2,
	}, aliceToken)
	bugID := int(bug["bug"].(map[string]any)["id"].(float64))

	postJSON(t, server, "/api/v1/test-runs/"+itoa(runID)+"/results", map[string]any{
		"test_case_id":  firstCaseID,
		"executor_id":   2,
		"result":        "passed",
		"actual_result": "通过",
	}, aliceToken)
	postJSON(t, server, "/api/v1/test-runs/"+itoa(runID)+"/results", map[string]any{
		"test_case_id":  secondCaseID,
		"executor_id":   2,
		"result":        "failed",
		"actual_result": "失败并记录缺陷",
		"bug_id":        bugID,
	}, aliceToken)

	resp := request(t, server, http.MethodGet, "/api/v1/test-runs/"+itoa(runID)+"/report.csv", nil, aliceToken)
	assertCSVResponse(t, resp, "test-run-report-"+itoa(runID)+".csv")
	records := readCSVRecords(t, resp)
	if len(records) != 6 {
		t.Fatalf("csv records = %v, want 6 rows", records)
	}
	if strings.Join(records[0], "|") != "Report|Test Run ID|Name|Status|Total|Passed|Failed|Blocked|Skipped|Pass Rate|Bug Count" {
		t.Fatalf("summary header = %v", records[0])
	}
	if strings.Join(records[1], "|") != "Summary|"+itoa(runID)+"|CSV 执行报表|running|2|1|1|0|0|50.00%|1" {
		t.Fatalf("summary row = %v", records[1])
	}
	if strings.Join(records[2], "|") != "Results" {
		t.Fatalf("section row = %v, want Results", records[2])
	}
	if strings.Join(records[3], "|") != "Result ID|Test Case ID|Executor ID|Result|Bug ID|Actual Result|Executed At" {
		t.Fatalf("result header = %v", records[3])
	}
	csvText := strings.Join(flattenCSV(records), "|")
	if !strings.Contains(csvText, "passed") || !strings.Contains(csvText, "failed") || !strings.Contains(csvText, "失败并记录缺陷") {
		t.Fatalf("csv text = %v, want result details", records)
	}
}

func TestAIGenerationCreatesJobAndDraftTestCases(t *testing.T) {
	aiServer := newInProcessHTTPServer(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/internal/v1/test-cases/generate" {
			http.NotFound(w, r)
			return
		}
		writeTestJSON(t, w, http.StatusOK, map[string]any{
			"source": "local-mock",
			"test_points": []string{
				"任务分配主流程",
				"任务分配权限边界",
			},
			"test_cases": []map[string]any{
				{
					"title":        "任务分配主流程成功",
					"priority":     "P0",
					"case_type":    "functional",
					"precondition": "用户已登录",
					"steps": []map[string]any{
						{"action": "打开任务详情", "expected_result": "展示负责人"},
						{"action": "提交分配", "expected_result": "负责人更新"},
					},
				},
				{
					"title":        "任务分配拒绝无权限用户",
					"priority":     "P1",
					"case_type":    "negative",
					"precondition": "用户已登录",
					"steps": []map[string]any{
						{"action": "使用非项目成员提交分配", "expected_result": "返回权限错误"},
					},
				},
			},
		})
	}))
	t.Setenv("AI_SERVICE_URL", aiServer.URL)

	server := app.NewTestServer(app.WithAIHTTPClient(aiServer.Client()))
	aliceToken := login(t, server, "alice", "alice123")

	body := postJSON(t, server, "/api/v1/projects/1/ai/test-cases/generate", map[string]any{
		"module_id":               1,
		"version_id":              1,
		"requirement_title":       "任务分配",
		"requirement_description": "项目负责人可以将任务分配给项目成员",
		"acceptance_criteria": []string{
			"只能分配给项目成员",
			"被分配人收到通知",
		},
		"max_cases": 2,
	}, aliceToken)

	job := body["job"].(map[string]any)
	if job["status"] != "completed" {
		t.Fatalf("job status = %v, want completed", job["status"])
	}
	if int(job["id"].(float64)) == 0 {
		t.Fatalf("job id = %v, want non-zero", job["id"])
	}
	testCases := body["test_cases"].([]any)
	if len(testCases) != 2 {
		t.Fatalf("test_cases = %v, want two generated cases", testCases)
	}
	first := testCases[0].(map[string]any)
	if first["source"] != "ai" || first["status"] != "draft" {
		t.Fatalf("generated case = %v, want ai draft", first)
	}

	listed := getJSON(t, server, "/api/v1/projects/1/test-cases", aliceToken)
	if len(listed["test_cases"].([]any)) != 2 {
		t.Fatalf("stored test cases = %v, want generated drafts", listed["test_cases"])
	}

	detail := getJSON(t, server, "/api/v1/ai/jobs/"+itoa(int(job["id"].(float64))), aliceToken)
	if detail["job"].(map[string]any)["status"] != "completed" {
		t.Fatalf("job detail = %v, want completed", detail["job"])
	}
}

func TestProjectTestCasesIncludesSteps(t *testing.T) {
	server := app.NewTestServer()
	aliceToken := login(t, server, "alice", "alice123")

	created := postJSON(t, server, "/api/v1/projects/1/test-cases", map[string]any{
		"module_id":    1,
		"version_id":   1,
		"title":        "生成用例步骤展示",
		"precondition": "用户已登录",
		"priority":     "P1",
		"case_type":    "functional",
		"steps": []map[string]any{
			{"action": "打开页面", "expected_result": "页面可访问"},
			{"action": "提交表单", "expected_result": "保存成功"},
		},
	}, aliceToken)
	testCaseID := int(created["test_case"].(map[string]any)["id"].(float64))

	listed := getJSON(t, server, "/api/v1/projects/1/test-cases", aliceToken)
	stepsByTestCase, ok := listed["steps_by_test_case"].(map[string]any)
	if !ok {
		t.Fatalf("steps_by_test_case = %v, want object", listed["steps_by_test_case"])
	}
	steps, ok := stepsByTestCase[itoa(testCaseID)].([]any)
	if !ok || len(steps) != 2 {
		t.Fatalf("steps for test case %d = %v, want two ordered steps", testCaseID, stepsByTestCase[itoa(testCaseID)])
	}
	if steps[0].(map[string]any)["action"] != "打开页面" || steps[1].(map[string]any)["expected_result"] != "保存成功" {
		t.Fatalf("returned steps = %v, want stored action and expected result", steps)
	}
}

func TestAIGenerationManualContextDoesNotCreateModuleOrVersion(t *testing.T) {
	var capturedPayload map[string]any
	aiServer := newInProcessHTTPServer(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if err := json.NewDecoder(r.Body).Decode(&capturedPayload); err != nil {
			t.Fatalf("decode AI payload: %v", err)
		}
		writeTestJSON(t, w, http.StatusOK, map[string]any{
			"source":      "local-mock",
			"test_points": []string{"manual context"},
			"test_cases": []map[string]any{
				{
					"title":        "手填上下文生成用例",
					"module_name":  "Android画质",
					"priority":     "P1",
					"case_type":    "functional",
					"precondition": "使用手填模块与版本",
					"steps": []map[string]any{
						{"action": "执行操作", "expected_result": "操作成功"},
					},
				},
			},
		})
	}))
	t.Setenv("AI_SERVICE_URL", aiServer.URL)

	server := app.NewTestServer(app.WithAIHTTPClient(aiServer.Client()))
	aliceToken := login(t, server, "alice", "alice123")
	modulesBefore := getJSON(t, server, "/api/v1/projects/1/modules", aliceToken)["modules"].([]any)
	versionsBefore := getJSON(t, server, "/api/v1/projects/1/versions", aliceToken)["versions"].([]any)

	body := postJSON(t, server, "/api/v1/projects/1/ai/test-cases/generate", map[string]any{
		"module_id":         0,
		"module_name":       "临时模块",
		"feature_name":      "画质",
		"source_modules":    []string{"Android画质", "IOS画质"},
		"version_id":        0,
		"version_name":      "临时版本",
		"requirement_title": "手填上下文需求",
		"max_cases":         1,
	}, aliceToken)

	if capturedPayload["module_name"] != "临时模块" {
		t.Fatalf("AI module_name = %v, want 临时模块", capturedPayload["module_name"])
	}
	if capturedPayload["feature_name"] != "画质" {
		t.Fatalf("AI feature_name = %v, want 画质", capturedPayload["feature_name"])
	}
	if names, ok := capturedPayload["source_modules"].([]any); !ok || len(names) != 2 || names[0] != "Android画质" || names[1] != "IOS画质" {
		t.Fatalf("AI source_modules = %v", capturedPayload["source_modules"])
	}
	if capturedPayload["version_name"] != "临时版本" {
		t.Fatalf("AI version_name = %v, want 临时版本", capturedPayload["version_name"])
	}
	job := body["job"].(map[string]any)
	if job["module_id"] != float64(0) || job["version_id"] != float64(0) {
		t.Fatalf("job context IDs = (%v, %v), want (0, 0)", job["module_id"], job["version_id"])
	}
	generated := body["test_cases"].([]any)[0].(map[string]any)
	if generated["import_feature"] != "画质" || generated["import_module"] != "Android画质" {
		t.Fatalf("generated case feature/module = %v/%v", generated["import_feature"], generated["import_module"])
	}
	if generated["module_id"] != float64(0) || generated["version_id"] != float64(0) {
		t.Fatalf("test case context IDs = (%v, %v), want (0, 0)", generated["module_id"], generated["version_id"])
	}
	modulesAfter := getJSON(t, server, "/api/v1/projects/1/modules", aliceToken)["modules"].([]any)
	versionsAfter := getJSON(t, server, "/api/v1/projects/1/versions", aliceToken)["versions"].([]any)
	if len(modulesAfter) != len(modulesBefore) || len(versionsAfter) != len(versionsBefore) {
		t.Fatalf("manual context created metadata: modules %d -> %d, versions %d -> %d", len(modulesBefore), len(modulesAfter), len(versionsBefore), len(versionsAfter))
	}
}

func TestAIGenerationRejectsModuleAndVersionFromAnotherProject(t *testing.T) {
	server := app.NewTestServer()
	adminToken := login(t, server, "admin", "admin123")
	project := postJSON(t, server, "/api/v1/projects", map[string]any{
		"name": "AI 上下文隔离项目",
		"code": "AICTX",
	}, adminToken)["project"].(map[string]any)
	projectID := int(project["id"].(float64))
	module := postJSON(t, server, "/api/v1/projects/"+itoa(projectID)+"/modules", map[string]any{
		"name": "外部模块",
	}, adminToken)["module"].(map[string]any)
	version := postJSON(t, server, "/api/v1/projects/"+itoa(projectID)+"/versions", map[string]any{
		"name": "外部版本",
	}, adminToken)["version"].(map[string]any)

	for _, testCase := range []struct {
		name string
		body map[string]any
	}{
		{
			name: "module",
			body: map[string]any{
				"module_id":         int(module["id"].(float64)),
				"requirement_title": "跨项目模块",
			},
		},
		{
			name: "version",
			body: map[string]any{
				"version_id":        int(version["id"].(float64)),
				"requirement_title": "跨项目版本",
			},
		},
	} {
		t.Run(testCase.name, func(t *testing.T) {
			resp := request(t, server, http.MethodPost, "/api/v1/projects/1/ai/test-cases/generate", testCase.body, adminToken)
			if resp.Code != http.StatusBadRequest {
				t.Fatalf("cross-project %s status = %d, want 400; body = %s", testCase.name, resp.Code, resp.Body.String())
			}
		})
	}
}

func TestAIGenerationCompletionCreatesNotification(t *testing.T) {
	aiServer := newInProcessHTTPServer(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		writeTestJSON(t, w, http.StatusOK, map[string]any{
			"source":      "local-mock",
			"test_points": []string{"happy path"},
			"test_cases": []map[string]any{
				{
					"title":        "Generated notification case",
					"priority":     "P1",
					"case_type":    "functional",
					"precondition": "User is signed in",
					"steps": []map[string]any{
						{"action": "Open page", "expected_result": "Page opens"},
					},
				},
			},
		})
	}))
	t.Setenv("AI_SERVICE_URL", aiServer.URL)

	server := app.NewTestServer(app.WithAIHTTPClient(aiServer.Client()))
	aliceToken := login(t, server, "alice", "alice123")

	body := postJSON(t, server, "/api/v1/projects/1/ai/test-cases/generate", map[string]any{
		"requirement_title": "Notification requirement",
		"max_cases":         1,
	}, aliceToken)
	jobID := int(body["job"].(map[string]any)["id"].(float64))

	notifications := getJSON(t, server, "/api/v1/notifications", aliceToken)["notifications"].([]any)
	assertNotification(t, notifications, "ai_generation_job", "AI generation completed", 2)
	for _, item := range notifications {
		notification := item.(map[string]any)
		if notification["target_type"] == "ai_generation_job" {
			assertNumber(t, notification["target_id"], jobID)
			return
		}
	}
	t.Fatalf("ai_generation_job notification not found in %v", notifications)
}

func TestAIGenerationFailureMarksJobFailed(t *testing.T) {
	aiServer := newInProcessHTTPServer(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		writeTestJSON(t, w, http.StatusInternalServerError, map[string]any{"error": "model unavailable"})
	}))
	t.Setenv("AI_SERVICE_URL", aiServer.URL)

	server := app.NewTestServer(app.WithAIHTTPClient(aiServer.Client()))
	aliceToken := login(t, server, "alice", "alice123")

	resp := request(t, server, http.MethodPost, "/api/v1/projects/1/ai/test-cases/generate", map[string]any{
		"requirement_title":       "任务分配",
		"requirement_description": "项目负责人可以将任务分配给项目成员",
		"max_cases":               1,
	}, aliceToken)
	if resp.Code != http.StatusBadGateway {
		t.Fatalf("AI failure status = %d, want %d; body = %s", resp.Code, http.StatusBadGateway, resp.Body.String())
	}
	body := decodeObject(t, resp.Body.Bytes())
	job := body["job"].(map[string]any)
	if job["status"] != "failed" {
		t.Fatalf("failed job = %v, want failed", job)
	}
	if !strings.Contains(body["error"].(string), "model unavailable") {
		t.Fatalf("error = %v, want model unavailable", body["error"])
	}
}

func TestAIJobDetailUsesProjectMembershipBoundary(t *testing.T) {
	aiServer := newInProcessHTTPServer(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		writeTestJSON(t, w, http.StatusInternalServerError, map[string]any{"error": "model unavailable"})
	}))
	t.Setenv("AI_SERVICE_URL", aiServer.URL)
	server := app.NewTestServer(app.WithAIHTTPClient(aiServer.Client()))
	adminToken := login(t, server, "admin", "admin123")
	bobToken := login(t, server, "bob", "bob123")

	project := postJSON(t, server, "/api/v1/projects", map[string]string{
		"name": "AI 隔离项目",
		"code": "AIISO",
	}, adminToken)
	projectID := int(project["project"].(map[string]any)["id"].(float64))

	resp := request(t, server, http.MethodPost, "/api/v1/projects/"+itoa(projectID)+"/ai/test-cases/generate", map[string]any{
		"requirement_title": "隔离需求",
		"max_cases":         1,
	}, adminToken)
	body := decodeObject(t, resp.Body.Bytes())
	jobID := int(body["job"].(map[string]any)["id"].(float64))

	forbidden := request(t, server, http.MethodGet, "/api/v1/ai/jobs/"+itoa(jobID), nil, bobToken)
	if forbidden.Code != http.StatusForbidden {
		t.Fatalf("bob isolated AI job status = %d, want %d", forbidden.Code, http.StatusForbidden)
	}
}

func TestProjectAIJobsListsOnlyVisibleProjectJobs(t *testing.T) {
	data := storepkg.NewMemoryStore()
	server := app.New(data, auth.NewTokenService("local-test-secret"), "", nil, nil).Routes()
	aliceToken := login(t, server, "alice", "alice123")
	bobToken := login(t, server, "bob", "bob123")
	alice, ok := data.UserByID(2)
	if !ok {
		t.Fatal("seed user alice not found")
	}
	admin, ok := data.UserByID(1)
	if !ok {
		t.Fatal("seed user admin not found")
	}
	otherProject, err := data.CreateProject(storepkg.CreateProjectInput{Name: "Other", Code: "OTHER"}, admin)
	if err != nil {
		t.Fatalf("create other project: %v", err)
	}
	currentJob, err := data.CreateAIGenerationJob(storepkg.CreateAIGenerationJobInput{
		ProjectID:   1,
		SourceType:  "requirement",
		PromptInput: "current project job",
		Status:      domain.AIGenerationJobStatusRunning,
	}, alice)
	if err != nil {
		t.Fatalf("create current ai job: %v", err)
	}
	if _, err := data.CreateAIGenerationJob(storepkg.CreateAIGenerationJobInput{
		ProjectID:   otherProject.ID,
		SourceType:  "requirement",
		PromptInput: "other project job",
		Status:      domain.AIGenerationJobStatusFailed,
	}, admin); err != nil {
		t.Fatalf("create other ai job: %v", err)
	}

	forbidden := request(t, server, http.MethodGet, "/api/v1/projects/1/ai/jobs", nil, bobToken)
	if forbidden.Code != http.StatusForbidden {
		t.Fatalf("bob list AI jobs status = %d, want %d; body = %s", forbidden.Code, http.StatusForbidden, forbidden.Body.String())
	}

	body := getJSON(t, server, "/api/v1/projects/1/ai/jobs", aliceToken)
	jobs := body["jobs"].([]any)
	if len(jobs) != 1 {
		t.Fatalf("jobs = %v, want one current project job", jobs)
	}
	job := jobs[0].(map[string]any)
	assertNumber(t, job["id"], int(currentJob.ID))
	if job["prompt_input"] != "current project job" {
		t.Fatalf("listed job = %v, want current project job", job)
	}
}

func TestAIJobCanBeCanceledWhileRunning(t *testing.T) {
	data := storepkg.NewMemoryStore()
	server := app.New(data, auth.NewTokenService("local-test-secret"), "", nil, nil).Routes()
	aliceToken := login(t, server, "alice", "alice123")
	bobToken := login(t, server, "bob", "bob123")
	alice, ok := data.UserByID(2)
	if !ok {
		t.Fatal("seed user alice not found")
	}
	job, err := data.CreateAIGenerationJob(storepkg.CreateAIGenerationJobInput{
		ProjectID:   1,
		SourceType:  "requirement",
		PromptInput: "cancel this job",
		Status:      domain.AIGenerationJobStatusRunning,
	}, alice)
	if err != nil {
		t.Fatalf("create ai job: %v", err)
	}

	forbidden := request(t, server, http.MethodPost, "/api/v1/ai/jobs/"+itoa(int(job.ID))+"/cancel", map[string]any{}, bobToken)
	if forbidden.Code != http.StatusForbidden {
		t.Fatalf("bob cancel AI job status = %d, want %d; body = %s", forbidden.Code, http.StatusForbidden, forbidden.Body.String())
	}

	body := postJSON(t, server, "/api/v1/ai/jobs/"+itoa(int(job.ID))+"/cancel", map[string]any{}, aliceToken)
	canceled := body["job"].(map[string]any)
	if canceled["status"] != "canceled" {
		t.Fatalf("canceled job = %v, want status canceled", canceled)
	}
	if canceled["finished_at"] == nil {
		t.Fatalf("canceled job = %v, want finished_at", canceled)
	}
	detail := getJSON(t, server, "/api/v1/ai/jobs/"+itoa(int(job.ID)), aliceToken)
	if detail["job"].(map[string]any)["status"] != "canceled" {
		t.Fatalf("job detail after cancel = %v, want canceled", detail["job"])
	}
}

func TestAIJobCancelRejectsTerminalJobs(t *testing.T) {
	data := storepkg.NewMemoryStore()
	server := app.New(data, auth.NewTokenService("local-test-secret"), "", nil, nil).Routes()
	aliceToken := login(t, server, "alice", "alice123")
	alice, ok := data.UserByID(2)
	if !ok {
		t.Fatal("seed user alice not found")
	}
	job, err := data.CreateAIGenerationJob(storepkg.CreateAIGenerationJobInput{
		ProjectID:   1,
		SourceType:  "requirement",
		PromptInput: "already completed",
		Status:      domain.AIGenerationJobStatusCompleted,
	}, alice)
	if err != nil {
		t.Fatalf("create ai job: %v", err)
	}

	resp := request(t, server, http.MethodPost, "/api/v1/ai/jobs/"+itoa(int(job.ID))+"/cancel", map[string]any{}, aliceToken)
	if resp.Code != http.StatusBadRequest {
		t.Fatalf("terminal cancel status = %d, want %d; body = %s", resp.Code, http.StatusBadRequest, resp.Body.String())
	}
	body := decodeObject(t, resp.Body.Bytes())
	if !strings.Contains(body["error"].(string), "cannot be canceled") {
		t.Fatalf("terminal cancel error = %v, want cannot be canceled", body["error"])
	}
}

func TestAIBugReproduceStepsSuggestion(t *testing.T) {
	aiServer := newInProcessHTTPServer(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/internal/v1/bugs/suggest-reproduce-steps" {
			http.NotFound(w, r)
			return
		}
		var payload map[string]any
		if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
			t.Fatalf("decode AI request: %v", err)
		}
		if payload["bug_title"] != "支付提交后页面卡住" {
			t.Fatalf("AI payload title = %v, want bug title", payload["bug_title"])
		}
		if payload["bug_description"] != "用户点击支付后 一直转圈" {
			t.Fatalf("AI payload description = %q, want readable plain text", payload["bug_description"])
		}
		if payload["existing_steps"] != "进入支付页面\n点击支付" {
			t.Fatalf("AI payload existing steps = %q, want readable plain text", payload["existing_steps"])
		}
		serialized, err := json.Marshal(payload)
		if err != nil {
			t.Fatalf("marshal AI payload: %v", err)
		}
		for _, forbidden := range []string{"data-pm-rich-text", "strong", "HiddenScriptToken", "HiddenSvgToken", "HiddenMathToken"} {
			if strings.Contains(string(serialized), forbidden) {
				t.Fatalf("AI payload leaked %q: %s", forbidden, serialized)
			}
		}
		writeTestJSON(t, w, http.StatusOK, map[string]any{
			"source":           "local-mock",
			"reproduce_steps":  "1. 登录系统并进入支付页面\n2. 选择测试商品并提交支付\n3. 观察页面加载状态",
			"expected_result":  "支付请求提交后页面应展示成功或失败结果",
			"actual_result":    "页面持续加载且没有错误提示",
			"confidence_notes": []string{"基于 BUG 标题和实际结果生成"},
		})
	}))
	t.Setenv("AI_SERVICE_URL", aiServer.URL)

	server := app.NewTestServer(app.WithAIHTTPClient(aiServer.Client()))
	aliceToken := login(t, server, "alice", "alice123")
	bobToken := login(t, server, "bob", "bob123")

	created := postJSON(t, server, "/api/v1/projects/1/bugs", map[string]any{
		"title":           "支付提交后页面卡住",
		"description":     `<div data-pm-rich-text="1"><p>用户点击<strong>支付</strong>后&nbsp;一直转圈</p><script>HiddenScriptToken</script><svg><text>HiddenSvgToken</text></svg></div>`,
		"reproduce_steps": `<div data-pm-rich-text="1"><ol><li>进入支付页面</li><li>点击支付</li></ol><math><mi>HiddenMathToken</mi></math></div>`,
		"severity":        "critical",
		"priority":        "P0",
		"actual_result":   "页面持续加载且没有错误提示",
	}, aliceToken)
	bugID := int(created["bug"].(map[string]any)["id"].(float64))

	forbidden := request(t, server, http.MethodPost, "/api/v1/bugs/"+itoa(bugID)+"/ai/reproduce-steps", map[string]any{}, bobToken)
	if forbidden.Code != http.StatusForbidden {
		t.Fatalf("bob AI reproduce suggestion status = %d, want %d", forbidden.Code, http.StatusForbidden)
	}

	body := postJSON(t, server, "/api/v1/bugs/"+itoa(bugID)+"/ai/reproduce-steps", map[string]any{}, aliceToken)
	if body["source"] != "local-mock" {
		t.Fatalf("source = %v, want local-mock", body["source"])
	}
	suggestion := body["suggestion"].(map[string]any)
	if !strings.Contains(suggestion["reproduce_steps"].(string), "支付页面") {
		t.Fatalf("reproduce_steps = %v, want payment page steps", suggestion["reproduce_steps"])
	}
	if suggestion["actual_result"] != "页面持续加载且没有错误提示" {
		t.Fatalf("actual_result = %v, want AI actual result", suggestion["actual_result"])
	}
}

func TestProjectStatsAggregatesWorkItems(t *testing.T) {
	server := app.NewTestServer()
	aliceToken := login(t, server, "alice", "alice123")
	bobToken := login(t, server, "bob", "bob123")

	postJSON(t, server, "/api/v1/projects/1/members", map[string]any{
		"user_id": 3,
		"role":    "tester",
	}, aliceToken)

	task := postJSON(t, server, "/api/v1/projects/1/tasks", map[string]any{
		"title":       "Build stats endpoint",
		"type":        "development",
		"priority":    "P1",
		"assignee_id": 3,
	}, aliceToken)
	taskID := int(task["task"].(map[string]any)["id"].(float64))
	patchJSON(t, server, "/api/v1/tasks/"+itoa(taskID)+"/status", map[string]any{
		"status": "done",
	}, bobToken)
	postJSON(t, server, "/api/v1/projects/1/tasks", map[string]any{
		"title":       "Review stats cards",
		"type":        "testing",
		"priority":    "P2",
		"assignee_id": 3,
	}, aliceToken)

	criticalBug := postJSON(t, server, "/api/v1/projects/1/bugs", map[string]any{
		"title":       "Stats chart empty",
		"severity":    "critical",
		"priority":    "P0",
		"assignee_id": 3,
	}, bobToken)
	criticalBugID := int(criticalBug["bug"].(map[string]any)["id"].(float64))
	// Newly created defects remain new until explicitly assigned.
	patchJSON(t, server, "/api/v1/bugs/"+itoa(criticalBugID)+"/status", map[string]any{"status": "assigned"}, bobToken)
	patchJSON(t, server, "/api/v1/bugs/"+itoa(criticalBugID)+"/status", map[string]any{
		"status": "fixed",
	}, bobToken)
	patchJSON(t, server, "/api/v1/bugs/"+itoa(criticalBugID)+"/status", map[string]any{
		"status": "ready_for_test",
	}, bobToken)
	patchJSON(t, server, "/api/v1/bugs/"+itoa(criticalBugID)+"/status", map[string]any{
		"status": "verified",
	}, bobToken)
	patchJSON(t, server, "/api/v1/bugs/"+itoa(criticalBugID)+"/status", map[string]any{
		"status": "closed",
	}, bobToken)
	postJSON(t, server, "/api/v1/projects/1/bugs", map[string]any{
		"title":       "Notification badge stale",
		"severity":    "major",
		"priority":    "P1",
		"assignee_id": 3,
	}, bobToken)

	firstCase := postJSON(t, server, "/api/v1/projects/1/test-cases", map[string]any{
		"title":     "Stats endpoint returns totals",
		"priority":  "P1",
		"case_type": "functional",
		"steps": []map[string]any{
			{"action": "Open dashboard", "expected_result": "Stats are visible"},
		},
	}, bobToken)
	firstCaseID := int(firstCase["test_case"].(map[string]any)["id"].(float64))
	secondCase := postJSON(t, server, "/api/v1/projects/1/test-cases", map[string]any{
		"title":     "Stats endpoint returns result distribution",
		"priority":  "P2",
		"case_type": "functional",
		"steps": []map[string]any{
			{"action": "Open report", "expected_result": "Distribution is visible"},
		},
	}, bobToken)
	secondCaseID := int(secondCase["test_case"].(map[string]any)["id"].(float64))

	run := postJSON(t, server, "/api/v1/projects/1/test-runs", map[string]any{
		"name": "Phase 5 smoke run",
	}, aliceToken)
	runID := int(run["test_run"].(map[string]any)["id"].(float64))
	postJSON(t, server, "/api/v1/test-runs/"+itoa(runID)+"/results", map[string]any{
		"test_case_id": firstCaseID,
		"executor_id":  3,
		"result":       "passed",
	}, bobToken)
	postJSON(t, server, "/api/v1/test-runs/"+itoa(runID)+"/results", map[string]any{
		"test_case_id": secondCaseID,
		"executor_id":  3,
		"result":       "failed",
	}, bobToken)

	body := getJSON(t, server, "/api/v1/projects/1/stats", aliceToken)
	stats := body["stats"].(map[string]any)

	assertNumber(t, stats["tasks_total"], 2)
	assertNumber(t, stats["tasks_done"], 1)
	assertNumber(t, stats["tasks_active"], 1)
	assertNumber(t, stats["bugs_total"], 2)
	assertNumber(t, stats["bugs_open"], 1)
	assertNumber(t, stats["bugs_closed"], 1)
	assertNumber(t, stats["critical_bugs"], 1)
	assertNumber(t, stats["test_cases_total"], 2)
	assertNumber(t, stats["test_results_total"], 2)
	assertNumber(t, stats["test_results_passed"], 1)
	assertNumber(t, stats["test_results_failed"], 1)

	bugStatus := stats["bug_status_distribution"].(map[string]any)
	assertNumber(t, bugStatus["closed"], 1)
	assertNumber(t, bugStatus["new"], 1)
}

func TestProjectReportReturnsSectionsAndRequiresMembership(t *testing.T) {
	server := app.NewTestServer()
	adminToken := login(t, server, "admin", "admin123")
	aliceToken := login(t, server, "alice", "alice123")
	bobToken := login(t, server, "bob", "bob123")

	postJSON(t, server, "/api/v1/projects/1/members", map[string]any{
		"user_id": 3,
		"role":    "tester",
	}, aliceToken)

	task := postJSON(t, server, "/api/v1/projects/1/tasks", map[string]any{
		"title":       "Report done task",
		"type":        "development",
		"priority":    "P1",
		"assignee_id": 3,
	}, aliceToken)
	taskID := int(task["task"].(map[string]any)["id"].(float64))
	patchJSON(t, server, "/api/v1/tasks/"+itoa(taskID)+"/status", map[string]any{
		"status": "done",
	}, bobToken)
	postJSON(t, server, "/api/v1/projects/1/tasks", map[string]any{
		"title":       "Report active task",
		"type":        "testing",
		"priority":    "P2",
		"assignee_id": 3,
	}, aliceToken)

	criticalBug := postJSON(t, server, "/api/v1/projects/1/bugs", map[string]any{
		"title":       "Report critical bug",
		"severity":    "critical",
		"priority":    "P0",
		"assignee_id": 3,
	}, bobToken)
	criticalBugID := int(criticalBug["bug"].(map[string]any)["id"].(float64))
	// Newly created defects remain new until explicitly assigned.
	patchJSON(t, server, "/api/v1/bugs/"+itoa(criticalBugID)+"/status", map[string]any{"status": "assigned"}, bobToken)
	patchJSON(t, server, "/api/v1/bugs/"+itoa(criticalBugID)+"/status", map[string]any{
		"status": "fixed",
	}, bobToken)
	patchJSON(t, server, "/api/v1/bugs/"+itoa(criticalBugID)+"/status", map[string]any{
		"status": "ready_for_test",
	}, bobToken)
	patchJSON(t, server, "/api/v1/bugs/"+itoa(criticalBugID)+"/status", map[string]any{
		"status": "verified",
	}, bobToken)
	patchJSON(t, server, "/api/v1/bugs/"+itoa(criticalBugID)+"/status", map[string]any{
		"status": "closed",
	}, bobToken)

	testCase := postJSON(t, server, "/api/v1/projects/1/test-cases", map[string]any{
		"title":     "Report passed case",
		"priority":  "P1",
		"case_type": "functional",
		"steps": []map[string]any{
			{"action": "Open project report", "expected_result": "Metrics are visible"},
		},
	}, bobToken)
	caseID := int(testCase["test_case"].(map[string]any)["id"].(float64))
	run := postJSON(t, server, "/api/v1/projects/1/test-runs", map[string]any{
		"name": "Project report smoke run",
	}, aliceToken)
	runID := int(run["test_run"].(map[string]any)["id"].(float64))
	postJSON(t, server, "/api/v1/test-runs/"+itoa(runID)+"/results", map[string]any{
		"test_case_id": caseID,
		"executor_id":  3,
		"result":       "passed",
	}, bobToken)

	body := getJSON(t, server, "/api/v1/projects/1/report", bobToken)
	report := body["report"].(map[string]any)
	assertNumber(t, report["project_id"], 1)
	assertNumber(t, report["total_work_items"], 4)
	if report["pass_rate"] != float64(0) {
		t.Fatalf("standalone test run changed the case execution pass rate: %v", report["pass_rate"])
	}
	sections := report["sections"].([]any)
	if len(sections) != 4 {
		t.Fatalf("report sections = %v, want four sections", sections)
	}
	assertReportSection(t, sections, "task_status", "done", 1)
	assertReportSection(t, sections, "bug_severity", "critical", 1)
	assertReportSection(t, sections, "test_result", "not_run", 0)
	assertReportSection(t, sections, "test_result", "passed", 0)
	assertReportSection(t, sections, "test_result", "failed", 0)

	project := postJSON(t, server, "/api/v1/projects", map[string]string{
		"name": "Private report project",
		"code": "REPORTPRIVATE",
	}, adminToken)
	projectID := int(project["project"].(map[string]any)["id"].(float64))
	forbidden := request(t, server, http.MethodGet, "/api/v1/projects/"+itoa(projectID)+"/report", nil, bobToken)
	if forbidden.Code != http.StatusForbidden {
		t.Fatalf("private report status = %d, want 403; body = %s", forbidden.Code, forbidden.Body.String())
	}
}

func TestNotificationsCreatedForAssignmentsAndScopedToReceiver(t *testing.T) {
	server := app.NewTestServer()
	aliceToken := login(t, server, "alice", "alice123")
	bobToken := login(t, server, "bob", "bob123")

	postJSON(t, server, "/api/v1/projects/1/members", map[string]any{
		"user_id": 3,
		"role":    "tester",
	}, aliceToken)

	postJSON(t, server, "/api/v1/projects/1/tasks", map[string]any{
		"title":       "Assigned task notification",
		"type":        "development",
		"priority":    "P1",
		"assignee_id": 3,
	}, aliceToken)

	postJSON(t, server, "/api/v1/projects/1/bugs", map[string]any{
		"title":       "Assigned bug notification",
		"severity":    "major",
		"priority":    "P1",
		"assignee_id": 3,
	}, bobToken)

	testCase := postJSON(t, server, "/api/v1/projects/1/test-cases", map[string]any{
		"title":     "Assigned case notification",
		"priority":  "P1",
		"case_type": "functional",
		"steps": []map[string]any{
			{"action": "Assign test case", "expected_result": "Receiver gets notification"},
		},
	}, bobToken)
	caseID := int(testCase["test_case"].(map[string]any)["id"].(float64))
	postJSON(t, server, "/api/v1/test-cases/"+itoa(caseID)+"/assign", map[string]any{
		"assignee_id": 3,
	}, aliceToken)

	bobBody := getJSON(t, server, "/api/v1/notifications", bobToken)
	notifications := bobBody["notifications"].([]any)
	if len(notifications) != 3 {
		t.Fatalf("bob notifications = %v, want 3", notifications)
	}
	assertNotification(t, notifications, "task", "Assigned task notification", 3)
	assertNotification(t, notifications, "bug", "Assigned bug notification", 3)
	assertNotification(t, notifications, "test_case", "Assigned case notification", 3)

	aliceBody := getJSON(t, server, "/api/v1/notifications", aliceToken)
	if len(aliceBody["notifications"].([]any)) != 0 {
		t.Fatalf("alice notifications = %v, want none for bob assignments", aliceBody["notifications"])
	}
}

func TestCommentMentionCreatesNotification(t *testing.T) {
	data := storepkg.NewMemoryStore()
	server := app.New(data, auth.NewTokenService("mention-test-secret"), "", nil, nil).Routes()
	aliceToken := login(t, server, "alice", "alice123")
	bobToken := login(t, server, "bob", "bob123")

	postJSON(t, server, "/api/v1/projects/1/members", map[string]any{
		"user_id": 3,
		"role":    "developer",
	}, aliceToken)
	task := postJSON(t, server, "/api/v1/projects/1/tasks", map[string]any{
		"title":    "Mention task notification",
		"type":     "development",
		"priority": "P1",
	}, aliceToken)
	taskID := int(task["task"].(map[string]any)["id"].(float64))

	bug := postJSON(t, server, "/api/v1/projects/1/bugs", map[string]any{
		"title":    "Mention bug notification",
		"severity": "major",
		"priority": "P1",
	}, aliceToken)
	bugID := int(bug["bug"].(map[string]any)["id"].(float64))
	original := map[string]string{
		"task": "**请查看** @bob 后续说明\n请核对任务的验收条件。",
		"bug":  "@bob 缺陷仍可复现，详见 '实际结果'。",
	}
	taskComments := "/api/v1/tasks/" + itoa(taskID) + "/comments"
	comment := postJSON(t, server, taskComments, map[string]any{
		"content": original["task"],
	}, aliceToken)["comment"].(map[string]any)
	postJSON(t, server, "/api/v1/bugs/"+itoa(bugID)+"/comments", map[string]any{
		"content": original["bug"],
	}, aliceToken)
	patchJSON(t, server, taskComments+"/"+itoa(int(comment["id"].(float64))), map[string]any{
		"content": "后来编辑的正文",
	}, aliceToken)

	for _, notification := range data.ListNotifications(3) {
		if notification.Title == "评论提到了你" && notification.Content != original[notification.TargetType] {
			t.Errorf("stored %s mention content = %q, want the original comment", notification.TargetType, notification.Content)
		}
	}
	bobBody := getJSON(t, server, "/api/v1/notifications", bobToken)
	notifications := bobBody["notifications"].([]any)
	expected := map[string]int{"task": taskID, "bug": bugID}
	for _, item := range notifications {
		notification := item.(map[string]any)
		if notification["title"] == "评论提到了你" {
			target := notification["target_type"].(string)
			if id, ok := expected[target]; ok {
				assertNumber(t, notification["target_id"], id)
				assertNumber(t, notification["receiver_id"], 3)
				delete(expected, target)
			}
		}
	}
	if len(expected) > 0 {
		t.Fatalf("missing mention notifications for %v in %v", expected, notifications)
	}
}

func TestBugStatusChangesNotifyVerifierAndAssignee(t *testing.T) {
	server := app.NewTestServer()
	aliceToken := login(t, server, "alice", "alice123")
	bobToken := login(t, server, "bob", "bob123")

	postJSON(t, server, "/api/v1/projects/1/members", map[string]any{
		"user_id": 3,
		"role":    "tester",
	}, aliceToken)

	bug := postJSON(t, server, "/api/v1/projects/1/bugs", map[string]any{
		"title":       "Status notification bug",
		"severity":    "major",
		"priority":    "P1",
		"assignee_id": 2,
	}, bobToken)
	bugID := int(bug["bug"].(map[string]any)["id"].(float64))

	// Newly created defects remain new until explicitly assigned.
	patchJSON(t, server, "/api/v1/bugs/"+itoa(bugID)+"/status", map[string]any{"status": "assigned"}, aliceToken)
	patchJSON(t, server, "/api/v1/bugs/"+itoa(bugID)+"/status", map[string]any{
		"status": "fixed",
	}, aliceToken)

	bobBody := getJSON(t, server, "/api/v1/notifications", bobToken)
	bobNotifications := bobBody["notifications"].([]any)
	assertNotification(t, bobNotifications, "bug", "待验证", 3)

	patchJSON(t, server, "/api/v1/bugs/"+itoa(bugID)+"/status", map[string]any{
		"status": "reopened",
	}, bobToken)

	aliceBody := getJSON(t, server, "/api/v1/notifications", aliceToken)
	aliceNotifications := aliceBody["notifications"].([]any)
	assertNotification(t, aliceNotifications, "bug", "重新激活", 2)
}

func TestNotificationsCanBeMarkedReadByReceiver(t *testing.T) {
	server := app.NewTestServer()
	aliceToken := login(t, server, "alice", "alice123")
	bobToken := login(t, server, "bob", "bob123")

	postJSON(t, server, "/api/v1/projects/1/members", map[string]any{
		"user_id": 3,
		"role":    "developer",
	}, aliceToken)

	postJSON(t, server, "/api/v1/projects/1/tasks", map[string]any{
		"title":       "Read single notification",
		"type":        "development",
		"priority":    "P1",
		"assignee_id": 3,
	}, aliceToken)
	postJSON(t, server, "/api/v1/projects/1/bugs", map[string]any{
		"title":       "Read all notification",
		"severity":    "major",
		"priority":    "P2",
		"assignee_id": 3,
	}, aliceToken)

	before := getJSON(t, server, "/api/v1/notifications", bobToken)
	notifications := before["notifications"].([]any)
	if len(notifications) != 2 {
		t.Fatalf("notifications = %v, want two", notifications)
	}
	firstID := int(notifications[0].(map[string]any)["id"].(float64))

	marked := postJSON(t, server, "/api/v1/notifications/"+itoa(firstID)+"/read", map[string]any{}, bobToken)
	if marked["notification"].(map[string]any)["read_at"] == nil {
		t.Fatalf("marked notification = %v, want read_at", marked["notification"])
	}

	afterSingle := getJSON(t, server, "/api/v1/notifications", bobToken)
	assertNumber(t, afterSingle["unread_count"], 1)

	aliceForbidden := request(t, server, http.MethodPost, "/api/v1/notifications/"+itoa(firstID)+"/read", map[string]any{}, aliceToken)
	if aliceForbidden.Code != http.StatusForbidden {
		t.Fatalf("other receiver read status = %d, want 403; body = %s", aliceForbidden.Code, aliceForbidden.Body.String())
	}

	postJSON(t, server, "/api/v1/notifications/read-all", map[string]any{}, bobToken)
	afterAll := getJSON(t, server, "/api/v1/dashboard/my-work", bobToken)
	assertNumber(t, afterAll["unread_notification_count"], 0)
	if len(afterAll["notifications"].([]any)) != 0 {
		t.Fatalf("dashboard notifications = %v, want none unread", afterAll["notifications"])
	}
}

func TestMyWorkDashboardAggregatesAssignedVisibleWork(t *testing.T) {
	server := app.NewTestServer()
	adminToken := login(t, server, "admin", "admin123")
	aliceToken := login(t, server, "alice", "alice123")
	bobToken := login(t, server, "bob", "bob123")

	postJSON(t, server, "/api/v1/projects/1/members", map[string]any{
		"user_id": 3,
		"role":    "tester",
	}, aliceToken)

	bobTask := postJSON(t, server, "/api/v1/projects/1/tasks", map[string]any{
		"title":       "Bob dashboard task",
		"type":        "development",
		"priority":    "P1",
		"assignee_id": 3,
	}, aliceToken)
	bobTaskID := int(bobTask["task"].(map[string]any)["id"].(float64))
	postJSON(t, server, "/api/v1/projects/1/tasks", map[string]any{
		"title":       "Alice only task",
		"type":        "development",
		"priority":    "P2",
		"assignee_id": 2,
	}, aliceToken)

	bobBug := postJSON(t, server, "/api/v1/projects/1/bugs", map[string]any{
		"title":       "Bob dashboard bug",
		"severity":    "major",
		"priority":    "P1",
		"assignee_id": 3,
	}, bobToken)
	bobBugID := int(bobBug["bug"].(map[string]any)["id"].(float64))

	bobCase := postJSON(t, server, "/api/v1/projects/1/test-cases", map[string]any{
		"title":       "Bob dashboard case",
		"priority":    "P0",
		"case_type":   "functional",
		"assignee_id": 3,
		"steps": []map[string]any{
			{"action": "Open my work", "expected_result": "Assigned case is shown"},
		},
	}, bobToken)
	bobCaseID := int(bobCase["test_case"].(map[string]any)["id"].(float64))
	postJSON(t, server, "/api/v1/test-cases/"+itoa(bobCaseID)+"/submit-review", nil, bobToken)

	isolated := postJSON(t, server, "/api/v1/projects", map[string]string{
		"name": "Private dashboard project",
		"code": "PDASH",
	}, adminToken)
	isolatedProjectID := int(isolated["project"].(map[string]any)["id"].(float64))
	postJSON(t, server, "/api/v1/projects/"+itoa(isolatedProjectID)+"/tasks", map[string]any{
		"title":       "Private admin task",
		"type":        "development",
		"priority":    "P0",
		"assignee_id": 1,
	}, adminToken)

	body := getJSON(t, server, "/api/v1/dashboard/my-work", bobToken)
	assertNumber(t, body["visible_project_count"], 1)
	assertNumber(t, body["assigned_task_count"], 1)
	assertNumber(t, body["assigned_bug_count"], 1)
	assertNumber(t, body["assigned_test_case_count"], 1)

	projects := body["projects"].([]any)
	if len(projects) != 1 || int(projects[0].(map[string]any)["id"].(float64)) != 1 {
		t.Fatalf("dashboard projects = %v, want only project 1", projects)
	}
	assertOnlyItemID(t, body["tasks"].([]any), bobTaskID)
	assertOnlyItemID(t, body["bugs"].([]any), bobBugID)
	assertOnlyItemID(t, body["test_cases"].([]any), bobCaseID)

	if len(body["notifications"].([]any)) < 3 {
		t.Fatalf("dashboard notifications = %v, want assignment notifications", body["notifications"])
	}
	logs := body["activity_logs"].([]any)
	if len(logs) == 0 {
		t.Fatalf("dashboard activity_logs = %v, want recent visible activity", logs)
	}
	for _, item := range logs {
		log := item.(map[string]any)
		if int(log["project_id"].(float64)) != 1 {
			t.Fatalf("dashboard activity log leaked project: %v", log)
		}
	}
}

func TestMyWorkDashboardIncludesBugsWaitingForVerification(t *testing.T) {
	server := app.NewTestServer()
	aliceToken := login(t, server, "alice", "alice123")
	bobToken := login(t, server, "bob", "bob123")

	postJSON(t, server, "/api/v1/projects/1/members", map[string]any{
		"user_id": 3,
		"role":    "tester",
	}, aliceToken)

	bug := postJSON(t, server, "/api/v1/projects/1/bugs", map[string]any{
		"title":       "修复后等待验证",
		"severity":    "major",
		"priority":    "P1",
		"assignee_id": 2,
	}, bobToken)
	bugID := int(bug["bug"].(map[string]any)["id"].(float64))

	// Newly created defects remain new until explicitly assigned.
	patchJSON(t, server, "/api/v1/bugs/"+itoa(bugID)+"/status", map[string]any{"status": "assigned"}, aliceToken)
	patchJSON(t, server, "/api/v1/bugs/"+itoa(bugID)+"/status", map[string]any{
		"status": "fixed",
	}, aliceToken)

	body := getJSON(t, server, "/api/v1/dashboard/my-work", bobToken)
	assertNumber(t, body["verify_bug_count"], 1)
	assertOnlyItemID(t, body["verify_bugs"].([]any), bugID)

	filtered := getJSON(t, server, "/api/v1/projects/1/bugs?verify_by_me=1", bobToken)
	assertOnlyItemID(t, filtered["bugs"].([]any), bugID)

	patchJSON(t, server, "/api/v1/bugs/"+itoa(bugID)+"/status", map[string]any{
		"status": "ready_for_test",
	}, aliceToken)
	patchJSON(t, server, "/api/v1/bugs/"+itoa(bugID)+"/status", map[string]any{
		"status": "verified",
	}, bobToken)

	afterVerify := getJSON(t, server, "/api/v1/dashboard/my-work", bobToken)
	assertNumber(t, afterVerify["verify_bug_count"], 0)
	if len(afterVerify["verify_bugs"].([]any)) != 0 {
		t.Fatalf("verify bugs after verified = %v, want empty", afterVerify["verify_bugs"])
	}
}

func TestTaskListSupportsAdvancedFilters(t *testing.T) {
	server := app.NewTestServer()
	aliceToken := login(t, server, "alice", "alice123")
	bobToken := login(t, server, "bob", "bob123")

	postJSON(t, server, "/api/v1/projects/1/members", map[string]any{
		"user_id": 3,
		"role":    "developer",
	}, aliceToken)

	matching := postJSON(t, server, "/api/v1/projects/1/tasks", map[string]any{
		"title":       "Mobile checkout API",
		"description": "Payment callback integration",
		"type":        "development",
		"priority":    "P1",
		"assignee_id": 3,
	}, aliceToken)
	matchingID := int(matching["task"].(map[string]any)["id"].(float64))
	patchJSON(t, server, "/api/v1/tasks/"+itoa(matchingID)+"/status", map[string]any{
		"status": "in_progress",
	}, bobToken)
	postJSON(t, server, "/api/v1/projects/1/tasks", map[string]any{
		"title":       "Mobile checkout test plan",
		"type":        "testing",
		"priority":    "P1",
		"assignee_id": 3,
	}, aliceToken)
	postJSON(t, server, "/api/v1/projects/1/tasks", map[string]any{
		"title":       "Admin report API",
		"type":        "development",
		"priority":    "P2",
		"assignee_id": 2,
	}, aliceToken)

	body := getJSON(t, server, "/api/v1/projects/1/tasks?status=in_progress&type=development&priority=P1&assignee_id=3&q=checkout", aliceToken)
	tasks := body["tasks"].([]any)
	if len(tasks) != 1 {
		t.Fatalf("filtered tasks = %v, want one matching task", tasks)
	}
	task := tasks[0].(map[string]any)
	if int(task["id"].(float64)) != matchingID {
		t.Fatalf("filtered task id = %v, want %d", task["id"], matchingID)
	}
}

func TestTaskBoardGroupsTasksByStatusAndRequiresMembership(t *testing.T) {
	server := app.NewTestServer()
	adminToken := login(t, server, "admin", "admin123")
	aliceToken := login(t, server, "alice", "alice123")
	bobToken := login(t, server, "bob", "bob123")

	postJSON(t, server, "/api/v1/projects/1/members", map[string]any{
		"user_id": 3,
		"role":    "developer",
	}, aliceToken)

	queued := postJSON(t, server, "/api/v1/projects/1/tasks", map[string]any{
		"title":       "Board queued task",
		"type":        "development",
		"priority":    "P1",
		"assignee_id": 3,
	}, aliceToken)
	queuedID := int(queued["task"].(map[string]any)["id"].(float64))

	inProgress := postJSON(t, server, "/api/v1/projects/1/tasks", map[string]any{
		"title":       "Board active task",
		"type":        "testing",
		"priority":    "P2",
		"assignee_id": 3,
	}, aliceToken)
	inProgressID := int(inProgress["task"].(map[string]any)["id"].(float64))
	patchJSON(t, server, "/api/v1/tasks/"+itoa(inProgressID)+"/status", map[string]any{
		"status": "in_progress",
	}, bobToken)

	done := postJSON(t, server, "/api/v1/projects/1/tasks", map[string]any{
		"title":       "Board done task",
		"type":        "documentation",
		"priority":    "P3",
		"assignee_id": 2,
	}, aliceToken)
	doneID := int(done["task"].(map[string]any)["id"].(float64))
	patchJSON(t, server, "/api/v1/tasks/"+itoa(doneID)+"/status", map[string]any{
		"status": "done",
	}, aliceToken)

	body := getJSON(t, server, "/api/v1/projects/1/tasks/board", bobToken)
	columns := body["columns"].([]any)
	if len(columns) != 8 {
		t.Fatalf("board columns = %v, want eight current task-center statuses", columns)
	}
	assertBoardColumn(t, columns, "new", queuedID)
	assertBoardColumn(t, columns, "in_progress", inProgressID)
	assertBoardColumn(t, columns, "fixed")
	assertBoardColumn(t, columns, "verified")
	assertBoardColumn(t, columns, "done", doneID)
	assertBoardColumn(t, columns, "reopened")
	assertBoardColumn(t, columns, "rejected")
	assertBoardColumn(t, columns, "deferred")

	project := postJSON(t, server, "/api/v1/projects", map[string]string{
		"name": "Board isolated project",
		"code": "BOARDISO",
	}, adminToken)
	projectID := int(project["project"].(map[string]any)["id"].(float64))
	forbidden := request(t, server, http.MethodGet, "/api/v1/projects/"+itoa(projectID)+"/tasks/board", nil, bobToken)
	if forbidden.Code != http.StatusForbidden {
		t.Fatalf("isolated board status = %d, want 403; body = %s", forbidden.Code, forbidden.Body.String())
	}
}

func TestBugListSupportsAdvancedFilters(t *testing.T) {
	server := app.NewTestServer()
	aliceToken := login(t, server, "alice", "alice123")
	bobToken := login(t, server, "bob", "bob123")

	postJSON(t, server, "/api/v1/projects/1/members", map[string]any{
		"user_id": 3,
		"role":    "tester",
	}, aliceToken)

	matching := postJSON(t, server, "/api/v1/projects/1/bugs", map[string]any{
		"title":       "Checkout payment timeout",
		"description": "Payment page waits forever",
		"severity":    "critical",
		"priority":    "P0",
		"assignee_id": 3,
	}, bobToken)
	matchingID := int(matching["bug"].(map[string]any)["id"].(float64))
	// Newly created defects remain new until explicitly assigned.
	patchJSON(t, server, "/api/v1/bugs/"+itoa(matchingID)+"/status", map[string]any{"status": "assigned"}, bobToken)
	patchJSON(t, server, "/api/v1/bugs/"+itoa(matchingID)+"/status", map[string]any{
		"status": "in_progress",
	}, bobToken)
	postJSON(t, server, "/api/v1/projects/1/bugs", map[string]any{
		"title":       "Checkout style mismatch",
		"severity":    "minor",
		"priority":    "P2",
		"assignee_id": 3,
	}, bobToken)
	postJSON(t, server, "/api/v1/projects/1/bugs", map[string]any{
		"title":       "Admin export broken",
		"severity":    "critical",
		"priority":    "P0",
		"assignee_id": 2,
	}, aliceToken)

	body := getJSON(t, server, "/api/v1/projects/1/bugs?status=in_progress&severity=critical&priority=P0&assignee_id=3&q=payment", aliceToken)
	bugs := body["bugs"].([]any)
	if len(bugs) != 1 {
		t.Fatalf("filtered bugs = %v, want one matching bug", bugs)
	}
	bug := bugs[0].(map[string]any)
	if int(bug["id"].(float64)) != matchingID {
		t.Fatalf("filtered bug id = %v, want %d", bug["id"], matchingID)
	}
}

func TestTestCaseListSupportsAdvancedFilters(t *testing.T) {
	server := app.NewTestServer()
	aliceToken := login(t, server, "alice", "alice123")
	bobToken := login(t, server, "bob", "bob123")

	postJSON(t, server, "/api/v1/projects/1/members", map[string]any{
		"user_id": 3,
		"role":    "tester",
	}, aliceToken)

	matching := postJSON(t, server, "/api/v1/projects/1/test-cases", map[string]any{
		"title":        "Checkout payment success",
		"precondition": "Cart has payable items",
		"priority":     "P0",
		"case_type":    "functional",
		"assignee_id":  3,
		"steps": []map[string]any{
			{"action": "Submit payment", "expected_result": "Order is paid"},
		},
	}, bobToken)
	matchingID := int(matching["test_case"].(map[string]any)["id"].(float64))
	postJSON(t, server, "/api/v1/test-cases/"+itoa(matchingID)+"/submit-review", nil, bobToken)
	postJSON(t, server, "/api/v1/test-cases/"+itoa(matchingID)+"/review", map[string]any{
		"status": "approved",
	}, aliceToken)
	postJSON(t, server, "/api/v1/projects/1/test-cases", map[string]any{
		"title":       "Checkout payment failure",
		"priority":    "P1",
		"case_type":   "negative",
		"assignee_id": 3,
		"steps": []map[string]any{
			{"action": "Submit invalid card", "expected_result": "Payment fails"},
		},
	}, bobToken)
	postJSON(t, server, "/api/v1/projects/1/test-cases", map[string]any{
		"title":       "Admin export success",
		"priority":    "P0",
		"case_type":   "functional",
		"assignee_id": 2,
		"steps": []map[string]any{
			{"action": "Export report", "expected_result": "File downloads"},
		},
	}, aliceToken)

	body := getJSON(t, server, "/api/v1/projects/1/test-cases?status=approved&priority=P0&case_type=functional&assignee_id=3&q=cart", aliceToken)
	testCases := body["test_cases"].([]any)
	if len(testCases) != 1 {
		t.Fatalf("filtered test cases = %v, want one matching case", testCases)
	}
	testCase := testCases[0].(map[string]any)
	if int(testCase["id"].(float64)) != matchingID {
		t.Fatalf("filtered test case id = %v, want %d", testCase["id"], matchingID)
	}
}

func TestTaskExportCSVUsesCurrentFilters(t *testing.T) {
	server := app.NewTestServer()
	aliceToken := login(t, server, "alice", "alice123")
	bobToken := login(t, server, "bob", "bob123")

	postJSON(t, server, "/api/v1/projects/1/members", map[string]any{
		"user_id": 3,
		"role":    "developer",
	}, aliceToken)

	matching := postJSON(t, server, "/api/v1/projects/1/tasks", map[string]any{
		"title":       "CSV checkout task",
		"description": "CSV export should include this task",
		"type":        "development",
		"priority":    "P1",
		"assignee_id": 3,
	}, aliceToken)
	matchingID := int(matching["task"].(map[string]any)["id"].(float64))
	patchJSON(t, server, "/api/v1/tasks/"+itoa(matchingID)+"/status", map[string]any{
		"status": "in_progress",
	}, bobToken)
	postJSON(t, server, "/api/v1/projects/1/tasks", map[string]any{
		"title":       "CSV admin task",
		"description": "This row should be filtered out",
		"type":        "development",
		"priority":    "P2",
		"assignee_id": 2,
	}, aliceToken)

	resp := request(t, server, http.MethodGet, "/api/v1/projects/1/tasks/export.csv?status=in_progress&type=development&priority=P1&assignee_id=3&q=checkout", nil, aliceToken)
	assertCSVResponse(t, resp, "tasks.csv")
	records := readCSVRecords(t, resp)
	assertCSVRows(t, records, []string{"ID", "Title", "Type", "Status", "Priority", "Assignee ID", "Created By", "Updated At"}, "CSV checkout task", "CSV admin task")
}

func TestBugExportCSVUsesCurrentFilters(t *testing.T) {
	server := app.NewTestServer()
	aliceToken := login(t, server, "alice", "alice123")
	bobToken := login(t, server, "bob", "bob123")

	postJSON(t, server, "/api/v1/projects/1/members", map[string]any{
		"user_id": 3,
		"role":    "tester",
	}, aliceToken)

	matching := postJSON(t, server, "/api/v1/projects/1/bugs", map[string]any{
		"title":       "CSV checkout bug",
		"description": "Payment export timeout",
		"severity":    "critical",
		"priority":    "P0",
		"assignee_id": 3,
	}, bobToken)
	matchingID := int(matching["bug"].(map[string]any)["id"].(float64))
	// Newly created defects remain new until explicitly assigned.
	patchJSON(t, server, "/api/v1/bugs/"+itoa(matchingID)+"/status", map[string]any{"status": "assigned"}, bobToken)
	patchJSON(t, server, "/api/v1/bugs/"+itoa(matchingID)+"/status", map[string]any{
		"status": "in_progress",
	}, bobToken)
	postJSON(t, server, "/api/v1/projects/1/bugs", map[string]any{
		"title":       "CSV profile bug",
		"description": "This row should be filtered out",
		"severity":    "minor",
		"priority":    "P2",
		"assignee_id": 3,
	}, bobToken)

	resp := request(t, server, http.MethodGet, "/api/v1/projects/1/bugs/export.csv?status=in_progress&severity=critical&priority=P0&assignee_id=3&q=payment", nil, aliceToken)
	assertCSVResponse(t, resp, "bugs.csv")
	records := readCSVRecords(t, resp)
	assertCSVRows(t, records, []string{"ID", "Title", "Severity", "Status", "Priority", "Assignee ID", "Created By", "Updated At"}, "CSV checkout bug", "CSV profile bug")
}

func TestTestCaseExportCSVUsesCurrentFilters(t *testing.T) {
	server := app.NewTestServer()
	aliceToken := login(t, server, "alice", "alice123")
	bobToken := login(t, server, "bob", "bob123")

	postJSON(t, server, "/api/v1/projects/1/members", map[string]any{
		"user_id": 3,
		"role":    "tester",
	}, aliceToken)

	matching := postJSON(t, server, "/api/v1/projects/1/test-cases", map[string]any{
		"title":        "CSV checkout case",
		"precondition": "Cart contains export item",
		"priority":     "P0",
		"case_type":    "functional",
		"assignee_id":  3,
		"steps": []map[string]any{
			{"action": "Pay", "expected_result": "Order succeeds"},
		},
	}, bobToken)
	matchingID := int(matching["test_case"].(map[string]any)["id"].(float64))
	postJSON(t, server, "/api/v1/test-cases/"+itoa(matchingID)+"/submit-review", nil, bobToken)
	postJSON(t, server, "/api/v1/test-cases/"+itoa(matchingID)+"/review", map[string]any{
		"status": "approved",
	}, aliceToken)
	postJSON(t, server, "/api/v1/projects/1/test-cases", map[string]any{
		"title":       "CSV profile case",
		"priority":    "P2",
		"case_type":   "negative",
		"assignee_id": 3,
		"steps": []map[string]any{
			{"action": "Open profile", "expected_result": "Profile opens"},
		},
	}, bobToken)

	resp := request(t, server, http.MethodGet, "/api/v1/projects/1/test-cases/export.csv?status=approved&priority=P0&case_type=functional&assignee_id=3&q=cart", nil, aliceToken)
	assertCSVResponse(t, resp, "test-cases.csv")
	records := readCSVRecords(t, resp)
	assertCSVRows(t, records, []string{"ID", "Title", "Case Type", "Status", "Priority", "Assignee ID", "Created By", "Updated At"}, "CSV checkout case", "CSV profile case")
}

func TestCSVExportRequiresProjectMembership(t *testing.T) {
	server := app.NewTestServer()
	bobToken := login(t, server, "bob", "bob123")

	resp := request(t, server, http.MethodGet, "/api/v1/projects/1/tasks/export.csv", nil, bobToken)
	if resp.Code != http.StatusForbidden {
		t.Fatalf("export status = %d, want 403; body = %s", resp.Code, resp.Body.String())
	}
}

func TestDateSettingHTTPTaskDueLifecycleAndErrors(t *testing.T) {
	server := app.NewTestServer()
	aliceToken := login(t, server, "alice", "alice123")
	bobToken := login(t, server, "bob", "bob123")
	adminToken := login(t, server, "admin", "admin123")
	task := postJSON(t, server, "/api/v1/projects/1/tasks", map[string]any{
		"title": "date-setting api", "start_date": "2099-08-12", "due_date": "2099-08-20", "assignee_id": 2,
	}, aliceToken)["task"].(map[string]any)
	taskID := int64(task["id"].(float64))
	path := "/api/v1/date-settings/task/" + itoa(int(taskID)) + "/due_date"

	if resp := request(t, server, http.MethodGet, path, nil, ""); resp.Code != http.StatusUnauthorized {
		t.Fatalf("anonymous GET status = %d, want 401: %s", resp.Code, resp.Body.String())
	}
	fallback := getJSON(t, server, path, aliceToken)["date_setting"].(map[string]any)
	if fallback["version"] != float64(0) || fallback["end_at"] != "2099-08-20T00:00:00+08:00" || fallback["timezone"] != "Asia/Shanghai" {
		t.Fatalf("fallback = %#v, want legacy due/version 0/China timezone", fallback)
	}

	created := putDateSetting(t, server, path, map[string]any{"end_at": "2099-08-29T18:00", "version": 0}, aliceToken)
	if created["version"] != float64(1) || created["end_at"] != "2099-08-29T18:00:00+08:00" {
		t.Fatalf("created = %#v", created)
	}
	got := getJSON(t, server, path, aliceToken)["date_setting"].(map[string]any)
	if got["version"] != float64(1) || got["end_at"] != created["end_at"] {
		t.Fatalf("GET created = %#v, want %#v", got, created)
	}
	updated := putDateSetting(t, server, path, map[string]any{"end_at": "2099-08-30T18:30", "version": 1}, aliceToken)
	if updated["version"] != float64(2) {
		t.Fatalf("updated = %#v, want version 2", updated)
	}
	taskDetail := getJSON(t, server, "/api/v1/tasks/"+itoa(int(taskID)), aliceToken)["task"].(map[string]any)
	if taskDetail["due_date"] != "2099-08-30" {
		t.Fatalf("legacy due_date = %v, want 2099-08-30", taskDetail["due_date"])
	}

	assertDateSettingError(t, server, http.MethodPut, path, map[string]any{"end_at": "2099-09-01T18:00", "version": 1}, aliceToken, http.StatusConflict, "date_setting_conflict")
	putDateSetting(t, server, path, map[string]any{"start_at": "2099-09-02T09:00", "end_at": "2099-09-01T18:00", "version": 2}, aliceToken)
	past := putDateSetting(t, server, path, map[string]any{"remind_at": "2000-01-01T09:00", "version": 3}, aliceToken)
	if past["remind_at"] != "2000-01-01T09:00:00+08:00" {
		t.Fatalf("past reminder not preserved: %#v", past)
	}
	assertDateSettingError(t, server, http.MethodPut, path, map[string]any{"entity_type": "task", "entity_id": taskID + 1, "field_key": "due_date", "version": 2}, aliceToken, http.StatusBadRequest, "date_setting_invalid")
	assertDateSettingError(t, server, http.MethodPut, path, map[string]any{"unknown": true}, aliceToken, http.StatusBadRequest, "date_setting_invalid")
	assertDateSettingError(t, server, http.MethodPut, path, map[string]any{"version": 2}, bobToken, http.StatusForbidden, "forbidden")

	cleared := putDateSetting(t, server, path, map[string]any{"version": 4}, aliceToken)
	if cleared["version"] != float64(5) || cleared["start_at"] != "" || cleared["end_at"] != "" || cleared["remind_at"] != "" {
		t.Fatalf("cleared = %#v", cleared)
	}

	private := postJSON(t, server, "/api/v1/projects", map[string]any{"name": "date private", "code": "DATEPRIVATE"}, adminToken)
	privateID := int64(private["project"].(map[string]any)["id"].(float64))
	privateTask := postJSON(t, server, "/api/v1/projects/"+itoa(int(privateID))+"/tasks", map[string]any{"title": "private"}, adminToken)["task"].(map[string]any)
	privatePath := "/api/v1/date-settings/task/" + itoa(int(privateTask["id"].(float64))) + "/due_date"
	assertDateSettingError(t, server, http.MethodGet, privatePath, nil, aliceToken, http.StatusForbidden, "forbidden")
}

func TestDateSettingHTTPTaskCustomDateLifecycleAndRegistryValidation(t *testing.T) {
	server := app.NewTestServer()
	ownerToken := login(t, server, "alice", "alice123")
	postJSON(t, server, "/api/v1/projects/1/task-custom-fields", map[string]any{
		"field_id": "deadline", "title": "Deadline", "field_type": "date",
	}, ownerToken)
	postJSON(t, server, "/api/v1/projects/1/task-custom-fields", map[string]any{
		"field_id": "note", "title": "Note", "field_type": "text",
	}, ownerToken)
	created := postJSON(t, server, "/api/v1/projects/1/tasks", map[string]any{
		"title": "custom dated task", "assignee_id": 2,
		"date_settings": map[string]any{
			"custom:deadline": map[string]any{"end_at": "2099-10-09T18:00", "version": 0},
		},
	}, ownerToken)["task"].(map[string]any)
	if got := created["custom_fields"].(map[string]any)["deadline"]; got != "2099-10-09" {
		t.Fatalf("created custom_fields deadline = %#v", got)
	}
	taskID := itoa(int(created["id"].(float64)))
	path := "/api/v1/date-settings/task/" + taskID + "/custom:deadline"
	loaded := getJSON(t, server, path, ownerToken)["date_setting"].(map[string]any)
	if loaded["field_key"] != "custom:deadline" || loaded["end_at"] != "2099-10-09T18:00:00+08:00" || loaded["version"] != float64(1) {
		t.Fatalf("loaded custom setting = %#v", loaded)
	}
	updated := putDateSetting(t, server, path, map[string]any{"end_at": "2099-10-10T20:30", "version": 1}, ownerToken)
	if updated["version"] != float64(2) || updated["end_at"] != "2099-10-10T20:30:00+08:00" {
		t.Fatalf("updated custom setting = %#v", updated)
	}
	assertDateSettingError(t, server, http.MethodPut, path, map[string]any{"end_at": "2099-10-11T18:00", "version": 1}, ownerToken, http.StatusConflict, "date_setting_conflict")
	cleared := putDateSetting(t, server, path, map[string]any{"version": 2}, ownerToken)
	if cleared["version"] != float64(3) || cleared["end_at"] != "" {
		t.Fatalf("cleared custom setting = %#v", cleared)
	}
	clearedTask := getJSON(t, server, "/api/v1/tasks/"+taskID, ownerToken)["task"].(map[string]any)
	if _, exists := clearedTask["custom_fields"].(map[string]any)["deadline"]; exists {
		t.Fatalf("cleared task still contains custom_fields.deadline: %#v", clearedTask["custom_fields"])
	}
	for _, field := range []string{"custom:note", "custom:unknown", "custom:Bad"} {
		assertDateSettingError(t, server, http.MethodGet, "/api/v1/date-settings/task/"+taskID+"/"+field, nil, ownerToken, http.StatusBadRequest, "date_setting_invalid")
	}
}

func TestDateSettingHTTPPathValidationAndEmptyFallbacks(t *testing.T) {
	server := app.NewTestServer()
	token := login(t, server, "alice", "alice123")
	for _, test := range []struct {
		path   string
		status int
		code   string
	}{
		{"/api/v1/date-settings/task", http.StatusNotFound, "not found"},
		{"/api/v1/date-settings/task/not-an-id/due_date", http.StatusBadRequest, "date_setting_invalid"},
		{"/api/v1/date-settings/task/0/due_date", http.StatusBadRequest, "date_setting_invalid"},
		{"/api/v1/date-settings/task/1/due_date/extra", http.StatusNotFound, "not found"},
		{"/api/v1/date-settings/task%2Fhidden/1/due_date", http.StatusBadRequest, "date_setting_invalid"},
		{"/api/v1/date-settings/unknown/1/due_date", http.StatusBadRequest, "date_setting_invalid"},
		{"/api/v1/date-settings/task/1/unknown", http.StatusBadRequest, "date_setting_invalid"},
		{"/api/v1/date-settings/task/999999/due_date", http.StatusNotFound, "not found"},
	} {
		t.Run(test.path, func(t *testing.T) {
			assertDateSettingError(t, server, http.MethodGet, test.path, nil, token, test.status, test.code)
		})
	}
	if resp := request(t, server, http.MethodPost, "/api/v1/date-settings/task/1/due_date", map[string]any{}, token); resp.Code != http.StatusMethodNotAllowed {
		t.Fatalf("POST status = %d, want 405: %s", resp.Code, resp.Body.String())
	}

	version := postJSON(t, server, "/api/v1/projects/1/versions", map[string]any{"name": "empty fallback"}, token)["version"].(map[string]any)
	versionPath := "/api/v1/date-settings/project_version/" + itoa(int(version["id"].(float64))) + "/release_date"
	empty := getJSON(t, server, versionPath, token)["date_setting"].(map[string]any)
	if empty["version"] != float64(0) || empty["end_at"] != "" {
		t.Fatalf("empty project-version fallback = %#v", empty)
	}

	released := postJSON(t, server, "/api/v1/projects/1/versions", map[string]any{"name": "legacy release", "release_date": "2099-10-03"}, token)["version"].(map[string]any)
	releasedPath := "/api/v1/date-settings/project_version/" + itoa(int(released["id"].(float64))) + "/release_date"
	releasedFallback := getJSON(t, server, releasedPath, token)["date_setting"].(map[string]any)
	if releasedFallback["version"] != float64(0) || releasedFallback["end_at"] != "2099-10-03T00:00:00+08:00" {
		t.Fatalf("non-empty project-version fallback = %#v", releasedFallback)
	}

	task := postJSON(t, server, "/api/v1/projects/1/tasks", map[string]any{"title": "worklog fallback", "assignee_id": 2}, token)["task"].(map[string]any)
	workLog := postJSON(t, server, "/api/v1/tasks/"+itoa(int(task["id"].(float64)))+"/work-logs", map[string]any{"minutes": 30, "work_date": "2099-10-04"}, token)["work_log"].(map[string]any)
	workLogPath := "/api/v1/date-settings/worklog/" + itoa(int(workLog["id"].(float64))) + "/work_date"
	workLogFallback := getJSON(t, server, workLogPath, token)["date_setting"].(map[string]any)
	if workLogFallback["version"] != float64(0) || workLogFallback["start_at"] != "2099-10-04T00:00:00+08:00" || workLogFallback["end_at"] != workLogFallback["start_at"] {
		t.Fatalf("worklog fallback = %#v", workLogFallback)
	}
}

type failingDateStore struct {
	storepkg.Store
	err error
}

func (store failingDateStore) DateSettingOrLegacy(string, int64, string, domain.User) (domain.DateSetting, bool, error) {
	return domain.DateSetting{}, false, store.err
}

func TestDateSettingHTTPUnknownStoreErrorIsInternal(t *testing.T) {
	data := storepkg.NewMemoryStore()
	server := app.New(failingDateStore{Store: data, err: errors.New("database unavailable")}, auth.NewTokenService("local-test-secret"), "", nil, nil).Routes()
	token := login(t, server, "alice", "alice123")
	resp := request(t, server, http.MethodGet, "/api/v1/date-settings/task/1/due_date", nil, token)
	if resp.Code != http.StatusInternalServerError {
		t.Fatalf("status = %d: %s", resp.Code, resp.Body.String())
	}
	body := decodeObject(t, resp.Body.Bytes())
	if body["error"] != "internal_error" || body["message"] != "日期设置服务暂时不可用，请稍后重试" {
		t.Fatalf("body = %#v", body)
	}
}

func TestDateSettingPUTRejectsTrailingJSONValue(t *testing.T) {
	server := app.NewTestServer()
	token := login(t, server, "alice", "alice123")
	req := httptest.NewRequest(http.MethodPut, "/api/v1/date-settings/task/1/due_date", strings.NewReader(`{"version":0}{"version":0}`))
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Content-Type", "application/json")
	resp := httptest.NewRecorder()
	server.ServeHTTP(resp, req)
	if resp.Code != http.StatusBadRequest {
		t.Fatalf("status = %d: %s", resp.Code, resp.Body.String())
	}
	body := decodeObject(t, resp.Body.Bytes())
	if body["error"] != "date_setting_invalid" {
		t.Fatalf("body = %#v", body)
	}
}

func putDateSetting(t *testing.T, server http.Handler, path string, payload any, token string) map[string]any {
	t.Helper()
	resp := request(t, server, http.MethodPut, path, payload, token)
	if resp.Code != http.StatusOK {
		t.Fatalf("PUT %s status = %d: %s", path, resp.Code, resp.Body.String())
	}
	var body map[string]any
	if err := json.Unmarshal(resp.Body.Bytes(), &body); err != nil {
		t.Fatalf("decode PUT: %v", err)
	}
	return body["date_setting"].(map[string]any)
}

func assertDateSettingError(t *testing.T, server http.Handler, method, path string, payload any, token string, status int, code string) {
	t.Helper()
	resp := request(t, server, method, path, payload, token)
	if resp.Code != status {
		t.Fatalf("%s %s status = %d, want %d: %s", method, path, resp.Code, status, resp.Body.String())
	}
	var body map[string]any
	if err := json.Unmarshal(resp.Body.Bytes(), &body); err != nil {
		t.Fatalf("decode error response: %v", err)
	}
	if body["error"] != code {
		t.Fatalf("%s %s error = %v, want %q", method, path, body["error"], code)
	}
	if wantMessage, ok := map[string]string{
		"date_setting_invalid":  "日期设置不正确",
		"date_range_invalid":    "结束时间不能早于开始时间",
		"reminder_in_past":      "提醒时间必须晚于当前时间",
		"date_setting_conflict": "日期设置已被其他人修改，请刷新后重试",
		"forbidden":             "没有权限查看或修改此日期设置",
	}[code]; ok {
		message, ok := body["message"].(string)
		if !ok || message != wantMessage {
			t.Fatalf("%s %s message = %#v, want %q", method, path, body["message"], wantMessage)
		}
	}
}

func login(t *testing.T, server http.Handler, username string, password string) string {
	t.Helper()
	body := postJSON(t, server, "/api/v1/auth/login", map[string]string{
		"username": username,
		"password": password,
	}, "")
	token, ok := body["token"].(string)
	if !ok || token == "" {
		t.Fatalf("login token = %v, want non-empty string", body["token"])
	}
	return token
}

func TestDashboardProjectContextIsolatesProjectData(t *testing.T) {
	server := app.NewTestServer()
	adminToken := login(t, server, "admin", "admin123")
	aliceToken := login(t, server, "alice", "alice123")

	firstTask := postJSON(t, server, "/api/v1/projects/1/tasks", map[string]any{
		"title":       "Project one dashboard task",
		"priority":    "P1",
		"assignee_id": 2,
	}, adminToken)
	firstTaskID := int(firstTask["task"].(map[string]any)["id"].(float64))

	secondProject := postJSON(t, server, "/api/v1/projects", map[string]any{
		"name":        "Project two dashboard isolation",
		"code":        "P2ISO",
		"description": "Second project for dashboard filtering",
	}, adminToken)
	secondProjectID := int(secondProject["project"].(map[string]any)["id"].(float64))
	postJSON(t, server, "/api/v1/projects/"+itoa(secondProjectID)+"/members", map[string]any{
		"user_id": 2,
		"role":    "developer",
	}, adminToken)
	secondTask := postJSON(t, server, "/api/v1/projects/"+itoa(secondProjectID)+"/tasks", map[string]any{
		"title":       "Project two dashboard task",
		"priority":    "P1",
		"assignee_id": 2,
	}, adminToken)
	secondTaskID := int(secondTask["task"].(map[string]any)["id"].(float64))

	dashboard := getJSON(t, server, "/api/v1/dashboard/my-work?project_id=1", aliceToken)
	projects := dashboard["projects"].([]any)
	if len(projects) != 1 {
		t.Fatalf("dashboard projects = %v, want only selected project", projects)
	}
	assertNumber(t, projects[0].(map[string]any)["id"], 1)
	for _, item := range dashboard["tasks"].([]any) {
		assertNumber(t, item.(map[string]any)["project_id"], 1)
	}
	for _, item := range dashboard["activity_logs"].([]any) {
		assertNumber(t, item.(map[string]any)["project_id"], 1)
	}
	notifications := dashboard["notifications"].([]any)
	if len(notifications) != 1 {
		t.Fatalf("dashboard notifications = %v, want only selected-project notification", notifications)
	}
	assertNumber(t, notifications[0].(map[string]any)["target_id"], firstTaskID)
	if firstTaskID == secondTaskID {
		t.Fatalf("test setup produced duplicate task ids")
	}

	privateProject := postJSON(t, server, "/api/v1/projects", map[string]any{
		"name":        "Private dashboard isolation",
		"code":        "PRIVATEISO",
		"description": "Not visible to Alice",
	}, adminToken)
	privateProjectID := int(privateProject["project"].(map[string]any)["id"].(float64))
	forbidden := request(t, server, http.MethodGet, "/api/v1/dashboard/my-work?project_id="+itoa(privateProjectID), nil, aliceToken)
	if forbidden.Code != http.StatusForbidden {
		t.Fatalf("hidden project dashboard status = %d, want 403; body = %s", forbidden.Code, forbidden.Body.String())
	}
}

func postJSON(t *testing.T, server http.Handler, path string, payload any, token string) map[string]any {
	t.Helper()
	resp := request(t, server, http.MethodPost, path, payload, token)
	if resp.Code < 200 || resp.Code >= 300 {
		t.Fatalf("POST %s status = %d, body = %s", path, resp.Code, resp.Body.String())
	}
	return decodeObject(t, resp.Body.Bytes())
}

func getJSON(t *testing.T, server http.Handler, path string, token string) map[string]any {
	t.Helper()
	resp := request(t, server, http.MethodGet, path, nil, token)
	if resp.Code < 200 || resp.Code >= 300 {
		t.Fatalf("GET %s status = %d, body = %s", path, resp.Code, resp.Body.String())
	}
	return decodeObject(t, resp.Body.Bytes())
}

func patchJSON(t *testing.T, server http.Handler, path string, payload any, token string) map[string]any {
	t.Helper()
	resp := request(t, server, http.MethodPatch, path, payload, token)
	if resp.Code < 200 || resp.Code >= 300 {
		t.Fatalf("PATCH %s status = %d, body = %s", path, resp.Code, resp.Body.String())
	}
	return decodeObject(t, resp.Body.Bytes())
}

func deleteJSON(t *testing.T, server http.Handler, path string, token string) map[string]any {
	t.Helper()
	resp := request(t, server, http.MethodDelete, path, nil, token)
	if resp.Code < 200 || resp.Code >= 300 {
		t.Fatalf("DELETE %s status = %d, body = %s", path, resp.Code, resp.Body.String())
	}
	return decodeObject(t, resp.Body.Bytes())
}

func request(t *testing.T, server http.Handler, method string, path string, payload any, token string) *httptest.ResponseRecorder {
	t.Helper()
	var body bytes.Buffer
	if payload != nil {
		if err := json.NewEncoder(&body).Encode(payload); err != nil {
			t.Fatalf("encode request: %v", err)
		}
	}
	req := httptest.NewRequest(method, path, &body)
	req.Header.Set("Content-Type", "application/json")
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	resp := httptest.NewRecorder()
	server.ServeHTTP(resp, req)
	return resp
}

func uploadAttachment(t *testing.T, server http.Handler, path string, filename string, contentType string, content string, token string) map[string]any {
	t.Helper()
	resp := multipartRequest(t, server, path, filename, contentType, content, token)
	if resp.Code < 200 || resp.Code >= 300 {
		t.Fatalf("UPLOAD %s status = %d, body = %s", path, resp.Code, resp.Body.String())
	}
	return decodeObject(t, resp.Body.Bytes())
}

func multipartRequest(t *testing.T, server http.Handler, path string, filename string, contentType string, content string, token string) *httptest.ResponseRecorder {
	t.Helper()
	var body bytes.Buffer
	writer := multipart.NewWriter(&body)
	header := make(textproto.MIMEHeader)
	header.Set("Content-Disposition", `form-data; name="file"; filename="`+filename+`"`)
	header.Set("Content-Type", contentType)
	part, err := writer.CreatePart(header)
	if err != nil {
		t.Fatalf("create multipart part: %v", err)
	}
	if _, err := part.Write([]byte(content)); err != nil {
		t.Fatalf("write multipart part: %v", err)
	}
	if err := writer.Close(); err != nil {
		t.Fatalf("close multipart writer: %v", err)
	}
	req := httptest.NewRequest(http.MethodPost, path, &body)
	req.Header.Set("Content-Type", writer.FormDataContentType())
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	resp := httptest.NewRecorder()
	server.ServeHTTP(resp, req)
	return resp
}

type multipartCommentAttachment struct {
	filename    string
	contentType string
	content     string
}

func multipartCommentRequest(t *testing.T, server http.Handler, path string, content string, attachments []multipartCommentAttachment, token string) *httptest.ResponseRecorder {
	t.Helper()
	var body bytes.Buffer
	writer := multipart.NewWriter(&body)
	if content != "" {
		if err := writer.WriteField("content", content); err != nil {
			t.Fatalf("write multipart comment content: %v", err)
		}
	}
	for _, attachment := range attachments {
		header := make(textproto.MIMEHeader)
		header.Set("Content-Disposition", `form-data; name="attachments"; filename="`+attachment.filename+`"`)
		header.Set("Content-Type", attachment.contentType)
		part, err := writer.CreatePart(header)
		if err != nil {
			t.Fatalf("create multipart comment attachment: %v", err)
		}
		if _, err := part.Write([]byte(attachment.content)); err != nil {
			t.Fatalf("write multipart comment attachment: %v", err)
		}
	}
	if err := writer.Close(); err != nil {
		t.Fatalf("close multipart comment writer: %v", err)
	}
	req := httptest.NewRequest(http.MethodPost, path, &body)
	req.Header.Set("Content-Type", writer.FormDataContentType())
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	resp := httptest.NewRecorder()
	server.ServeHTTP(resp, req)
	return resp
}

func assertCSVResponse(t *testing.T, resp *httptest.ResponseRecorder, filename string) {
	t.Helper()
	if resp.Code != http.StatusOK {
		t.Fatalf("CSV status = %d, body = %s", resp.Code, resp.Body.String())
	}
	if contentType := resp.Header().Get("Content-Type"); !strings.Contains(contentType, "text/csv") {
		t.Fatalf("Content-Type = %q, want text/csv", contentType)
	}
	if disposition := resp.Header().Get("Content-Disposition"); !strings.Contains(disposition, filename) {
		t.Fatalf("Content-Disposition = %q, want filename %q", disposition, filename)
	}
}

func readCSVRecords(t *testing.T, resp *httptest.ResponseRecorder) [][]string {
	t.Helper()
	raw := strings.TrimPrefix(resp.Body.String(), "\ufeff")
	reader := csv.NewReader(strings.NewReader(raw))
	reader.FieldsPerRecord = -1
	records, err := reader.ReadAll()
	if err != nil {
		t.Fatalf("read csv: %v\n%s", err, raw)
	}
	return records
}

func assertCSVRows(t *testing.T, records [][]string, header []string, included string, excluded string) {
	t.Helper()
	if len(records) != 2 {
		t.Fatalf("csv records = %v, want header and one data row", records)
	}
	if strings.Join(records[0], "|") != strings.Join(header, "|") {
		t.Fatalf("csv header = %v, want %v", records[0], header)
	}
	csvText := strings.Join(records[1], "|")
	if !strings.Contains(csvText, included) {
		t.Fatalf("csv row = %v, want to include %q", records[1], included)
	}
	if strings.Contains(csvText, excluded) {
		t.Fatalf("csv row = %v, want to exclude %q", records[1], excluded)
	}
}

func flattenCSV(records [][]string) []string {
	values := make([]string, 0)
	for _, row := range records {
		values = append(values, row...)
	}
	return values
}

func decodeObject(t *testing.T, raw []byte) map[string]any {
	t.Helper()
	var body map[string]any
	if err := json.Unmarshal(raw, &body); err != nil {
		t.Fatalf("decode JSON %q: %v", string(raw), err)
	}
	return body
}

func writeTestJSON(t *testing.T, w http.ResponseWriter, status int, value any) {
	t.Helper()
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	if err := json.NewEncoder(w).Encode(value); err != nil {
		t.Fatalf("encode test JSON: %v", err)
	}
}

func assertNumber(t *testing.T, actual any, want int) {
	t.Helper()
	value, ok := actual.(float64)
	if !ok {
		t.Fatalf("number = %T(%v), want %d", actual, actual, want)
	}
	if int(value) != want {
		t.Fatalf("number = %v, want %d", actual, want)
	}
}

func assertOnlyItemID(t *testing.T, items []any, wantID int) {
	t.Helper()
	if len(items) != 1 {
		t.Fatalf("items = %v, want one item with id %d", items, wantID)
	}
	item := items[0].(map[string]any)
	assertNumber(t, item["id"], wantID)
}

func assertSearchResult(t *testing.T, results []any, targetType string, id int) {
	t.Helper()
	for _, item := range results {
		result := item.(map[string]any)
		if result["type"] == targetType {
			value, ok := result["id"].(float64)
			if ok && int(value) == id {
				return
			}
		}
	}
	t.Fatalf("search result type=%s id=%d not found in %v", targetType, id, results)
}

func assertNoSearchResult(t *testing.T, results []any, targetType string, id int) {
	t.Helper()
	for _, item := range results {
		result := item.(map[string]any)
		value, ok := result["id"].(float64)
		if result["type"] == targetType && ok && int(value) == id {
			t.Fatalf("unexpected search result type=%s id=%d in %v", targetType, id, results)
		}
	}
}

func assertProjectVisible(t *testing.T, projects []any, projectID int, name string) {
	t.Helper()
	for _, item := range projects {
		project := item.(map[string]any)
		value, ok := project["id"].(float64)
		if ok && int(value) == projectID && project["name"] == name {
			return
		}
	}
	t.Fatalf("project id=%d name=%q not found in %v", projectID, name, projects)
}

func assertWorkLogUserMinutes(t *testing.T, summaries []any, userID int, minutes int) {
	t.Helper()
	for _, item := range summaries {
		summary := item.(map[string]any)
		if int(summary["user_id"].(float64)) == userID {
			assertNumber(t, summary["minutes"], minutes)
			return
		}
	}
	t.Fatalf("work log summary for user %d not found in %v", userID, summaries)
}

func assertBoardColumn(t *testing.T, columns []any, status string, wantIDs ...int) {
	t.Helper()
	for _, item := range columns {
		column := item.(map[string]any)
		if column["status"] != status {
			continue
		}
		tasks := column["tasks"].([]any)
		if len(tasks) != len(wantIDs) {
			t.Fatalf("board column %s tasks = %v, want ids %v", status, tasks, wantIDs)
		}
		for index, wantID := range wantIDs {
			task := tasks[index].(map[string]any)
			assertNumber(t, task["id"], wantID)
		}
		return
	}
	t.Fatalf("board column %s not found in %v", status, columns)
}

func assertReportSection(t *testing.T, sections []any, key string, itemKey string, wantCount int) {
	t.Helper()
	for _, item := range sections {
		section := item.(map[string]any)
		if section["key"] != key {
			continue
		}
		rows := section["items"].([]any)
		for _, rowItem := range rows {
			row := rowItem.(map[string]any)
			if row["key"] == itemKey {
				assertNumber(t, row["count"], wantCount)
				return
			}
		}
		t.Fatalf("report section %s missing item %s in %v", key, itemKey, rows)
	}
	t.Fatalf("report section %s not found in %v", key, sections)
}

func assertActivityLog(t *testing.T, logs []any, targetType string, targetID int, action string) {
	t.Helper()
	for _, item := range logs {
		log := item.(map[string]any)
		if log["target_type"] != targetType || log["action"] != action {
			continue
		}
		if int(log["target_id"].(float64)) == targetID {
			return
		}
	}
	t.Fatalf("activity log target=%s id=%d action=%s not found in %v", targetType, targetID, action, logs)
}

func assertNotification(t *testing.T, notifications []any, targetType string, titlePart string, receiverID int) {
	t.Helper()
	for _, item := range notifications {
		notification := item.(map[string]any)
		if notification["target_type"] != targetType {
			continue
		}
		if int(notification["receiver_id"].(float64)) != receiverID {
			continue
		}
		title, _ := notification["title"].(string)
		content, _ := notification["content"].(string)
		if strings.Contains(title, titlePart) || strings.Contains(content, titlePart) {
			return
		}
	}
	t.Fatalf("notification target=%s titlePart=%q not found in %v", targetType, titlePart, notifications)
}

func assertComment(t *testing.T, comment map[string]any, targetType string, targetID int, authorID int, contentPart string) {
	t.Helper()
	if comment["target_type"] != targetType {
		t.Fatalf("comment target_type = %v, want %s", comment["target_type"], targetType)
	}
	assertNumber(t, comment["target_id"], targetID)
	assertNumber(t, comment["author_id"], authorID)
	content, _ := comment["content"].(string)
	if !strings.Contains(content, contentPart) {
		t.Fatalf("comment content = %q, want to contain %q", content, contentPart)
	}
}

func assertDetailHasComment(t *testing.T, comments []any, contentPart string) {
	t.Helper()
	for _, item := range comments {
		comment := item.(map[string]any)
		content, _ := comment["content"].(string)
		if strings.Contains(content, contentPart) {
			return
		}
	}
	t.Fatalf("comment containing %q not found in %v", contentPart, comments)
}

func assertAttachment(t *testing.T, attachment map[string]any, targetType string, targetID int, uploaderID int, fileName string) {
	t.Helper()
	if attachment["target_type"] != targetType {
		t.Fatalf("attachment target_type = %v, want %s", attachment["target_type"], targetType)
	}
	assertNumber(t, attachment["target_id"], targetID)
	assertNumber(t, attachment["uploaded_by"], uploaderID)
	if attachment["file_name"] != fileName {
		t.Fatalf("attachment file_name = %v, want %s", attachment["file_name"], fileName)
	}
}

func assertDetailHasAttachment(t *testing.T, attachments []any, fileName string) {
	t.Helper()
	for _, item := range attachments {
		attachment := item.(map[string]any)
		if attachment["file_name"] == fileName {
			return
		}
	}
	t.Fatalf("attachment %q not found in %v", fileName, attachments)
}

func assertBugFixedFields(t *testing.T, bug map[string]any, bugType string, reproducible bool, platforms []string) {
	t.Helper()
	if bug["type"] != bugType {
		t.Fatalf("bug type = %v, want %q", bug["type"], bugType)
	}
	if bug["is_reproducible"] != reproducible {
		t.Fatalf("bug is_reproducible = %v, want %v", bug["is_reproducible"], reproducible)
	}
	items, ok := bug["platforms"].([]any)
	if !ok || len(items) != len(platforms) {
		t.Fatalf("bug platforms = %#v, want %v", bug["platforms"], platforms)
	}
	for index, want := range platforms {
		if items[index] != want {
			t.Fatalf("bug platforms = %v, want %v", items, platforms)
		}
	}
}

func itoa(value int) string {
	if value == 0 {
		return "0"
	}
	var digits [20]byte
	index := len(digits)
	for value > 0 {
		index--
		digits[index] = byte('0' + value%10)
		value /= 10
	}
	return string(digits[index:])
}

func TestMyWorkDashboardReturnsAllAssignedTasks(t *testing.T) {
	server := app.NewTestServer()
	token := login(t, server, "bob", "bob123")
	creator := login(t, server, "alice", "alice123")
	postJSON(t, server, "/api/v1/projects/1/members", map[string]any{"user_id": 3, "role": "tester"}, creator)
	before := getJSON(t, server, "/api/v1/dashboard/my-work", token)
	initial := len(before["tasks"].([]any))
	for i := 0; i < 23; i++ {
		postJSON(t, server, "/api/v1/projects/1/tasks", map[string]any{
			"title": "Inbox task " + itoa(i), "type": "development", "priority": "P2", "assignee_id": 3,
		}, creator)
	}
	after := getJSON(t, server, "/api/v1/dashboard/my-work", token)
	if got := len(after["tasks"].([]any)); got != initial+23 {
		t.Fatalf("dashboard returned %d tasks, want %d without truncation", got, initial+23)
	}
	assertNumber(t, after["assigned_task_count"], initial+23)
}
