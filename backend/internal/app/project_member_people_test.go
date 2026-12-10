package app_test

import (
	"errors"
	"net/http"
	"testing"

	"project-management-system/backend/internal/app"
	"project-management-system/backend/internal/auth"
	"project-management-system/backend/internal/store"
)

type unavailableDirectory struct{ store.Store }

func (*unavailableDirectory) ProjectMemberDirectory([]int64) (store.ProjectMemberDirectory, error) {
	return store.ProjectMemberDirectory{}, errors.New("unavailable")
}

func TestDirectoryFailureDoesNotReturnEmptyMemberPhotos(t *testing.T) {
	s := app.New(&unavailableDirectory{Store: store.NewMemoryStore()}, auth.NewTokenService("test"), "", nil, nil).Routes()
	viewer := login(t, s, "alice", "alice123")
	for _, path := range []string{"/api/v1/projects", "/api/v1/projects/1/members"} {
		assertProjectFieldStatus(t, request(t, s, http.MethodGet, path, nil, viewer), http.StatusServiceUnavailable)
	}
}

func TestOrdinaryMemberSeesCurrentSharedAvatars(t *testing.T) {
	s := app.NewTestServer()
	owner := login(t, s, "alice", "alice123")
	viewer := login(t, s, "bob", "bob123")
	admin := login(t, s, "admin", "admin123")
	postJSON(t, s, "/api/v1/projects/1/members", map[string]any{"user_id": 3, "role": "developer"}, owner)
	postJSON(t, s, "/api/v1/users", map[string]any{
		"username": "outside", "display_name": "其他项目成员", "email": "outside@example.local", "password": "outside123",
	}, admin)
	outsider := login(t, s, "outside", "outside123")
	const outsiderAvatar = "data:image/png;base64,b3V0c2lkZQ=="
	patchJSON(t, s, "/api/v1/auth/me/avatar", map[string]any{"avatar_url": outsiderAvatar}, outsider)
	assertProjectFieldStatus(t, request(t, s, http.MethodGet, "/api/v1/projects/1/members", nil, outsider), http.StatusForbidden)
	assertProjectFieldStatus(t, request(t, s, http.MethodGet, "/api/v1/projects/9999/members", nil, admin), http.StatusNotFound)
	assertProjectFieldStatus(t, request(t, s, http.MethodGet, "/api/v1/users", nil, viewer), http.StatusForbidden)
	for _, avatar := range []string{"data:image/png;base64,Zmlyc3Q=", "data:image/jpeg;base64,c2Vjb25k", ""} {
		patchJSON(t, s, "/api/v1/auth/me/avatar", map[string]any{"avatar_url": avatar}, owner)
		directory := getJSON(t, s, "/api/v1/projects/1/members", viewer)
		found := false
		for _, v := range directory["users"].([]any) {
			person := v.(map[string]any)
			if person["username"] == "outside" || person["avatar_url"] == outsiderAvatar {
				t.Fatal("outside account leaked into project directory")
			}
			if person["username"] == "alice" {
				found = true
				if person["avatar_url"] != avatar {
					t.Fatal("project member did not receive the saved avatar")
				}
			}
		}
		if !found {
			t.Fatal("project owner is missing from member directory")
		}
	}
}

func TestProjectMemberPeopleWithoutEnterpriseDirectoryAccess(t *testing.T) {
	s := app.NewTestServer()
	owner := login(t, s, "alice", "alice123")
	member := login(t, s, "bob", "bob123")
	postJSON(t, s, "/api/v1/projects/1/members", map[string]any{"user_id": 3, "role": "developer"}, owner)
	assertProjectFieldStatus(t, request(t, s, http.MethodGet, "/api/v1/users", nil, member), http.StatusForbidden)
	result := getJSON(t, s, "/api/v1/projects/1/members", member)
	memberIDs := map[float64]bool{}
	for _, value := range result["members"].([]any) {
		memberIDs[value.(map[string]any)["user_id"].(float64)] = true
	}
	seen := map[float64]bool{}
	allowed := map[string]bool{"id": true, "username": true, "display_name": true, "avatar_url": true, "status": true, "company_role": true}
	for _, value := range result["users"].([]any) {
		person := value.(map[string]any)
		id := person["id"].(float64)
		if !memberIDs[id] || seen[id] {
			t.Fatalf("unexpected or duplicated person: %v", person)
		}
		seen[id] = true
		for key := range person {
			if !allowed[key] {
				t.Fatalf("private account field exposed: %s", key)
			}
		}
		if person["username"] == "" || person["status"] != "active" {
			t.Fatalf("missing identity: %v", person)
		}
	}
	if !seen[2] || !seen[3] {
		t.Fatalf("member must see owner and self: %v", seen)
	}
	assertProjectFieldStatus(t, request(t, s, http.MethodGet, "/api/v1/projects/9999/members", nil, member), http.StatusForbidden)
}
