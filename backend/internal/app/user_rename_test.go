package app_test

import (
	"net/http"
	"testing"

	"project-management-system/backend/internal/app"
	"project-management-system/backend/internal/auth"
)

func TestAdministratorCanRenameOwnAccountAndKeepSession(t *testing.T) {
	s := app.NewTestServer()
	token := login(t, s, "admin", "admin123")
	input := map[string]any{
		"username": " ADMIN ", "display_name": "管理员", "email": "admin@example.local", "company_role": "admin",
	}
	unchanged := patchJSON(t, s, "/api/v1/users/1", input, token)
	if unchanged["token"] != nil || unchanged["user"].(map[string]any)["username"] != "admin" {
		t.Fatal("keeping the same login name should preserve the current token")
	}
	input["username"] = "alice"
	conflict := request(t, s, http.MethodPatch, "/api/v1/users/1", input, token)
	errorBody := decodeObject(t, conflict.Body.Bytes())
	if conflict.Code != http.StatusConflict || errorBody["code"] != "username_taken" || errorBody["error"] != "该用户名已被使用，请更换用户名" {
		t.Fatalf("unexpected username conflict: %d %v", conflict.Code, errorBody)
	}
	// A deleted account releases its name; it must never become the account behind this session.
	deleteJSON(t, s, "/api/v1/users/3", token)
	input["username"] = " BOB "
	renamed := patchJSON(t, s, "/api/v1/users/1", input, token)
	newToken, ok := renamed["token"].(string)
	if !ok || renamed["user"].(map[string]any)["username"] != "bob" {
		t.Fatal("renaming self must return the updated username and replacement token")
	}
	signer := auth.NewTokenService("local-test-secret")
	before, err := signer.Verify(token)
	if err != nil {
		t.Fatal(err)
	}
	after, err := signer.Verify(newToken)
	if err != nil || after.UserID != before.UserID || after.Username != "bob" || after.SessionID != before.SessionID ||
		after.ExpiresAt != before.ExpiresAt || after.AbsoluteExpiry != before.AbsoluteExpiry {
		t.Fatal("renaming self changed the session identity or expiration", err)
	}
	me := getJSON(t, s, "/api/v1/auth/me", newToken)["user"].(map[string]any)
	if me["id"] != float64(1) || me["username"] != "bob" {
		t.Fatalf("replacement token resolved to wrong user: %v", me)
	}
	assertProjectFieldStatus(t, request(t, s, http.MethodGet, "/api/v1/auth/me", nil, token), http.StatusUnauthorized)
	assertProjectFieldStatus(t, request(t, s, http.MethodPost, "/api/v1/auth/login", map[string]any{"username": "bob", "password": "bob123"}, ""), http.StatusUnauthorized)
	login(t, s, "bob", "admin123")

	input["username"], input["company_role"] = "alice-renamed", "member"
	other := patchJSON(t, s, "/api/v1/users/2", input, newToken)
	if other["token"] != nil {
		t.Fatal("editing another user's account must not issue their token")
	}
}
