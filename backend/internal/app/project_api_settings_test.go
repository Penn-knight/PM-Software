package app_test

import (
	"errors"
	"net/http"
	"strings"
	"testing"

	"project-management-system/backend/internal/app"
	"project-management-system/backend/internal/auth"
	"project-management-system/backend/internal/domain"
	"project-management-system/backend/internal/store"
)

type apiSettingsPageStore struct {
	store.Store
	err   error
	reads int
}

func (s *apiSettingsPageStore) ReadProjectAPISettingsPage(projectID, actorID int64) (store.ProjectAPISettingsPage, error) {
	s.reads++
	return store.ProjectAPISettingsPage{
		Values:     map[string]string{"ai_name": "模型", "ai_key": "sealed-fixture"},
		TaskLists:  []domain.TaskList{{ID: 1, Name: "目录"}, {ID: 2, ParentID: 1, Name: "清单"}},
		Submitters: []domain.User{{ID: actorID, Username: "owner"}},
	}, s.err
}

func TestProjectAPISettingsReadProjection(t *testing.T) {
	data := &apiSettingsPageStore{Store: store.NewMemoryStore()}
	server := app.New(data, auth.NewTokenService("fixture-secret"), "", nil, nil).Routes()
	path := "/api/v1/projects/1/api-settings"
	owner := login(t, server, "alice", "alice123")
	member := login(t, server, "bob", "bob123")
	resp := request(t, server, "GET", path, nil, member)
	assertProjectFieldStatus(t, resp, http.StatusForbidden)
	if data.reads != 0 {
		t.Fatal("queried settings before checking management access")
	}
	resp = request(t, server, "GET", path, nil, owner)
	assertProjectFieldStatus(t, resp, http.StatusOK)
	body := resp.Body.String()
	if data.reads != 1 || strings.Contains(body, "sealed-fixture") || !strings.Contains(body, `"ai_key":true`) ||
		!strings.Contains(body, "目录 / 清单") || !strings.Contains(body, `"name":"owner"`) {
		t.Fatal("projection failed to preserve the public settings and option representation")
	}
	data.err = store.ErrUnauthorized
	resp = request(t, server, "GET", path, nil, owner)
	assertProjectFieldStatus(t, resp, http.StatusForbidden)
	data.err = errors.New("projection unavailable")
	resp = request(t, server, "GET", path, nil, owner)
	assertProjectFieldStatus(t, resp, http.StatusOK)
	resp = request(t, server, "PATCH", path, map[string]string{"ai_name": "saved"}, owner)
	assertProjectFieldStatus(t, resp, http.StatusOK)
	if data.reads != 3 || !strings.Contains(resp.Body.String(), `"ai_name":"saved"`) {
		t.Fatal("PATCH must read the confirmed write")
	}
}

func TestGroupPlatformSettingsCanCoexistAndKeepSecretsWriteOnly(t *testing.T) {
	data := store.NewMemoryStore()
	server := app.New(data, auth.NewTokenService("group-settings-fixture"), "", nil, nil).Routes()
	owner := login(t, server, "alice", "alice123")
	path := "/api/v1/projects/1/api-settings"
	fields := map[string]string{
		"intake_channel": "wecom_bot", "wecom_bot_id": "wecom-id",
		"fs_enabled": "1", "fs_transport": "long_connection", "fs_app_id": "cli-feishu", "fs_app_secret": "feishu-private-credential",
		"fs_verification_token": "feishu-private-validation", "fs_encrypt_key": "feishu-private-encryption",
		"fs_room_id": "feishu-group", "fs_sender_id": "ou-alice", "fs_submitter_id": "2",
		"dt_enabled": "1", "dt_app_id": "ding-app", "dt_app_secret": "ding-private-credential",
		"dt_room_id": "ding-group", "dt_sender_id": "staff", "dt_submitter_id": "2",
		"task_list_id": "choose", "bug_list_id": "choose", "fs_task_list_id": "choose",
		"fs_bug_list_id": "choose", "dt_task_list_id": "choose", "dt_bug_list_id": "choose",
	}
	res := request(t, server, "PATCH", path, fields, owner)
	assertProjectFieldStatus(t, res, http.StatusOK)
	page := getJSON(t, server, path, owner)
	public, configured := page["fields"].(map[string]any), page["configured"].(map[string]any)
	for _, key := range []string{"fs_app_secret", "fs_verification_token", "fs_encrypt_key", "dt_app_secret"} {
		if configured[key] != true || public[key] != nil || strings.Contains(res.Body.String(), fields[key]) {
			t.Fatalf("%s must be write-only", key)
		}
	}
	for _, key := range []string{"intake_channel", "fs_enabled", "fs_transport", "fs_room_id", "dt_enabled", "dt_room_id",
		"task_list_id", "bug_list_id", "fs_task_list_id", "fs_bug_list_id", "dt_task_list_id", "dt_bug_list_id"} {
		if public[key] != fields[key] {
			t.Fatalf("missing independent platform field %s", key)
		}
	}
	for _, bad := range []map[string]string{{"fs_transport": "unknown"}, {"dt_enabled": "2"}, {"fs_submitter_id": "999999"}, {"fs_submitter_id": "choose"}, {"dt_task_list_id": "999999"}, {"fs_ai_key": "invalid"}} {
		assertProjectFieldStatus(t, request(t, server, "PATCH", path, bad, owner), http.StatusBadRequest)
	}
}

