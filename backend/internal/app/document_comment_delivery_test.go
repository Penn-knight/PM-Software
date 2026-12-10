package app_test

import (
	"fmt"
	"net/http"
	"os"
	"testing"
	"time"

	"project-management-system/backend/internal/app"
	"project-management-system/backend/internal/auth"
	"project-management-system/backend/internal/domain"
	"project-management-system/backend/internal/store"
)

func TestWordCommentPersonalNotifications(t *testing.T) {
	checkWordCommentNotifications(t, store.NewMemoryStore())
}

func TestMySQLWordCommentPersonalNotifications(t *testing.T) {
	dsn := os.Getenv("PM_MYSQL_SHARED_SHEET_TEST_DSN")
	if dsn == "" {
		t.Skip("requires a disposable migrated database with demo fixtures")
	}
	db, err := store.NewMySQLCLIStore(dsn)
	if err != nil {
		t.Fatal(err)
	}
	checkWordCommentNotifications(t, db)
}

func checkWordCommentNotifications(t *testing.T, db store.Store) {
	t.Helper()
	t.Setenv("UPLOAD_DIR", t.TempDir())
	server := app.New(db, auth.NewTokenService("word-comment-delivery"), "", nil, nil).Routes()
	alice, bob := login(t, server, "alice", "alice123"), login(t, server, "bob", "bob123")
	file := postJSON(t, server, "/api/v1/projects/1/documents/create", map[string]string{"name": fmt.Sprintf("批注接收人-%d", time.Now().UnixNano()), "kind": "document"}, alice)["attachment"].(map[string]any)
	id := int64(file["id"].(float64))
	base := fmt.Sprintf("/api/v1/projects/1/documents/%d", id)
	found := false
	for _, m := range db.ListProjectMembers(1) {
		if m.UserID == 3 {
			found = true
			break
		}
	}
	if !found {
		if _, err := db.AddProjectMember(store.AddProjectMemberInput{ProjectID: 1, UserID: 3, Role: domain.ProjectRoleDeveloper}); err != nil {
			t.Fatal(err)
		}
	}
	grant := request(t, server, http.MethodPatch, base+"/collaborators", map[string]any{"user_id": 3, "role": "editor"}, alice)
	if grant.Code != 200 {
		t.Fatal(grant.Body.String())
	}
	blank := request(t, server, http.MethodGet, fmt.Sprintf("/api/v1/attachments/%d/download", id), nil, alice).Body.Bytes()
	rev := getJSON(t, server, base+"/editor", alice)["revision"].(string)
	comments := []map[string]any{{"id": "root", "authorId": 3, "author": "bogus", "text": "@bob 请核对"}}
	write := func(token, revision string, want int) {
		t.Helper()
		r := request(t, server, http.MethodPut, base+"/editor", map[string]any{"revision": revision, "file_base64": blank, "content": map[string]any{"comments": comments, "html": "<p>版本</p>"}}, token)
		if r.Code != want {
			t.Fatalf("save %d expected %d: %s", r.Code, want, r.Body.String())
		}
		if want == 200 {
			rev = getJSON(t, server, base+"/editor", token)["revision"].(string)
		}
	}
	count := func(token string, want int, title string) {
		t.Helper()
		rows := getJSON(t, server, base+"/notifications", token)["notifications"].([]any)
		if len(rows) != want || want > 0 && rows[0].(map[string]any)["title"] != title {
			t.Fatalf("expected %d, %q; got %#v", want, title, rows)
		}
	}
	before := rev
	write(alice, rev, 200)
	write(alice, before, 409)
	write(alice, rev, 200)
	count(bob, 1, store.MentionTitle)
	count(alice, 0, "")
	summary := func(token, title, preview string, senderID int64) {
		t.Helper()
		row := getJSON(t, server, base+"/notifications", token)["notifications"].([]any)[0].(map[string]any)
		actor, ok := row["actor"].(map[string]any)
		sender, found := db.UserByID(senderID)
		if !found || !ok || actor["id"] != float64(senderID) || actor["display_name"] != sender.DisplayName || row["actor_id"] != float64(senderID) || row["content"] != preview {
			t.Fatalf("unexpected document notification for sender %d: %#v", senderID, row)
		}
		for _, scope := range []string{"", "?project_id=1"} {
			rows := getJSON(t, server, "/api/v1/notifications"+scope, token)["notifications"].([]any)
			found := false
			for _, r := range rows {
				n := r.(map[string]any)
				if n["target_type"] == "document" && n["target_id"] == float64(id) && n["title"] == title {
					found = true
					if n["content"] == preview || n["comment_content"] == preview {
						t.Fatal("comment leaked outside file inbox")
					}
				}
			}
			if !found {
				t.Fatal("missing authorized document summary", scope, title)
			}
		}
	}
	summary(bob, store.MentionTitle, "@bob 请核对", 2)
	comments = append(comments, map[string]any{"id": "reply", "parentId": "root", "text": "收到", "author": "bogus", "authorId": 2})
	write(bob, rev, 200)
	count(alice, 1, "文档评论回复了你")
	summary(alice, store.DocumentReplyTitle, "收到", 3)
	count(bob, 1, store.MentionTitle)
	comments = append(comments, map[string]any{"id": "nested", "parentId": "reply", "text": "@bob 请再核对"})
	request(t, server, http.MethodPut, base+"/comment-subscription", map[string]bool{"subscribed": true}, bob)
	write(alice, rev, 200)
	count(bob, 2, store.MentionTitle)
	request(t, server, http.MethodPut, base+"/notification-mute", map[string]bool{"subscribed": true}, bob)
	comments = append(comments, map[string]any{"id": "muted", "parentId": "reply", "text": "@bob 已静音"})
	write(alice, rev, 200)
	count(bob, 2, store.MentionTitle)
	request(t, server, http.MethodPut, base+"/notification-mute", map[string]bool{"subscribed": false}, bob)
	comments = append(comments, map[string]any{"id": "private", "privateOnly": true, "text": "私密批注"})
	write(alice, rev, 200)
	count(bob, 2, store.MentionTitle)

	request(t, server, http.MethodPut, base+"/comment-subscription", map[string]bool{"subscribed": false}, bob)
	comments = append(comments, map[string]any{"id": "editable", "text": "普通评论"})
	write(alice, rev, 200)
	editable := comments[len(comments)-1]
	editable["text"] = "编辑后 @bob"
	write(alice, rev, 200)
	count(bob, 3, store.MentionTitle)
	editable["text"] = "@bob 同一位成员"
	editable["mentions"] = []map[string]any{{"userId": 3, "name": "bob"}}
	write(alice, rev, 200)
	count(bob, 3, store.MentionTitle)
	// A full-document save by a different editor cannot originate a new
	// mention on someone else's existing comment.
	editable["text"] = "@alice 不属于当前编辑者"
	write(bob, rev, 200)
	count(alice, 1, store.DocumentReplyTitle)
	comments[1]["text"] = "仅编辑原回复正文"
	write(bob, rev, 200)
	count(alice, 1, store.DocumentReplyTitle)

	inbox := base + "/notifications"
	bobRows := getJSON(t, server, inbox, bob)["notifications"].([]any)
	last := int64(bobRows[0].(map[string]any)["id"].(float64))
	previous := int64(bobRows[1].(map[string]any)["id"].(float64))
	checkBadge := func(path, token string, wantCount, wantLatest int64) {
		t.Helper()
		result := getJSON(t, server, path, token)
		if len(result) != 2 || result["count"] != float64(wantCount) || result["latest_id"] != float64(wantLatest) {
			t.Fatalf("unexpected notification badge: %#v", result)
		}
	}
	badge := inbox + "?view=badge"
	checkBadge(badge, bob, 3, last)
	checkBadge(fmt.Sprintf("%s&after_id=%d", badge, previous), bob, 1, last)
	checkBadge(fmt.Sprintf("%s&after_id=%d", badge, last), bob, 0, 0)
	checkBadge(badge, bob, 3, last) // Reading the badge does not change individual read receipts.
	postJSON(t, server, inbox, map[string]any{"ids": []int64{last}}, bob)
	checkBadge(badge, bob, 2, previous)
	aliceRow := getJSON(t, server, inbox, alice)["notifications"].([]any)[0].(map[string]any)
	checkBadge(badge, alice, 1, int64(aliceRow["id"].(float64)))
	other := postJSON(t, server, "/api/v1/projects/1/documents/create", map[string]string{"name": fmt.Sprintf("独立文件-%d", time.Now().UnixNano()), "kind": "document"}, alice)["attachment"].(map[string]any)
	otherBadge := fmt.Sprintf("/api/v1/projects/1/documents/%.0f/notifications?view=badge", other["id"])
	checkBadge(otherBadge, alice, 0, 0)
	for _, tc := range []struct {
		path, token string
		status      int
	}{
		{badge, "", 401}, {otherBadge, bob, 404},
		{badge + "&after_id=-1", alice, 400}, {badge + "&after_id=invalid", alice, 400},
	} {
		if result := request(t, server, http.MethodGet, tc.path, nil, tc.token); result.Code != tc.status {
			t.Fatalf("%s: expected %d, got %d", tc.path, tc.status, result.Code)
		}
	}
}
