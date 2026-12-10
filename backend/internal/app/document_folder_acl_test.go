package app_test

import (
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"testing"

	"project-management-system/backend/internal/app"
	"project-management-system/backend/internal/auth"
	"project-management-system/backend/internal/domain"
	"project-management-system/backend/internal/store"
)

func grantDocumentReader(t *testing.T, server http.Handler, path, owner string, userID int64) {
	t.Helper()
	result := request(t, server, http.MethodPatch, path+"/collaborators", map[string]any{"user_id": userID, "role": "reader"}, owner)
	if result.Code != 200 {
		t.Fatalf("grant reader %d on %s: %d %s", userID, path, result.Code, result.Body.String())
	}
}

func TestSameNamedPrivateFoldersAreResolvedForTheSignedInAccount(t *testing.T) {
	t.Setenv("UPLOAD_DIR", t.TempDir())
	db := store.NewMemoryStore()
	if _, err := db.AddProjectMember(store.AddProjectMemberInput{ProjectID: 1, UserID: 3, Role: domain.ProjectRoleDeveloper}); err != nil {
		t.Fatal(err)
	}
	server := app.New(db, auth.NewTokenService("private-folder-names"), "", nil, nil).Routes()
	alice, bob := login(t, server, "alice", "alice123"), login(t, server, "bob", "bob123")
	const base = "/api/v1/projects/1/documents"
	const root = "project/传奇-M"
	createFolder := func(token, path string, status int) {
		t.Helper()
		r := request(t, server, "POST", base+"/folders", map[string]string{"path": path, "description": "QA内部使用"}, token)
		if r.Code != status {
			t.Fatalf("create %q: %d %s", path, r.Code, r.Body.String())
		}
		if status == http.StatusConflict && !strings.Contains(r.Body.String(), "当前目录已有同名文件夹") {
			t.Fatal(r.Body.String())
		}
	}
	folders := func(token string) map[string]int64 {
		t.Helper()
		visible := map[string]int64{}
		for _, raw := range getJSON(t, server, base+"?library=1", token)["folders"].([]any) {
			f := raw.(map[string]any)
			path := f["path"].(string)
			if visible[path] != 0 {
				t.Fatalf("two visible folders share the same path: %q", path)
			}
			visible[path] = int64(f["id"].(float64))
		}
		return visible
	}
	for _, token := range []string{alice, bob} {
		createFolder(token, root, 201)
		createFolder(token, root+"/子目录", 201)
		createFolder(token, root, 409)
		createFolder(token, root+"/子目录", 409)
	}
	first, second := folders(alice), folders(bob)
	if len(first) != 2 || len(second) != 2 || first[root] == 0 || second[root] == 0 || first[root] == second[root] {
		t.Fatalf("expected separate private folders: %v %v", first, second)
	}
	// Invite the first creator to the second creator's folder. Both same-named
	// trees must still resolve to the intended resource on subsequent writes.
	members := base + "/folders/collaborators?folder=" + url.QueryEscape(root)
	byID := members + fmt.Sprintf("&folder_id=%d", second[root])
	if r := request(t, server, "GET", byID, nil, alice); r.Code != http.StatusNotFound {
		t.Fatal("a stale display path must never open a different folder", r.Code)
	}
	grant := func(role string) {
		t.Helper()
		r := request(t, server, "PATCH", members, map[string]any{"user_id": 2, "role": role}, bob)
		if r.Code != 200 {
			t.Fatalf("grant %s: %d %s", role, r.Code, r.Body.String())
		}
	}
	grant("editor")
	if r := request(t, server, "GET", byID, nil, alice); r.Code != http.StatusForbidden {
		t.Fatal("an editor cannot manage collaborators by folder ID", r.Code)
	}
	alias := fmt.Sprintf("shared/@%d/传奇-M", second[root])
	visible := folders(alice)
	if len(visible) != 4 || visible[root] != first[root] || visible[alias] != second[root] || visible[alias+"/子目录"] != second[root+"/子目录"] {
		t.Fatal(visible)
	}
	createFolder(alice, alias+"/共同编辑", 201)
	if folders(bob)[root+"/共同编辑"] == 0 || folders(alice)[root+"/共同编辑"] != 0 {
		t.Fatal("new child was attached to the wrong same-named folder")
	}
	grant("remove")
	createFolder(alice, alias+"/已撤销", 404)
	if folders(alice)[alias] != 0 || folders(alice)[root] != first[root] {
		t.Fatal("revocation affected the creator's own folder")
	}
}