func TestProjectAPISettingsPermissionsAndSecrets(t *testing.T) {
	data := store.NewMemoryStore()
	server := app.New(data, auth.NewTokenService("fixture-secret"), "", nil, nil).Routes()
	path := "/api/v1/projects/1/api-settings"
	owner := login(t, server, "alice", "alice123")
	admin := login(t, server, "admin", "admin123")
	member := login(t, server, "bob", "bob123")
	postJSON(t, server, "/api/v1/projects/1/members", map[string]any{"user_id": 3, "role": "tester"}, owner)
	for _, method := range []string{"GET", "PATCH"} {
		resp := request(t, server, method, path, map[string]string{"ai_name": "普通成员"}, member)
		assertProjectFieldStatus(t, resp, http.StatusForbidden)
	}
	input := map[string]string{"ai_name": "测试模型", "ai_key": "private-fixture-key"}
	for _, platform := range []string{"wecom", "dingtalk", "feishu", "wechat"} {
		input[platform] = "https://example.invalid/" + platform + "/private-fixture-token"
	}
	resp := request(t, server, "PATCH", path, input, owner)
	assertProjectFieldStatus(t, resp, http.StatusOK)
	if strings.Contains(resp.Body.String(), "private-fixture") {
		t.Fatal("secret was returned to client")
	}
	values, err := data.ProjectAPISettings(1)
	if err != nil || len(values) != 6 {
		t.Fatal("incomplete saved configuration")
	}
	for key, value := range values {
		if key != "ai_name" && (value == "" || strings.Contains(value, "private-fixture")) {
			t.Fatalf("secret not sealed for %s", key)
		}
	}
	resp = request(t, server, "PATCH", path, map[string]string{"ai_key": "", "wechat": "invalid"}, admin)
	assertProjectFieldStatus(t, resp, http.StatusBadRequest)
	resp = request(t, server, "PATCH", path, map[string]string{"feishu": ""}, admin)
	assertProjectFieldStatus(t, resp, http.StatusOK)
	settings := getJSON(t, server, path, owner)
	configured := settings["configured"].(map[string]any)
	if settings["ai_name"] != "测试模型" || configured["feishu"] != false || configured["ai_key"] != true || configured["wechat"] != true {
		t.Fatal("partial update damaged unrelated settings")
	}

	intake := map[string]string{
		"intake_channel": "wechat_gateway", "gateway_url": "https://gateway.example.invalid/service",
		"gateway_token": "secret-gateway-fixture", "room_id": "qa-room", "sender_id": "wx-alice",
		"submitter_id": "3", "wake_mode": "keyword", "wake_word": "项目助手", "submit_mode": "auto",
		"ai_provider": "本地网关", "ai_model": "model-a", "ai_base_url": "https://ai.example.invalid/v1",
	}
	resp = request(t, server, "PATCH", path, intake, owner)
	assertProjectFieldStatus(t, resp, http.StatusOK)
	resp = request(t, server, "PATCH", path, map[string]string{"task_list_id": "9999999", "sender_id": "wrong"}, admin)
	assertProjectFieldStatus(t, resp, http.StatusBadRequest)
	resp = request(t, server, "PATCH", path, map[string]string{"submitter_id": "9999999"}, owner)
	assertProjectFieldStatus(t, resp, http.StatusBadRequest)
	resp = request(t, server, "PATCH", path, map[string]string{"intake_channel": "unknown"}, owner)
	assertProjectFieldStatus(t, resp, http.StatusBadRequest)
	settings = getJSON(t, server, path, admin)
	fields := settings["fields"].(map[string]any)
	if fields["sender_id"] != "wx-alice" || fields["wake_word"] != "项目助手" || fields["gateway_token"] != nil || settings["configured"].(map[string]any)["gateway_token"] != true {
		t.Fatal("intake settings not isolated from secrets or failed update")
	}
	values, err = data.ProjectAPISettings(1)
	if err != nil || values["gateway_token"] == "" || values["gateway_token"] == intake["gateway_token"] {
		t.Fatal("gateway token not encrypted")
	}
}
