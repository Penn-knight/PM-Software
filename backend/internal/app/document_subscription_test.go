package app_test

import (
	"fmt"
	"net/http"
	"strings"
	"testing"

	"project-management-system/backend/internal/app"
	"project-management-system/backend/internal/auth"
	"project-management-system/backend/internal/domain"
	"project-management-system/backend/internal/store"
)

func TestDocumentSubscriptionFollowsAuthenticatedReaderAndCommittedRevision(t *testing.T) {
	t.Setenv("UPLOAD_DIR", t.TempDir())
	data := store.NewMemoryStore()
	server := app.New(data, auth.NewTokenService("document-subscription-test"), "", nil, nil).Routes()
	owner := login(t, server, "alice", "alice123")
	viewer := login(t, server, "bob", "bob123")
	file := postJSON(t, server, "/api/v1/projects/1/documents/create", map[string]string{"name": "项目计划", "kind": "document"}, owner)["attachment"].(map[string]any)
	id := int64(file["id"].(float64))
	base := fmt.Sprintf("/api/v1/projects/1/documents/%d", id)
	sub := base + "/subscription"
	set := func(token string, value bool) {
		t.Helper()
		response := request(t, server, http.MethodPut, sub, map[string]bool{"subscribed": value}, token)
		if response.Code != 200 || !strings.Contains(response.Body.String(), fmt.Sprintf("\"subscribed\":%t", value)) {
			t.Fatalf("subscription %d %s", response.Code, response.Body.String())
		}
	}
	if response := request(t, server, http.MethodGet, sub, nil, ""); response.Code != 401 {
		t.Fatalf("anonymous %d", response.Code)
	}
	if response := request(t, server, http.MethodPut, sub, map[string]bool{"subscribed": true}, viewer); response.Code != 404 {
		t.Fatalf("nonmember %d", response.Code)
	}
	member, err := data.AddProjectMember(store.AddProjectMemberInput{ProjectID: 1, UserID: 3, Role: domain.ProjectRoleObserver})
	if err != nil {
		t.Fatal(err)
	}
	grantDocumentReader(t, server, base, owner, 3)
	if getJSON(t, server, sub, viewer)["subscribed"] != false {
		t.Fatal("unexpected initial subscription")
	}
	if response := request(t, server, http.MethodPut, sub, map[string]bool{}, viewer); response.Code != 400 {
		t.Fatalf("missing decision %d", response.Code)
	}
	if response := request(t, server, http.MethodPut, base+"0/subscription", map[string]bool{"subscribed": true}, viewer); response.Code != 404 {
		t.Fatalf("missing attachment %d", response.Code)
	}
	set(viewer, true)
	set(viewer, true)
	if getJSON(t, server, sub, viewer)["subscribed"] != true || getJSON(t, server, sub, owner)["subscribed"] != false {
		t.Fatal("subscription belongs to the signed-in reader")
	}
	set(owner, true)
	blank := request(t, server, http.MethodGet, fmt.Sprintf("/api/v1/attachments/%d/download", id), nil, owner)
	rev := getJSON(t, server, base+"/editor", owner)["revision"].(string)
	save := func(key string, status int) {
		t.Helper()
		r := request(t, server, http.MethodPut, base+"/editor", map[string]any{"revision": key, "file_base64": blank.Body.Bytes(), "content": map[string]string{"html": "<p>测试</p>"}}, owner)
		if r.Code != status {
			t.Fatalf("save %d: %s", r.Code, r.Body.String())
		}
	}
	notices := func(token, scope string) []any {
		return getJSON(t, server, "/api/v1/notifications"+scope, token)["notifications"].([]any)
	}
	save(rev, 200)
	save(rev, 409)
	save(getJSON(t, server, base+"/editor", owner)["revision"].(string), 200)
	rows := notices(viewer, "?project_id=1")
	if len(rows) != 1 || len(notices(owner, "")) != 0 {
		t.Fatalf("one unread reminder for viewer only: %v", rows)
	}
	n := rows[0].(map[string]any)
	if n["target_type"] != "document" || int64(n["target_id"].(float64)) != id || !strings.Contains(n["content"].(string), "项目计划") {
		t.Fatal(n)
	}
	readPath := fmt.Sprintf("/api/v1/notifications/%d/read", int(n["id"].(float64)))
	postJSON(t, server, readPath, map[string]any{}, viewer)
	save(getJSON(t, server, base+"/editor", owner)["revision"].(string), 200)
	if len(notices(viewer, "")) != 2 {
		t.Fatal("new update after read must notify")
	}
	set(viewer, false)
	set(viewer, false)
	postJSON(t, server, "/api/v1/notifications/read-all", map[string]any{}, viewer)
	save(getJSON(t, server, base+"/editor", owner)["revision"].(string), 200)
	if len(notices(viewer, "")) != 2 {
		t.Fatal("unsubscribed reader was notified")
	}
	// Following comments and muting this file are independent of update subscriptions.
	option := func(endpoint string, enabled bool) {
		t.Helper()
		res := request(t, server, http.MethodPut, base+"/"+endpoint, map[string]bool{"subscribed": enabled}, viewer)
		if res.Code != 200 || getJSON(t, server, base+"/"+endpoint, viewer)["subscribed"] != enabled {
			t.Fatalf("option %s: %d", endpoint, res.Code)
		}
	}
	addComments := func(ids ...string) {
		t.Helper()
		var comments []map[string]string
		for _, id := range ids {
			comments = append(comments, map[string]string{"id": id, "text": "内容", "blockId": "p"})
		}
		revision := getJSON(t, server, base+"/editor", owner)["revision"]
		res := request(t, server, http.MethodPut, base+"/editor", map[string]any{"revision": revision, "file_base64": blank.Body.Bytes(), "content": map[string]any{"html": "<p>修改</p>", "comments": comments}}, owner)
		if res.Code != 200 {
			t.Fatal(res.Body.String())
		}
	}
	option("comment-subscription", true)
	addComments("one")
	rows = notices(viewer, "?project_id=1")
	if len(rows) != 3 || rows[0].(map[string]any)["title"] != "文档评论" {
		t.Fatal(rows)
	}
	inbox := base + "/notifications"
	read := map[string]any{"ids": []any{rows[0].(map[string]any)["id"]}}
	postJSON(t, server, inbox, read, owner)
	row := getJSON(t, server, inbox, viewer)["notifications"].([]any)[0].(map[string]any)
	if row["read_at"] != nil {
		t.Fatal("another account changed a read receipt")
	}
	postJSON(t, server, inbox, read, viewer)
	row = getJSON(t, server, inbox, viewer)["notifications"].([]any)[0].(map[string]any)
	if row["read_at"] == nil {
		t.Fatal("receipt not persisted")
	}
	addComments("one")
	if len(notices(viewer, "")) != 3 {
		t.Fatal("unchanged comment notified twice")
	}
	option("notification-mute", true)
	addComments("one", "two")
	if len(notices(viewer, "")) != 3 {
		t.Fatal("muted file delivered a notification")
	}
	option("notification-mute", false)
	addComments("one", "two", "three")
	if len(notices(viewer, "")) != 4 {
		t.Fatal("unmuted file did not deliver new comment")
	}
	set(viewer, true)
	if _, err := data.RemoveProjectMember(1, member.ID); err != nil {
		t.Fatal(err)
	}
	save(getJSON(t, server, base+"/editor", owner)["revision"].(string), 200)
	if rows := notices(viewer, ""); len(rows) != 0 {
		t.Fatalf("disclosed document after access revocation: %v", rows)
	}
	if r := request(t, server, http.MethodPost, readPath, map[string]any{}, viewer); r.Code != 404 {
		t.Fatalf("historical read endpoint disclosed document: %d", r.Code)
	}
}