func TestProjectRootFilesOnlyVisibleToCreatorOrInvitedAccount(t *testing.T) {
	t.Setenv("UPLOAD_DIR", t.TempDir())
	db := store.NewMemoryStore()
	server := app.New(db, auth.NewTokenService("root-privacy"), "", nil, nil).Routes()
	if _, err := db.AddProjectMember(store.AddProjectMemberInput{ProjectID: 1, UserID: 3, Role: domain.ProjectRoleDeveloper}); err != nil {
		t.Fatal(err)
	}
	creator := login(t, server, "bob", "bob123")
	projectOwner := login(t, server, "alice", "alice123")
	admin := login(t, server, "admin", "admin123")
	const base = "/api/v1/projects/1/documents"
	created := postJSON(t, server, base+"/create", map[string]string{"name": "root.docx", "kind": "document", "folder": "project"}, creator)
	fileID := int64(created["attachment"].(map[string]any)["id"].(float64))
	bob, _ := db.UserByID(3)
	legacy, err := db.CreateAttachment(store.CreateAttachmentInput{ProjectID: 1, TargetType: "document", TargetID: 1, FileName: "old.xlsx", StorageKey: "old.xlsx", FileSize: 1}, bob)
	if err != nil {
		t.Fatal(err)
	}
	check := func(token string, id int64, wantPath string) {
		t.Helper()
		for _, raw := range getJSON(t, server, base+"?library=1", token)["documents"].([]any) {
			file := raw.(map[string]any)
			if int64(file["id"].(float64)) == id {
				if wantPath == "" || file["document_path"] != wantPath {
					t.Fatalf("unexpected visibility for file %d: got %v, expected %q", id, file["document_path"], wantPath)
				}
				return
			}
		}
		if wantPath != "" {
			t.Fatalf("missing file %d under %s", id, wantPath)
		}
	}
	for _, id := range []int64{fileID, legacy.ID} {
		path := fmt.Sprintf("%s/%d", base, id)
		check(creator, id, "project")
		check(projectOwner, id, "")
		check(admin, id, "")
		grantDocumentReader(t, server, path, creator, 2)
		check(projectOwner, id, "shared")
		check(admin, id, "")
		revoked := request(t, server, http.MethodPatch, path+"/collaborators", map[string]any{"user_id": 2, "role": "remove"}, creator)
		if revoked.Code != http.StatusOK {
			t.Fatal(revoked.Body.String())
		}
		check(projectOwner, id, "")
		if got := request(t, server, http.MethodGet, path+"/editor", nil, projectOwner); got.Code != http.StatusNotFound {
			t.Fatalf("revoked file %d editor: %d", id, got.Code)
		}
	}
}

