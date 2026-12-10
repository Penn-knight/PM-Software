package app_test

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"os"
	"slices"
	"testing"

	"project-management-system/backend/internal/app"
	"project-management-system/backend/internal/auth"
	"project-management-system/backend/internal/domain"
	"project-management-system/backend/internal/store"
)

func TestCollaboratorProjectRoleAndAncestorOwner(t *testing.T) {
	checkCollaboratorProfilesAndPreview(t, store.NewMemoryStore())
}

func TestDocumentCollaboratorPreviewMySQL(t *testing.T) {
	dsn := os.Getenv("PM_MYSQL_SHARED_SHEET_TEST_DSN")
	if dsn == "" {
		t.Skip("requires a disposable migrated database with demo fixtures")
	}
	data, err := store.NewMySQLCLIStore(dsn)
	if err != nil {
		t.Fatal(err)
	}
	checkCollaboratorProfilesAndPreview(t, data)
}

func checkCollaboratorProfilesAndPreview(t *testing.T, db store.Store) {
	t.Helper()
	t.Setenv("UPLOAD_DIR", t.TempDir())
	members := db.ListProjectMembers(1)
	if i := slices.IndexFunc(members, func(m domain.ProjectMember) bool { return m.UserID == 3 }); i >= 0 {
		if _, err := db.UpdateProjectMemberRole(1, members[i].ID, domain.ProjectRoleDeveloper); err != nil {
			t.Fatal(err)
		}
	} else if _, err := db.AddProjectMember(store.AddProjectMemberInput{ProjectID: 1, UserID: 3, Role: domain.ProjectRoleDeveloper}); err != nil {
		t.Fatal(err)
	}
	server := app.New(db, auth.NewTokenService("collaborator-sources"), "", nil, nil).Routes()
	admin := login(t, server, "admin", "admin123")
	alice := login(t, server, "alice", "alice123")
	bob := login(t, server, "bob", "bob123")
	const base = "/api/v1/projects/1/documents"
	const root = "project/祖先目录"
	folderMembers := func(path string) string { return base + "/folders/collaborators?folder=" + url.QueryEscape(path) }
	postJSON(t, server, base+"/folders", map[string]string{"path": root}, admin)
	grant := func(path, token string, id int, role string) {
		t.Helper()
		if r := request(t, server, "PATCH", path, map[string]any{"user_id": id, "role": role}, token); r.Code != 200 {
			t.Fatalf("grant: %d %s", r.Code, r.Body)
		}
	}
	grant(folderMembers(root), admin, 2, "manager")
	grant(folderMembers(root), admin, 3, "editor")
	folders := getJSON(t, server, base+"?library=1", alice)["folders"].([]any)
	if len(folders) != 1 {
		t.Fatalf("shared parent missing: %v", folders)
	}
	child := folders[0].(map[string]any)["path"].(string) + "/子目录"
	postJSON(t, server, base+"/folders", map[string]string{"path": child}, alice)
	paths := []string{folderMembers(child)}
	for _, kind := range []string{"document", "spreadsheet"} {
		entry := postJSON(t, server, base+"/create", map[string]string{"name": kind, "folder": child, "kind": kind}, alice)["attachment"].(map[string]any)
		paths = append(paths, fmt.Sprintf("%s/%d/collaborators", base, int64(entry["id"].(float64))))
	}
	for _, path := range paths {
		grant(path, alice, 3, "reader")
		people := map[string]map[string]any{}
		for _, raw := range getJSON(t, server, path, alice)["members"].([]any) {
			m := raw.(map[string]any)
			people[m["username"].(string)] = m
		}
		ancestor := people["admin"]
		if ancestor == nil || ancestor["project_role"] != nil || ancestor["is_owner"] != false || ancestor["can_toggle"] != false || ancestor["inherited_role"] != "manager" || ancestor["invited"] != false {
			t.Fatalf("%s: invalid inherited owner: %v", path, ancestor)
		}
		if owner := people["alice"]; owner["is_owner"] != true || owner["project_role"] != "owner" {
			t.Fatalf("%s: invalid creator: %v", path, owner)
		}
		if peer := people["bob"]; peer["project_role"] != "developer" || peer["role"] != "reader" || peer["inherited_role"] != "editor" || peer["can_edit"] != true {
			t.Fatalf("%s: invalid direct or inherited role: %v", path, peer)
		}
		if path == folderMembers(child) {
			continue
		}
		readPreview := func(actor string) store.CollaboratorPreview {
			t.Helper()
			response := request(t, server, "GET", path+"?view=preview", nil, actor)
			var body store.CollaboratorPreview
			if response.Code != 200 || json.Unmarshal(response.Body.Bytes(), &body) != nil {
				t.Fatalf("preview: %d %s", response.Code, response.Body)
			}
			if response.Header().Get("Cache-Control") != "private, no-store" {
				t.Fatal("collaborator preview must not be cached")
			}
			return body
		}
		preview := readPreview(alice)
		active := 0
		for _, p := range people {
			if p["is_owner"] == true || p["invited"] == true || p["inherited_role"] != "" {
				active++
			}
		}
		if preview.Count != active || active != 3 || len(preview.Preview) != 2 || preview.Preview[0].Username != "alice" || preview.Preview[1].Username != "bob" || preview.Preview[1].DisplayName != people["bob"]["display_name"] {
			t.Fatalf("preview differs from full list: %v", preview)
		}
		if r := request(t, server, "GET", path+"?view=preview", nil, bob); r.Code != 403 {
			t.Fatalf("non-manager opened preview: %d", r.Code)
		}
		grant(path, alice, 3, "remove")
		if p := readPreview(admin); p.Count != 3 || len(p.Preview) != 2 || p.Preview[1].Username != "bob" {
			t.Fatal("direct removal incorrectly removed inherited collaborator")
		}
	}
	private := postJSON(t, server, base+"/create", map[string]string{"name": "私有文档", "kind": "document"}, alice)["attachment"].(map[string]any)
	previewPath := fmt.Sprintf("%s/%d/collaborators?view=preview", base, int64(private["id"].(float64)))
	summary := getJSON(t, server, previewPath, alice)
	identities := summary["preview"].([]any)
	if len(summary) != 2 || summary["count"] != float64(1) || len(identities) != 1 || identities[0].(map[string]any)["username"] != "alice" {
		t.Fatalf("private file preview included invitation candidates: %v", summary)
	}
	if r := request(t, server, http.MethodGet, previewPath, nil, bob); r.Code != 404 {
		t.Fatalf("uninvited project member accessed private preview: %d", r.Code)
	}
}

