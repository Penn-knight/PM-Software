package app_test

import (
	"net/http"
	"testing"

	"project-management-system/backend/internal/app"
)

func TestChangeOwnPassword(t *testing.T) {
	server := app.NewTestServer()
	const path = "/api/v1/auth/me/password"
	token := login(t, server, "alice", "alice123")
	if response := request(t, server, http.MethodPatch, path, nil, ""); response.Code != http.StatusUnauthorized {
		t.Fatalf("anonymous password change: %d", response.Code)
	}
	for _, tc := range []struct {
		old, next, code, message string
	}{
		{"wrong", "valid-next", "incorrect_old_password", "旧密码不正确"},
		{"wrong", "wrong", "incorrect_old_password", "旧密码不正确"},
		{"alice123", "alice123", "password_unchanged", "新密码不能与旧密码一样"},
		{"alice123", " alice123 ", "password_unchanged", "新密码不能与旧密码一样"},
		{"alice123", " ", "new_password_required", "请输入新密码"},
	} {
		response := request(t, server, http.MethodPatch, path, map[string]string{
			"old_password": tc.old, "new_password": tc.next,
		}, token)
		body := decodeObject(t, response.Body.Bytes())
		if response.Code != http.StatusBadRequest || body["code"] != tc.code || body["error"] != tc.message {
			t.Fatalf("expected 400 and %q, %q, got %d %s", tc.code, tc.message, response.Code, response.Body.String())
		}
	}
	malformed := request(t, server, http.MethodPatch, path, map[string]any{"old_password": 1}, token)
	errorBody := decodeObject(t, malformed.Body.Bytes())
	if malformed.Code != http.StatusBadRequest || errorBody["code"] != "invalid_password_request" || errorBody["error"] != "密码修改请求格式不正确" {
		t.Fatalf("unexpected invalid request response: %d %s", malformed.Code, malformed.Body.String())
	}
	changed := patchJSON(t, server, path, map[string]any{"old_password": "alice123", "new_password": "new-alice-pass"}, token)
	if changed["updated"] != true {
		t.Fatalf("missing change confirmation: %v", changed)
	}
	patchJSON(t, server, "/api/v1/auth/me/profile", map[string]any{"display_name": "Alice 更新"}, token)
	response := request(t, server, http.MethodPost, "/api/v1/auth/login", map[string]string{"username": "alice", "password": "alice123"}, "")
	if response.Code != http.StatusUnauthorized {
		t.Fatalf("old login still accepted: %d", response.Code)
	}
	login(t, server, "alice", "new-alice-pass")
	login(t, server, "bob", "bob123")
}
