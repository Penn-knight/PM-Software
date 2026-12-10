package app_test

import (
	"encoding/json"
	"fmt"
	"net/http"
	"testing"

	"project-management-system/backend/internal/app"
	"project-management-system/backend/internal/auth"
	"project-management-system/backend/internal/domain"
	"project-management-system/backend/internal/store"
)

func TestSheetTranslationUsesConfiguredServiceForProjectOnly(t *testing.T) {
	t.Setenv("UPLOAD_DIR", t.TempDir())
	t.Setenv("PM_SHEET_TRANSLATION_KEY", "sample-service-key")
	calls := 0
	service := newInProcessHTTPServer(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls++
		var input struct {
			Texts          []string `json:"q"`
			Source, Target string
			Key            string `json:"api_key"`
		}
		if err := json.NewDecoder(r.Body).Decode(&input); err != nil || r.Method != "POST" || input.Source != "auto" || input.Target != "en" || len(input.Texts) != 1 || input.Texts[0] != "预算" || input.Key != "sample-service-key" {
			t.Errorf("unexpected translation payload")
		}
		_ = json.NewEncoder(w).Encode(map[string]any{"translatedText": []string{"Budget"}})
	}))
	t.Setenv("PM_SHEET_TRANSLATION_URL", service.URL)
	server := app.New(store.NewMemoryStore(), auth.NewTokenService("test-translations"), "", nil, nil, app.WithAIHTTPClient(service.Client())).Routes()
	owner := login(t, server, "alice", "alice123")
	nonmember := login(t, server, "bob", "bob123")
	res := request(t, server, "POST", "/api/v1/projects/1/documents/create", map[string]string{"name": "预算", "kind": "spreadsheet"}, owner)
	var file struct{ Attachment domain.Attachment }
	if err := json.Unmarshal(res.Body.Bytes(), &file); err != nil || res.Code != 201 {
		t.Fatal(res.Body.String())
	}
	path := fmt.Sprintf("/api/v1/projects/1/documents/%d/translate", file.Attachment.ID)
	payload := map[string]any{"texts": []string{"预算"}, "target": "en"}
	if r := request(t, server, "POST", path, payload, nonmember); r.Code != 404 {
		t.Fatal(r.Code)
	}
	r := request(t, server, "POST", path, payload, owner)
	var body struct{ Translations []string }
	if json.Unmarshal(r.Body.Bytes(), &body) != nil || r.Code != 200 || len(body.Translations) != 1 || body.Translations[0] != "Budget" || calls != 1 {
		t.Fatal(r.Body.String())
	}
}