func TestEditorInvitesArePerDocumentAndRevocable(t *testing.T) {
	t.Setenv("UPLOAD_DIR", t.TempDir())
	data := store.NewMemoryStore()
	server := app.New(data, auth.NewTokenService("test-sharing"), "", nil, nil).Routes()
	owner, colleague := login(t, server, "alice", "alice123"), login(t, server, "bob", "bob123")
	newDocument := func() (string, int64) {
		r := request(t, server, http.MethodPost, "/api/v1/projects/1/documents/create", map[string]any{"name": "会议", "kind": "document"}, owner)
		var body struct{ Attachment domain.Attachment }
		if err := json.Unmarshal(r.Body.Bytes(), &body); err != nil || r.Code != 201 {
			t.Fatal(r.Body.String())
		}
		return fmt.Sprintf("/api/v1/projects/1/documents/%d", body.Attachment.ID), body.Attachment.ID
	}
	base, id := newDocument()
	separate, _ := newDocument()
	change := func(allow bool, token string) int {
		return request(t, server, http.MethodPatch, base+"/collaborators", map[string]any{"user_id": 3, "can_edit": allow}, token).Code
	}
	if change(true, owner) != 404 {
		t.Fatal("invited a non-member")
	}
	member, err := data.AddProjectMember(store.AddProjectMemberInput{ProjectID: 1, UserID: 3, Role: domain.ProjectRoleObserver})
	if err != nil {
		t.Fatal(err)
	}
	if change(true, owner) != 200 {
		t.Fatal("explicit project observer grant did not take effect")
	}
	setRole := func(role, token string) int {
		return request(t, server, http.MethodPatch, base+"/collaborators", map[string]any{"user_id": 3, "role": role}, token).Code
	}
	checkInvitation := func(path string, invited, editor, canToggle bool) {
		t.Helper()
		result := getJSON(t, server, path+"/collaborators", owner)["members"].([]any)
		for _, entry := range result {
			m := entry.(map[string]any)
			if m["id"] == float64(3) {
				if m["invited"] != invited || m["can_edit"] != editor || m["can_invite"] != true || m["can_toggle"] != canToggle || m["is_owner"] != false {
					t.Fatalf("unexpected invitation state: %+v", m)
				}
				return
			}
		}
		t.Fatal("missing project member")
	}
	if setRole("reader", colleague) != 403 || setRole("owner", owner) != 400 || setRole("reader", owner) != 200 {
		t.Fatal("invalid reader invitation policy")
	}
	checkInvitation(base, true, false, true)
	checkInvitation(separate, false, false, true)
	if _, err = data.UpdateProjectMemberRole(1, member.ID, domain.ProjectRoleDeveloper); err != nil {
		t.Fatal(err)
	}
	state := func(path string) map[string]any { return getJSON(t, server, path+"/editor", colleague) }
	if state(base)["can_edit"] != false || change(true, colleague) != 403 {
		t.Fatal("uninvited member has edit or grant permission")
	}
	if change(true, owner) != 200 || state(base)["can_edit"] != true || state(base)["can_share"] != false || request(t, server, "GET", separate+"/editor", nil, colleague).Code != 404 {
		t.Fatal("grant not limited to one file and editing")
	}
	checkInvitation(base, true, true, true)
	original := request(t, server, http.MethodGet, fmt.Sprintf("/api/v1/attachments/%d/download", id), nil, owner)
	save := func(revision any) int {
		r := request(t, server, http.MethodPut, base+"/editor", map[string]any{"revision": revision, "content": map[string]any{"html": "<p>会议</p>"}, "file_base64": original.Body.Bytes()}, colleague)
		return r.Code
	}
	if save(state(base)["revision"]) != 200 || change(false, colleague) != 403 {
		t.Fatal("collaborator cannot save, or can change grants")
	}
	if getJSON(t, server, base+"/versions", colleague)["can_restore"] != false {
		t.Fatal("collaborator received restore rights")
	}
	revision := state(base)["revision"]
	if change(false, owner) != 200 || request(t, server, "GET", base+"/editor", nil, colleague).Code != 404 || save(revision) != 404 {
		t.Fatal("revocation did not stop subsequent writes")
	}
	if setRole("reader", owner) != 200 || setRole("remove", owner) != 200 {
		t.Fatal("could not remove explicit reader")
	}
	checkInvitation(base, false, false, true)
	if setRole("editor", owner) != 200 {
		t.Fatal("could not re-grant")
	}
	if _, err = data.RemoveProjectMember(1, member.ID); err != nil {
		t.Fatal(err)
	}
	if _, err = data.AddProjectMember(store.AddProjectMemberInput{ProjectID: 1, UserID: 3, Role: domain.ProjectRoleDeveloper}); err != nil {
		t.Fatal(err)
	}
	if request(t, server, "GET", base+"/editor", nil, colleague).Code != 404 {
		t.Fatal("permission leaked to a new project membership")
	}
}