func TestTransferredFolderNamesStayIndependent(t *testing.T) {
	t.Setenv("UPLOAD_DIR", t.TempDir())
	db := store.NewMemoryStore()
	if _, err := db.AddProjectMember(store.AddProjectMemberInput{ProjectID: 1, UserID: 3, Role: domain.ProjectRoleDeveloper}); err != nil {
		t.Fatal(err)
	}
	server := app.New(db, auth.NewTokenService("transferred-folder-names"), "", nil, nil).Routes()
	alice, bob := login(t, server, "alice", "alice123"), login(t, server, "bob", "bob123")
	const base = "/api/v1/projects/1/documents"
	ids := func(token string) map[string]int64 {
		t.Helper()
		result := map[string]int64{}
		for _, raw := range getJSON(t, server, base+"?library=1", token)["folders"].([]any) {
			f := raw.(map[string]any)
			p := f["path"].(string)
			if _, duplicate := result[p]; duplicate {
				t.Fatalf("two folder IDs occupy %s", p)
			}
			result[p] = int64(f["id"].(float64))
		}
		return result
	}
	for _, scope := range []string{"shared", "project"} {
		root := scope + "/QA"
		for _, token := range []string{alice, bob} {
			postJSON(t, server, base+"/folders", map[string]string{"path": root}, token)
		}
		a, b := ids(alice)[root], ids(bob)[root]
		transfer := func(from string, to int) {
			t.Helper()
			r := request(t, server, http.MethodPatch, base+"/folders/collaborators?folder="+url.QueryEscape(root), map[string]any{"user_id": to, "transfer_owner": true}, from)
			if r.Code != 200 {
				t.Fatalf("%s: %d %s", root, r.Code, r.Body)
			}
		}
		transfer(alice, 3)
		if got := ids(bob); got[root] != b || got[fmt.Sprintf("project//@%d/QA", a)] != a {
			t.Fatalf("same-named folders merged after transfer: %v", got)
		}
		transfer(bob, 2)
		postJSON(t, server, base+"/folders", map[string]string{"path": root}, bob)
		newID := ids(bob)[root]
		if newID == 0 || newID == a || newID == b {
			t.Fatalf("new folder reused transferred ID %d", newID)
		}
		postJSON(t, server, base+"/folders", map[string]string{"path": root + "/child"}, bob)
		if r := request(t, server, http.MethodPatch, base, map[string]string{"folder": root, "name": "renamed"}, bob); r.Code != 200 {
			t.Fatal(r.Code, r.Body)
		}
		if got := ids(bob); got[scope+"/renamed"] != newID || got[scope+"/renamed/child"] == 0 || got[fmt.Sprintf("project//@%d/QA", a)] != a {
			t.Fatal(got)
		}
	}
}

