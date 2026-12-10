package app_test

import (
	"archive/zip"
	"bytes"
	"encoding/json"
	"fmt"
	"html"
	"net/http"
	"sync"
	"testing"
	"time"

	"project-management-system/backend/internal/app"
	"project-management-system/backend/internal/auth"
	"project-management-system/backend/internal/domain"
	"project-management-system/backend/internal/store"
)

const dateKey = "1234567890abcdef1234567890abcdef"

func TestDocumentReminderDeliveryAndAccess(t *testing.T) {
	t.Setenv("UPLOAD_DIR", t.TempDir())
	data := store.NewMemoryStore()
	server := app.New(data, auth.NewTokenService("doc-reminder"), "", nil, nil).Routes()
	owner := login(t, server, "alice", "alice123")
	viewer := login(t, server, "bob", "bob123")
	file := postJSON(t, server, "/api/v1/projects/1/documents/create", map[string]string{"name": "会议纪要", "kind": "document"}, owner)["attachment"].(map[string]any)
	id := int64(file["id"].(float64))
	base := fmt.Sprintf("/api/v1/projects/1/documents/%d", id)
	endpoint := base + "/reminders/" + dateKey
	blank := request(t, server, http.MethodGet, fmt.Sprintf("/api/v1/attachments/%d/download", id), nil, owner)
	save := func(markup string) {
		t.Helper()
		rev := getJSON(t, server, base+"/editor", owner)["revision"].(string)
		r := request(t, server, http.MethodPut, base+"/editor", map[string]any{"revision": rev, "file_base64": blank.Body.Bytes(), "content": map[string]any{"html": "<p>" + markup + "</p>", "reminders": map[string]int64{dateKey: 4}}}, owner)
		if r.Code != 200 {
			t.Fatalf("save %d %s", r.Code, r.Body.String())
		}
	}
	checked := func(user, method string, input any, code int) {
		t.Helper()
		r := request(t, server, method, endpoint, input, user)
		if r.Code != code {
			t.Fatalf("expected %d, got %d: %s", code, r.Code, r.Body.String())
		}
	}
	set := func(user, at string, code int) {
		t.Helper()
		checked(user, http.MethodPut, map[string]string{"remind_at": at}, code)
	}
	scan := func(at string) {
		t.Helper()
		instant, err := time.Parse(time.RFC3339, at)
		if err != nil {
			t.Fatal(err)
		}
		var wg sync.WaitGroup
		for range 4 {
			wg.Add(1)
			go func() {
				defer wg.Done()
				if err := data.DeliverDocumentReminders(instant, 100); err != nil {
					t.Error(err)
				}
			}()
		}
		wg.Wait()
	}
	notices := func(user string) []any {
		return getJSON(t, server, "/api/v1/notifications?project_id=1", user)["notifications"].([]any)
	}
	checked("", http.MethodGet, nil, 401)
	checked(viewer, http.MethodGet, nil, 404)
	member, err := data.AddProjectMember(store.AddProjectMemberInput{ProjectID: 1, UserID: 3, Role: domain.ProjectRoleObserver})
	if err != nil {
		t.Fatal(err)
	}
	grantDocumentReader(t, server, base, owner, 3)
	chip := func(day, clock string, withTime bool) string {
		raw, _ := json.Marshal(map[string]any{"id": dateKey, "day": day, "time": clock, "zone": "America/New_York", "offset": 15, "withTime": withTime, "reminder": false})
		return `<span data-word-date="` + html.EscapeString(string(raw)) + `">日期</span>`
	}
	// The earlier 01:30 when New York turns its clocks back is 05:30 UTC.
	const early = "2026-11-01T05:15:00Z"
	save(chip("2026-11-01", "01:30", true))
	if getJSON(t, server, endpoint, viewer)["remind_at"] != nil {
		t.Fatal("opening a document enrolled the viewer")
	}
	set(viewer, "2026-11-01T06:15:00Z", 409)
	set(viewer, "2026-11-01T01:15:00-04:00", 200)
	set(viewer, early, 200)
	set(owner, early, 200)
	checked(owner, http.MethodDelete, nil, 200)
	scan("2026-11-01T05:14:59Z")
	if len(notices(viewer)) != 0 {
		t.Fatal("delivered early")
	}
	scan(early)
	set(viewer, early, 200)
	scan(early)
	if len(notices(viewer)) != 1 || len(notices(owner)) != 0 {
		t.Fatal("unexpected recipients or duplicate")
	}
	n := notices(viewer)[0].(map[string]any)
	if n["target_type"] != "document" || n["title"] != "文档日期提醒" || int64(n["target_id"].(float64)) != id {
		t.Fatal(n)
	}
	inbox := getJSON(t, server, base+"/notifications", viewer)["notifications"].([]any)
	if len(inbox) != 1 || inbox[0].(map[string]any)["actor"] != nil {
		t.Fatalf("system reminder in document inbox: %#v", inbox)
	}
	// A later all-day date uses local 09:00 and preserves the same subscriber.
	save(chip("2026-11-03", "13:23", false))
	const later = "2026-11-03T14:00:00Z"
	if getJSON(t, server, endpoint, viewer)["remind_at"] != later {
		t.Fatal("reschedule lost a subscriber")
	}
	if getJSON(t, server, endpoint, owner)["remind_at"] != nil {
		t.Fatal("reschedule enrolled another reader")
	}
	scan("2026-11-03T13:59:59Z")
	if len(notices(viewer)) != 1 {
		t.Fatal("rescheduled notice early")
	}
	scan(later)
	if len(notices(viewer)) != 2 {
		t.Fatal("rescheduled notice missing")
	}
	save("")
	set(viewer, later, 404)
	save(chip("2026-11-03", "13:23", false))
	if getJSON(t, server, endpoint, viewer)["remind_at"] != nil {
		t.Fatal("restoring deleted content re-enrolled a reader")
	}
	save(chip("2027-03-14", "02:30", true))
	set(viewer, later, 404)
	save(chip("2026-11-03", "13:23", false))
	set(viewer, later, 200)
	if _, err = data.RemoveProjectMember(1, member.ID); err != nil {
		t.Fatal(err)
	}
	scan(later)
	checked(viewer, http.MethodGet, nil, 404)
	if got := getJSON(t, server, "/api/v1/notifications", viewer)["notifications"].([]any); len(got) != 0 {
		t.Fatal("revoked reader saw document data", got)
	}
	if _, err = data.AddProjectMember(store.AddProjectMemberInput{ProjectID: 1, UserID: 3, Role: domain.ProjectRoleObserver}); err != nil {
		t.Fatal(err)
	}
	if len(notices(viewer)) != 0 {
		t.Fatal("new membership inherited revoked documents")
	}
	grantDocumentReader(t, server, base, owner, 3)
	if len(notices(viewer)) != 2 || getJSON(t, server, endpoint, viewer)["remind_at"] != nil {
		t.Fatal("notification created for a revoked reader")
	}
}