func TestDocumentAndFolderOwnershipTransfer(t *testing.T) {
	t.Setenv("UPLOAD_DIR", t.TempDir())
	data := store.NewMemoryStore()
	if _, err := data.AddProjectMember(store.AddProjectMemberInput{ProjectID: 1, UserID: 3, Role: domain.ProjectRoleDeveloper}); err != nil {
		t.Fatal(err)
	}
	server := app.New(data, auth.NewTokenService("test-transfer"), "", nil, nil).Routes()
	alice := login(t, server, "alice", "alice123")
	bob := login(t, server, "bob", "bob123")
	const base = "/api/v1/projects/1/documents"

	created := postJSON(t, server, base+"/create", map[string]string{"name": "需求文档", "kind": "document", "folder": "shared"}, alice)["attachment"].(map[string]any)
	docCollab := fmt.Sprintf("%s/%d/collaborators", base, int64(created["id"].(float64)))
	list := func(token string) map[string]any { return getJSON(t, server, base+"?library=1", token) }
	filePath := func(token string, id any) string {
		t.Helper()
		for _, raw := range list(token)["documents"].([]any) {
			file := raw.(map[string]any)
			if file["id"] == id {
				return file["document_path"].(string)
			}
		}
		t.Fatalf("file %v missing from list", id)
		return ""
	}

	// Grant bob manager first; non-owner manager cannot transfer ownership.
	if r := request(t, server, http.MethodPatch, docCollab, map[string]any{"user_id": 3, "role": "manager"}, alice); r.Code != 200 {
		t.Fatalf("grant manager failed: %d %s", r.Code, r.Body)
	}
	bobList := getJSON(t, server, docCollab, bob)
	if bobList["can_transfer_owner"] != false {
		t.Fatalf("non-owner should not see can_transfer_owner=true: %v", bobList)
	}
	if r := request(t, server, http.MethodPatch, docCollab, map[string]any{"user_id": 2, "transfer_owner": true}, bob); r.Code != 403 {
		t.Fatalf("non-owner transfer should fail with 403, got %d %s", r.Code, r.Body)
	}

	// Owner sees can_transfer_owner=true and can transfer to bob.
	aliceList := getJSON(t, server, docCollab, alice)
	if aliceList["can_transfer_owner"] != true {
		t.Fatalf("owner should see can_transfer_owner=true: %v", aliceList)
	}
	if r := request(t, server, http.MethodPatch, docCollab, map[string]any{"user_id": 3, "transfer_owner": true}, alice); r.Code != 200 {
		t.Fatalf("owner transfer failed: %d %s", r.Code, r.Body)
	}

	// After transfer: bob is owner, alice remains manager collaborator.
	after := getJSON(t, server, docCollab, bob)
	if after["can_transfer_owner"] != true {
		t.Fatalf("new owner should have can_transfer_owner=true: %v", after)
	}
	people := map[string]map[string]any{}
	for _, raw := range after["members"].([]any) {
		m := raw.(map[string]any)
		people[m["username"].(string)] = m
	}
	if people["bob"]["is_owner"] != true {
		t.Fatalf("bob should now be owner: %v", people["bob"])
	}
	if people["alice"]["is_owner"] != false || people["alice"]["invited"] != true || people["alice"]["role"] != "manager" || people["alice"]["can_delete"] != true {
		t.Fatalf("previous owner alice should remain manager collaborator: %v", people["alice"])
	}
	if got := filePath(bob, created["id"]); got != "project" || filePath(alice, created["id"]) != "shared" {
		t.Fatalf("transferred file location for new owner: %s", got)
	}
	move := fmt.Sprintf("%s/%.0f/library", base, created["id"])
	if r := request(t, server, http.MethodPatch, move, map[string]string{"kind": "move", "folder": "shared"}, bob); r.Code != 200 || filePath(bob, created["id"]) != "shared" {
		t.Fatalf("explicit move of transferred file failed: %d %s", r.Code, r.Body)
	}

	// Folder transfer works and keeps previous owner as manager.
	postJSON(t, server, base+"/folders", map[string]string{"path": "shared/测试目录"}, alice)
	postJSON(t, server, base+"/folders", map[string]string{"path": "shared/测试目录"}, bob)
	postJSON(t, server, base+"/folders", map[string]string{"path": "shared/测试目录/子目录"}, alice)
	childFile := postJSON(t, server, base+"/create", map[string]string{"name": "内部文件", "kind": "document", "folder": "shared/测试目录/子目录"}, alice)["attachment"].(map[string]any)
	folderCollab := base + "/folders/collaborators?folder=" + url.QueryEscape("shared/测试目录")
	if r := request(t, server, http.MethodPatch, folderCollab, map[string]any{"user_id": 3, "role": "reader"}, alice); r.Code != 200 {
		t.Fatalf("folder grant failed: %d %s", r.Code, r.Body)
	}
	// Transfer one file while its parent is still shared. Ownership of the
	// sibling and access through the existing parent grant remain independent.
	individual := postJSON(t, server, base+"/create", map[string]string{"name": "单独移交", "kind": "document", "folder": "shared/测试目录/子目录"}, alice)["attachment"].(map[string]any)
	fileCollab := fmt.Sprintf("%s/%.0f/collaborators", base, individual["id"])
	if r := request(t, server, http.MethodPatch, fileCollab, map[string]any{"user_id": 3, "transfer_owner": true}, alice); r.Code != 200 || filePath(bob, individual["id"]) != "project" || filePath(alice, individual["id"]) != "shared/测试目录/子目录" {
		t.Fatalf("individual file transfer under a shared parent failed: %d %s", r.Code, r.Body)
	}
	if r := request(t, server, http.MethodPatch, folderCollab, map[string]any{"user_id": 3, "transfer_owner": true}, alice); r.Code != 200 {
		t.Fatalf("folder transfer failed: %d %s", r.Code, r.Body)
	}
	folder, err := data.DocumentFolderByPath(1, "shared/测试目录")
	if err != nil {
		t.Fatal(err)
	}
	projectPath := fmt.Sprintf("project//@%d/测试目录", folder.ID)
	sharedPath := fmt.Sprintf("shared/@%d/测试目录", folder.ID)
	if got := filePath(bob, childFile["id"]); got != projectPath+"/子目录" || filePath(alice, childFile["id"]) != sharedPath+"/子目录" {
		t.Fatalf("transferred subtree path for new owner: %s", got)
	}
	if got := filePath(bob, individual["id"]); got != projectPath+"/子目录" {
		t.Fatalf("individually transferred file should follow its now-owned folder: %s", got)
	}
	// A real project folder with the same name as the alias must stay independent.
	numericFolder := fmt.Sprintf("project/@%d", folder.ID)
	for _, p := range []string{numericFolder, numericFolder + "/测试目录", "project/测试目录", projectPath + "/新建"} {
		postJSON(t, server, base+"/folders", map[string]string{"path": p}, bob)
	}
	newFile := postJSON(t, server, base+"/create", map[string]string{"name": "协作内容", "kind": "document", "folder": projectPath + "/新建"}, bob)["attachment"].(map[string]any)
	if got := filePath(alice, newFile["id"]); got != sharedPath+"/新建" {
		t.Fatalf("project view and former owner view resolved to different folders: %s", got)
	}
	afterFolder := getJSON(t, server, base+"/folders/collaborators?folder="+url.QueryEscape(projectPath), bob)
	fPeople := map[string]map[string]any{}
	for _, raw := range afterFolder["members"].([]any) {
		m := raw.(map[string]any)
		fPeople[m["username"].(string)] = m
	}
	if fPeople["bob"]["is_owner"] != true || fPeople["alice"]["role"] != "manager" {
		t.Fatalf("folder ownership transfer state invalid: bob=%v alice=%v", fPeople["bob"], fPeople["alice"])
	}
}

