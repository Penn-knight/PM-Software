package app_test

import (
	"archive/zip"
	"bytes"
	"encoding/json"
	"fmt"
	"html"
	"net/http"
	"testing"
	"time"

	"project-management-system/backend/internal/app"
	"project-management-system/backend/internal/auth"
	"project-management-system/backend/internal/domain"
	"project-management-system/backend/internal/store"
)

func TestDocumentPollReadVoteAndAnonymity(t *testing.T) {
	t.Setenv("UPLOAD_DIR", t.TempDir())
	data := store.NewMemoryStore()
	server := app.New(data, auth.NewTokenService("poll-test"), "", nil, nil).Routes()
	owner := login(t, server, "alice", "alice123")
	viewer := login(t, server, "bob", "bob123")
	file := postJSON(t, server, "/api/v1/projects/1/documents/create", map[string]string{"name": "投票", "kind": "document"}, owner)["attachment"].(map[string]any)
	id := int64(file["id"].(float64))
	base := fmt.Sprintf("/api/v1/projects/1/documents/%d", id)
	poll := base + "/polls/release"
	blank := request(t, server, http.MethodGet, fmt.Sprintf("/api/v1/attachments/%d/download", id), nil, owner)
	definition := map[string]any{"id": "release", "published": true, "title": "选择时间", "options": []map[string]string{{"id": "a", "label": "周一"}, {"id": "b", "label": "周二"}}, "anonymous": true}
	expected := definition
	save := func() {
		t.Helper()
		revision := getJSON(t, server, base+"/editor", owner)["revision"]
		raw, _ := json.Marshal(definition)
		response := request(t, server, http.MethodPut, base+"/editor", map[string]any{
			"revision": revision, "file_base64": blank.Body.Bytes(),
			"content": map[string]any{"html": "<p>投票<br></p><div data-word-poll=\"" + html.EscapeString(string(raw)) + "\"></div>", "polls": map[string]any{"ghost": definition}},
		}, owner)
		if response.Code != 200 {
			t.Fatalf("save %d: %s", response.Code, response.Body.String())
		}
	}
	expect := func(token, path string, choices []string, status int) map[string]any {
		t.Helper()
		method := http.MethodGet
		var body any
		if choices != nil {
			method = http.MethodPut
			shown := map[string]any{}
			for _, key := range []string{"title", "options", "anonymous", "multiple", "deadline", "closed"} {
				if value, ok := expected[key]; ok {
					shown[key] = value
				}
			}
			body = map[string]any{"choices": choices, "expected": shown}
		}
		r := request(t, server, method, path, body, token)
		if r.Code != status {
			t.Fatalf("%s %s: got %d, want %d: %s", method, path, r.Code, status, r.Body.String())
		}
		var out map[string]any
		if json.Unmarshal(r.Body.Bytes(), &out) != nil {
			t.Fatalf("invalid response: %s", r.Body.String())
		}
		return out
	}
	expect("", poll, nil, 401)
	expect(owner, poll, nil, 404)
	save()
	expect(owner, base+"/polls/ghost", nil, 404)
	expect(viewer, poll, []string{"a"}, 404)
	member, err := data.AddProjectMember(store.AddProjectMemberInput{ProjectID: 1, UserID: 3, Role: domain.ProjectRoleObserver})
	if err != nil {
		t.Fatal(err)
	}
	grantDocumentReader(t, server, base, owner, 3)
	if got := expect(viewer, poll, nil, 200); got["total"] != float64(0) {
		t.Fatal(got)
	}
	expect(viewer, base+"0/polls/release", nil, 404)
	expect(viewer, poll, []string{}, 400)
	expect(viewer, poll, []string{"nope"}, 400)
	expect(viewer, poll, []string{"a", "b"}, 400)
	for i := 0; i < 2; i++ {
		got := expect(viewer, poll, []string{"a"}, 200)
		if got["total"] != float64(1) || got["mine"].([]any)[0] != "a" || got["voters"] != nil {
			t.Fatal(got)
		}
	}
	definition["multiple"] = true
	save()
	expect(viewer, poll, []string{"a", "a"}, 400)
	got := expect(viewer, poll, []string{"a", "b"}, 200)
	if len(got["mine"].([]any)) != 2 {
		t.Fatal(got)
	}
	expect(viewer, poll, []string{"b"}, 200)
	got = expect(owner, poll, nil, 200)
	counts := got["counts"].(map[string]any)
	if counts["a"] != float64(0) || counts["b"] != float64(1) || len(got["mine"].([]any)) != 0 {
		t.Fatal(got)
	}
	definition["anonymous"] = false
	save()
	expected = map[string]any{}
	for k, v := range definition {
		expected[k] = v
	}
	expected["anonymous"] = true
	expect(owner, poll, []string{"a"}, 409)
	expected = definition
	got = expect(owner, poll, []string{"a"}, 200)
	voters := got["voters"].([]any)
	if got["total"] != float64(2) || len(voters) != 1 || voters[0].(map[string]any)["name"] == "" {
		t.Fatal(got)
	}
	got = expect(viewer, poll, []string{"a"}, 200)
	if len(got["voters"].([]any)) != 1 {
		t.Fatalf("formerly anonymous voter was identified: %v", got)
	}
	definition["options"] = []map[string]string{{"id": "a", "label": "改为周日"}, {"id": "b", "label": "周二"}}
	save()
	got = expect(owner, poll, nil, 200)
	if got["total"] != float64(0) || len(got["mine"].([]any)) != 0 || got["voters"] != nil {
		t.Fatal("changed option inherited old votes", got)
	}
	definition["deadline"] = time.Now().Add(-time.Hour).UTC()
	definition["timed"] = true
	save()
	expect(viewer, poll, []string{"a"}, 409)
	if got = expect(owner, poll, nil, 200); got["closed"] != true {
		t.Fatal(got)
	}
	delete(definition, "deadline")
	definition["closed"] = true
	save()
	expect(viewer, poll, []string{"a"}, 409)
	if _, err = data.RemoveProjectMember(1, member.ID); err != nil {
		t.Fatal(err)
	}
	expect(viewer, poll, nil, 404)
	expect(viewer, poll, []string{"a"}, 404)
}