func TestNativeDocumentReminderBeforeFirstSave(t *testing.T) {
	t.Setenv("UPLOAD_DIR", t.TempDir())
	data := store.NewMemoryStore()
	server := app.New(data, auth.NewTokenService("native-reminder"), "", nil, nil).Routes()
	owner := login(t, server, "alice", "alice123")
	viewer := login(t, server, "bob", "bob123")
	if _, err := data.AddProjectMember(store.AddProjectMemberInput{ProjectID: 1, UserID: 3, Role: domain.ProjectRoleObserver}); err != nil {
		t.Fatal(err)
	}
	var file bytes.Buffer
	pkg := zip.NewWriter(&file)
	main, err := pkg.Create("word/document.xml")
	if err != nil {
		t.Fatal(err)
	}
	raw := fmt.Sprintf(`{"id":"%s","day":"2028-03-07","time":"19:15","zone":"Asia/Shanghai","offset":0,"withTime":true,"reminder":true}`, dateKey)
	fmt.Fprintf(main, `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:rPr><w:rStyle w:val="PMDateLabel"/></w:rPr><w:t>日期</w:t></w:r><w:r><w:rPr><w:rStyle w:val="PMDateReminder"/><w:vanish/></w:rPr><w:t>%s</w:t></w:r></w:p></w:body></w:document>`, html.EscapeString(raw))
	if err = pkg.Close(); err != nil {
		t.Fatal(err)
	}
	res := uploadAttachment(t, server, "/api/v1/projects/1/documents", "时间.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", file.String(), owner)
	base := fmt.Sprintf("/api/v1/projects/1/documents/%.0f", res["attachment"].(map[string]any)["id"])
	grantDocumentReader(t, server, base, owner, 3)
	if getJSON(t, server, base+"/editor", viewer)["content"] != nil {
		t.Fatal("expected untouched uploaded file")
	}
	path := base + "/reminders/" + dateKey
	at := "2028-03-07T11:15:00Z"
	if r := request(t, server, http.MethodPut, path, map[string]string{"remind_at": at}, viewer); r.Code != 200 {
		t.Fatalf("native reader %d %s", r.Code, r.Body.String())
	}
	if getJSON(t, server, path, viewer)["remind_at"] != at {
		t.Fatal("native reminder not registered")
	}
}