func TestCollaboratorInviteNotificationAndDesktopReminder(t *testing.T) {
	t.Setenv("UPLOAD_DIR", t.TempDir())
	data := store.NewMemoryStore()
	if _, err := data.AddProjectMember(store.AddProjectMemberInput{ProjectID: 1, UserID: 3, Role: domain.ProjectRoleDeveloper}); err != nil {
		t.Fatal(err)
	}
	server := app.New(data, auth.NewTokenService("test-collab-notify"), "", nil, nil).Routes()
	alice := login(t, server, "alice", "alice123")
	bob := login(t, server, "bob", "bob123")
	const base = "/api/v1/projects/1/documents"

	created := postJSON(t, server, base+"/create", map[string]string{"name": "你好呀", "kind": "document"}, alice)["attachment"].(map[string]any)
	docID := int64(created["id"].(float64))
	docCollab := fmt.Sprintf("%s/%d/collaborators", base, docID)
	docNotifsPath := fmt.Sprintf("%s/%d/notifications", base, docID)

	// 1. Inviting with notify=false sends neither in-app notification nor desktop reminder.
	if r := request(t, server, http.MethodPatch, docCollab, map[string]any{"user_id": 3, "role": "reader", "notify": false}, alice); r.Code != 200 {
		t.Fatalf("silent invite failed: %d %s", r.Code, r.Body)
	}
	if list := getJSON(t, server, docNotifsPath, bob)["notifications"].([]any); len(list) != 0 {
		t.Fatalf("expected 0 doc notifications when notify=false, got %v", list)
	}
	if claimed := postJSON(t, server, "/api/v1/task-desktop-reminders/claim", map[string]any{}, bob)["reminder"]; claimed != nil {
		t.Fatalf("expected nil desktop reminder when notify=false, got %v", claimed)
	}

	// 2. Inviting with notify=true and note delivers message center + bottom-right card,
	//    and MUST NOT appear in the per-document bell notification panel (当前文档通知).
	if r := request(t, server, http.MethodPatch, docCollab, map[string]any{"user_id": 3, "role": "editor", "notify": true, "note": "请帮忙评审"}, alice); r.Code != 200 {
		t.Fatalf("notify invite failed: %d %s", r.Code, r.Body)
	}
	docNotifs := getJSON(t, server, docNotifsPath, bob)["notifications"].([]any)
	if len(docNotifs) != 0 {
		t.Fatalf("expected 0 document bell notifications for collaborator invite, got %v", docNotifs)
	}
	if badge := getJSON(t, server, docNotifsPath+"?view=badge", bob); badge["count"] != float64(0) || badge["latest_id"] != float64(0) {
		t.Fatalf("collaborator invite counted in document badge: %#v", badge)
	}

	// Message center scoped to project 1 still includes it.
	projNotifs := getJSON(t, server, "/api/v1/notifications?project_id=1", bob)["notifications"].([]any)
	foundInCenter := false
	for _, raw := range projNotifs {
		item := raw.(map[string]any)
		if item["title"] == "文档协作邀请" && containsAll(item["content"].(string), "你好呀", "可编辑", "请帮忙评审") {
			foundInCenter = true
			break
		}
	}
	if !foundInCenter {
		t.Fatalf("expected collaborator invite in project message center, got %v", projNotifs)
	}

	// Bottom-right desktop reminder claims & acks cleanly.
	claimed := postJSON(t, server, "/api/v1/task-desktop-reminders/claim", map[string]any{}, bob)["reminder"].(map[string]any)
	if claimed["kind"] != "doc_invite" || claimed["entity_type"] != "document" || int64(claimed["entity_id"].(float64)) != docID {
		t.Fatalf("unexpected claimed card: %v", claimed)
	}
	if !containsAll(claimed["message"].(string), "你好呀", "可编辑", "请帮忙评审") {
		t.Fatalf("unexpected claimed card message: %v", claimed["message"])
	}
	if r := request(t, server, http.MethodPost, "/api/v1/task-desktop-reminders/ack", map[string]any{
		"id":          int64(claimed["id"].(float64)),
		"claim_token": claimed["claim_token"].(string),
	}, bob); r.Code != 204 {
		t.Fatalf("ack failed: %d %s", r.Code, r.Body)
	}
	if again := postJSON(t, server, "/api/v1/task-desktop-reminders/claim", map[string]any{}, bob)["reminder"]; again != nil {
		t.Fatalf("expected empty queue after ack, got %v", again)
	}

	// 3. Folder invite with notify=true delivers folder_invite card.
	postJSON(t, server, base+"/folders", map[string]string{"path": "shared/设计目录"}, alice)
	folderCollab := base + "/folders/collaborators?folder=" + url.QueryEscape("shared/设计目录")
	if r := request(t, server, http.MethodPatch, folderCollab, map[string]any{"user_id": 3, "role": "reader", "notify": true, "note": "共享资料"}, alice); r.Code != 200 {
		t.Fatalf("folder notify invite failed: %d %s", r.Code, r.Body)
	}
	folderCard := postJSON(t, server, "/api/v1/task-desktop-reminders/claim", map[string]any{}, bob)["reminder"].(map[string]any)
	if folderCard["kind"] != "folder_invite" || folderCard["entity_type"] != "document_folder" || !containsAll(folderCard["message"].(string), "设计目录", "可阅读", "共享资料") {
		t.Fatalf("unexpected folder card: %v", folderCard)
	}
}

func containsAll(s string, parts ...string) bool {
	for _, p := range parts {
		found := false
		for i := 0; i+len(p) <= len(s); i++ {
			if s[i:i+len(p)] == p {
				found = true
				break
			}
		}
		if !found {
			return false
		}
	}
	return true
}
