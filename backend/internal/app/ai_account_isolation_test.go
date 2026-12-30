package app_test

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"project-management-system/backend/internal/app"
	"project-management-system/backend/internal/domain"
)

func TestConcurrentAIGenerationIsPrivateUntilReview(t *testing.T) {
	const cases = "/api/v1/projects/1/test-cases"
	const jobs = "/api/v1/projects/1/ai/jobs"
	const generate = "/api/v1/projects/1/ai/test-cases/generate"

	// Do not release either model response until both accounts have a running
	// job. A project-wide lock would prevent the second request arriving.
	entered := make(chan struct{}, 2)
	release := make(chan struct{})
	ai := newInProcessHTTPServer(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var payload struct {
			Title string `json:"requirement_title"`
		}
		if r.URL.Path != "/internal/v1/test-cases/generate" || json.NewDecoder(r.Body).Decode(&payload) != nil {
			http.Error(w, "unexpected request", http.StatusBadRequest)
			return
		}
		entered <- struct{}{}
		<-release
		row := func(suffix string) map[string]any {
			title := payload.Title + suffix
			return map[string]any{
				"title": title, "case_type": "functional", "priority": "P1",
				"steps": []map[string]string{{"action": title + "-action", "expected_result": "OK"}},
			}
		}
		writeTestJSON(t, w, http.StatusOK, map[string]any{"source": "test", "test_cases": []any{row("-first"), row("-second")}})
	}))
	t.Setenv("AI_SERVICE_URL", ai.URL)
	t.Setenv("REQUIRE_DATABASE", "false")
	server := app.NewTestServer(app.WithAIHTTPClient(ai.Client()))
	type account struct {
		id, job, first, second int64
		token, marker          string
		response               *httptest.ResponseRecorder
	}
	newAccount := func(name string) *account {
		token := login(t, server, name, name+"123")
		user := getJSON(t, server, "/api/v1/auth/me", token)["user"].(map[string]any)
		return &account{id: int64(user["id"].(float64)), token: token, marker: name + "-private"}
	}
	alice, admin := newAccount("alice"), newAccount("admin")
	accounts := []*account{alice, admin}
	deny := func(token, method, path string, input any) {
		t.Helper()
		resp := request(t, server, method, path, input, token)
		if resp.Code != http.StatusForbidden && resp.Code != http.StatusNotFound {
			t.Fatalf("%s %s should deny another account, got %d: %s", method, path, resp.Code, resp.Body)
		}
	}
	var requests sync.WaitGroup
	resume := sync.OnceFunc(func() { close(release) })
	defer requests.Wait()
	defer resume()
	for _, owner := range accounts {
		input := map[string]string{"feature_name": "same-feature", "requirement_title": owner.marker, "source_content": owner.marker + "-document"}
		requests.Go(func() {
			owner.response = request(t, server, http.MethodPost, generate, input, owner.token)
		})
	}
	for range accounts {
		select {
		case <-entered:
		case <-time.After(5 * time.Second):
			t.Fatal("both accounts must be able to generate in the same project at the same time")
		}
	}
	for i, owner := range accounts {
		other := accounts[1-i]
		running := getJSON(t, server, jobs, owner.token)["jobs"].([]any)
		if len(running) != 1 {
			t.Fatalf("account %d saw %d running jobs, want its own only", owner.id, len(running))
		}
		job := running[0].(map[string]any)
		owner.job = int64(job["id"].(float64))
		if job["status"] != "running" || !strings.Contains(job["prompt_input"].(string), owner.marker+"-document") {
			t.Fatalf("wrong job for account %d: %v", owner.id, job)
		}
		jobPath := "/api/v1/ai/jobs/" + strconv.FormatInt(owner.job, 10)
		getJSON(t, server, jobPath, owner.token)
		deny(other.token, http.MethodGet, jobPath, nil)
		deny(other.token, http.MethodPost, jobPath+"/cancel", nil)
	}
	resume()
	requests.Wait()
	for _, owner := range accounts {
		var generated struct {
			Job   domain.AIGenerationJob `json:"job"`
			Cases []domain.TestCase      `json:"test_cases"`
		}
		resp := owner.response
		if resp.Code != http.StatusCreated || json.Unmarshal(resp.Body.Bytes(), &generated) != nil || len(generated.Cases) != 2 {
			t.Fatalf("generation for account %d returned %d: %s", owner.id, resp.Code, resp.Body)
		}
		if generated.Job.ID != owner.job || generated.Job.Status != "completed" || generated.Job.CreatedBy != owner.id {
			t.Fatalf("account %d received wrong job: %+v", owner.id, generated.Job)
		}
		for _, item := range generated.Cases {
			if item.CreatedBy != owner.id || item.AIJobID != owner.job || item.Status != "draft" || !strings.HasPrefix(item.Title, owner.marker) {
				t.Fatalf("account %d received wrong case: %+v", owner.id, item)
			}
		}
		owner.first, owner.second = generated.Cases[0].ID, generated.Cases[1].ID
	}
	casePath := func(id int64) string { return "/api/v1/test-cases/" + strconv.FormatInt(id, 10) }
	projectViews := []string{
		cases, cases + "?view=instrument", cases + "/export.csv", "/api/v1/search?q=private",
		"/api/v1/dashboard/activity?project_id=1", "/api/v1/projects/1/activity-logs",
	}
	checkTotals := func(token string, want int) {
		t.Helper()
		stats := getJSON(t, server, "/api/v1/projects/1/stats", token)["stats"].(map[string]any)
		report := getJSON(t, server, "/api/v1/projects/1/report", token)["report"].(map[string]any)
		assertNumber(t, stats["test_cases_total"], want)
		assertNumber(t, report["summary"].(map[string]any)["test_cases_total"], want)
	}
	for i, owner := range accounts {
		other := accounts[1-i]
		checkTotals(owner.token, 2)
		notifications := getJSON(t, server, "/api/v1/notifications?project_id=1", owner.token)["notifications"].([]any)
		if len(notifications) != 1 {
			t.Fatalf("account %d expected only its own completion notice: %v", owner.id, notifications)
		}
		notice := notifications[0].(map[string]any)
		if notice["target_type"] != "ai_generation_job" || notice["target_id"] != float64(owner.job) {
			t.Fatalf("wrong notification for account %d: %v", owner.id, notice)
		}
		list := getJSON(t, server, cases, owner.token)
		steps := list["steps_by_test_case"].(map[string]any)
		if len(list["test_cases"].([]any)) != 2 || len(steps) != 2 {
			t.Fatalf("account %d must only see its two drafts and their steps: %v", owner.id, list)
		}
		for _, id := range []int64{owner.first, owner.second} {
			if _, ok := steps[strconv.FormatInt(id, 10)]; !ok {
				t.Fatalf("missing own steps for %d", id)
			}
			detail := getJSON(t, server, casePath(id), owner.token)
			if detail["test_case"].(map[string]any)["status"] != "draft" || len(detail["steps"].([]any)) != 1 {
				t.Fatalf("own draft changed: %v", detail)
			}
		}
		for _, path := range projectViews {
			resp := request(t, server, http.MethodGet, path, nil, owner.token)
			if resp.Code != http.StatusOK || strings.Contains(resp.Body.String(), other.marker) {
				t.Fatalf("%s leaked another account's draft or failed: %d %s", path, resp.Code, resp.Body)
			}
		}
		path := casePath(other.first)
		deny(owner.token, http.MethodGet, path, nil)
		deny(owner.token, http.MethodPatch, path, map[string]string{"title": "changed"})
		deny(owner.token, http.MethodPatch, path+"/steps", map[string]any{
			"steps": []map[string]string{{"action": "changed", "expected_result": "changed"}},
		})
		deny(owner.token, http.MethodPost, path+"/comments", map[string]string{"content": "changed"})
		deny(owner.token, http.MethodPost, path+"/submit-review", nil)
		deny(owner.token, http.MethodDelete, path, nil)
		ids := []int64{owner.first, other.first}
		deny(owner.token, http.MethodPost, cases+"/move", map[string]any{"ids": ids, "destination": "pending_review"})
		deny(owner.token, http.MethodPost, cases+"/delete-generated", map[string]any{"ids": ids})
	}

	forged := request(t, server, http.MethodPost, cases, map[string]any{
		"source": "ai", "ai_job_id": alice.job, "title": "forged",
		"steps": []map[string]string{{"action": "step", "expected_result": "OK"}},
	}, admin.token)
	if forged.Code != http.StatusBadRequest && forged.Code != http.StatusForbidden && forged.Code != http.StatusNotFound {
		t.Fatalf("manual create with another account's job: %d %s", forged.Code, forged.Body)
	}

	// Publish just one case. Its steps are reviewable, but the source document,
	// generation history and unsubmitted sibling must stay private.
	postJSON(t, server, cases+"/move", map[string]any{"ids": []int64{alice.first}, "destination": "pending_review"}, alice.token)
	checkTotals(admin.token, 3)
	shared := getJSON(t, server, casePath(alice.first), admin.token)
	sharedSteps := shared["steps"].([]any)
	if shared["test_case"].(map[string]any)["status"] != "pending_review" || len(sharedSteps) != 1 || sharedSteps[0].(map[string]any)["action"] != alice.marker+"-first-action" {
		t.Fatalf("shared case or steps missing: %v", shared)
	}
	for _, path := range projectViews {
		resp := request(t, server, http.MethodGet, path, nil, admin.token)
		body := resp.Body.String()
		if resp.Code != http.StatusOK || !strings.Contains(body, alice.marker+"-first") || strings.Contains(body, alice.marker+"-second") || strings.Contains(body, alice.marker+"-document") {
			t.Fatalf("%s must expose only the submitted case: %s", path, body)
		}
	}
	deny(admin.token, http.MethodGet, "/api/v1/ai/jobs/"+strconv.FormatInt(alice.job, 10), nil)
	if history := request(t, server, http.MethodGet, jobs, nil, admin.token); history.Code != http.StatusOK || strings.Contains(history.Body.String(), alice.marker) {
		t.Fatalf("shared case exposed its generation history: %s", history.Body)
	}
	postJSON(t, server, casePath(alice.first)+"/review", map[string]string{"status": "approved"}, admin.token)
	postJSON(t, server, cases+"/delete-generated", map[string]any{"ids": []int64{alice.second}}, alice.token)
	deny(admin.token, http.MethodGet, casePath(alice.second), nil)
	if list := request(t, server, http.MethodGet, cases, nil, admin.token); list.Code != http.StatusOK || strings.Contains(list.Body.String(), alice.marker+"-second") {
		t.Fatalf("deleted draft became public: %s", list.Body)
	}
}