func TestDocumentPollFromImportedWordBeforeFirstEdit(t *testing.T) {
	t.Setenv("UPLOAD_DIR", t.TempDir())
	data := store.NewMemoryStore()
	server := app.New(data, auth.NewTokenService("poll-import-test"), "", nil, nil).Routes()
	owner := login(t, server, "alice", "alice123")
	viewer := login(t, server, "bob", "bob123")
	if _, err := data.AddProjectMember(store.AddProjectMemberInput{ProjectID: 1, UserID: 3, Role: domain.ProjectRoleObserver}); err != nil {
		t.Fatal(err)
	}
	uploaded := func(published bool, replace string) string {
		var file bytes.Buffer
		doc := zip.NewWriter(&file)
		word, err := doc.Create("word/document.xml")
		if err != nil {
			t.Fatal(err)
		}
		model := fmt.Sprintf(`{"id":"calendar","published":%t,"anonymous":true,"title":"时间","options":[{"id":"m","label":"周一"},{"id":"w","label":"周三"}]}`, published)
		fmt.Fprintf(word, `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:tbl><w:tr><w:tc><w:p><w:r><w:rPr><w:rStyle w:val="PMPoll"/><w:vanish/></w:rPr><w:t>%s</w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:body></w:document>`, html.EscapeString(model))
		if err := doc.Close(); err != nil {
			t.Fatal(err)
		}
		out := uploadAttachment(t, server, "/api/v1/projects/1/documents"+replace, "副本.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", file.String(), owner)
		return fmt.Sprintf("%.0f", out["attachment"].(map[string]any)["id"])
	}
	id := uploaded(true, "")
	base := "/api/v1/projects/1/documents/" + id
	grantDocumentReader(t, server, base, owner, 3)
	if model := getJSON(t, server, base+"/editor", viewer)["content"]; model != nil {
		t.Fatalf("expected native file only: %v", model)
	}
	path := base + "/polls/calendar"
	if initial := getJSON(t, server, path, viewer); initial["total"] != float64(0) {
		t.Fatal(initial)
	}
	cast := map[string]any{"choices": []string{"m"}, "expected": map[string]any{"anonymous": true, "title": "时间", "options": []map[string]string{{"id": "m", "label": "周一"}, {"id": "w", "label": "周三"}}}}
	r := request(t, server, http.MethodPut, path, cast, viewer)
	if r.Code != 200 {
		t.Fatalf("viewer failed to vote on uploaded file: %d %s", r.Code, r.Body.String())
	}
	if got := getJSON(t, server, path, owner); got["total"] != float64(1) || got["voters"] != nil {
		t.Fatal(got)
	}
	uploaded(false, "?replace_id="+id)
	if response := request(t, server, http.MethodGet, path, nil, viewer); response.Code != 404 {
		t.Fatal("replaced file reused a cached poll", response.Code)
	}
}