func TestPrivateFoldersExplicitFileAndInheritedPermissions(t *testing.T) {
	t.Setenv("UPLOAD_DIR", t.TempDir())
	db := store.NewMemoryStore()
	if _, err := db.AddProjectMember(store.AddProjectMemberInput{ProjectID: 1, UserID: 3, Role: domain.ProjectRoleObserver}); err != nil {
		t.Fatal(err)
	}
	server := app.New(db, auth.NewTokenService("private-documents"), "", nil, nil).Routes()
	owner := login(t, server, "alice", "alice123")
	peer := login(t, server, "bob", "bob123")
	admin := login(t, server, "admin", "admin123")
	colleague, err := db.CreateUser(store.CreateUserInput{Username: "folder-invitee", DisplayName: "协作者", Email: "folder-invitee@example.test", Password: "folder1234"})
	if err != nil {
		t.Fatal(err)
	}
	if _, err = db.AddProjectMember(store.AddProjectMemberInput{ProjectID: 1, UserID: colleague.ID, Role: domain.ProjectRoleObserver}); err != nil {
		t.Fatal(err)
	}
	invitee := login(t, server, colleague.Username, "folder1234")
	const base = "/api/v1/projects/1/documents"
	run := func(method, route, token string, body any, want int) string {
		t.Helper()
		r := request(t, server, method, route, body, token)
		if r.Code != want {
			t.Fatalf("%s %s got %d, want %d: %s", method, route, r.Code, want, r.Body.String())
		}
		return r.Body.String()
	}
	createFile := func(folder, name string) int64 {
		t.Helper()
		item := postJSON(t, server, base+"/create", map[string]string{"name": name, "folder": folder, "kind": "document"}, owner)["attachment"].(map[string]any)
		return int64(item["id"].(float64))
	}
	const parent = "project/私密目录"
	const child = parent + "/分组"
	for _, f := range []string{parent, child} {
		run("POST", base+"/folders", owner, map[string]string{"path": f}, 201)
	}
	first, second := createFile(child, "给同事"), createFile(parent, "仅我可见")
	firstURL := fmt.Sprintf("%s/%d", base, first)
	shareFile := firstURL + "/collaborators"
	shareChild := base + "/folders/collaborators?folder=" + url.QueryEscape(child)
	grant := func(path, role string, deletion bool) {
		t.Helper()
		run("PATCH", path, owner, map[string]any{"user_id": 3, "role": role, "can_delete": deletion}, 200)
	}
	read := func(token string) string { t.Helper(); return run("GET", base+"?library=1", token, nil, 200) }
	for _, token := range []string{peer, admin} {
		if got := read(token); strings.Contains(got, "私密目录") || strings.Contains(got, "给同事") || strings.Contains(got, "仅我可见") {
			t.Fatalf("uninvited resource revealed: %s", got)
		}
		run("GET", firstURL+"/editor", token, nil, 404)
	}
	grant(shareFile, "reader", false)
	got := read(peer)
	if !strings.Contains(got, "给同事") || !strings.Contains(got, `"document_path":"shared"`) || strings.Contains(got, "分组") || strings.Contains(got, "私密目录") || strings.Contains(got, "仅我可见") {
		t.Fatal(got)
	}
	run("GET", firstURL+"/editor", peer, nil, 200)
	run("PATCH", base, peer, map[string]any{"id": first, "name": "未授权.docx"}, 403)
	run("DELETE", base, peer, map[string]any{"id": first}, 403)
	grant(shareFile, "remove", false)
	run("GET", firstURL+"/editor", peer, nil, 404)
	grant(shareChild, "manager", false)
	browser := getJSON(t, server, base+"?library=1", peer)
	folders := browser["folders"].([]any)
	if len(folders) != 1 {
		t.Fatalf("visible folders: %v", folders)
	}
	alias := folders[0].(map[string]any)["path"].(string)
	if !strings.HasPrefix(alias, "shared/@") || !strings.HasSuffix(alias, "/分组") || strings.Contains(read(peer), "私密目录") {
		t.Fatal(alias, read(peer))
	}
	run("GET", base+"/folders/collaborators?folder="+url.QueryEscape(alias), peer, nil, 200)
	run("PATCH", shareFile, peer, map[string]any{"user_id": colleague.ID, "role": "reader", "can_delete": true}, 403)
	run("PATCH", shareFile, peer, map[string]any{"user_id": colleague.ID, "role": "reader"}, 200)
	run("GET", firstURL+"/editor", invitee, nil, 200)
	run("PATCH", shareFile, peer, map[string]any{"user_id": 3, "role": "manager", "can_delete": true}, 403)
	run("PATCH", shareFile, peer, map[string]any{"user_id": 2, "role": "remove"}, 403)
	run("PATCH", shareFile, peer, map[string]any{"user_id": colleague.ID, "role": "remove"}, 200)
	run("GET", firstURL+"/editor", invitee, nil, 404)
	run("PATCH", base, peer, map[string]any{"id": first, "name": "经授权修改.docx"}, 200)
	run("DELETE", base, peer, map[string]any{"id": first}, 403)
	run("GET", fmt.Sprintf("%s/%d/editor", base, second), peer, nil, 404)
	reply := run("POST", base+"/create", peer, map[string]string{"name": "新内容", "folder": alias, "kind": "document"}, 201)
	if strings.Contains(reply, "私密目录") {
		t.Fatal(reply)
	}
	grant(shareChild, "reader", true)
	run("PATCH", base, peer, map[string]any{"id": first, "name": "越权.docx"}, 403)
	run("DELETE", base, peer, map[string]any{"id": first}, 200)
	run(http.MethodGet, firstURL+"/editor", owner, nil, 404)
	grant(shareChild, "remove", false)
	if got := read(peer); strings.Contains(got, "分组") || !strings.Contains(got, "新内容") {
		t.Fatal(got)
	}
}
