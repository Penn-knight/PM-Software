package app

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"project-management-system/backend/internal/domain"
	"strings"
	"testing"
)

func TestAIExpertRolePayload(t *testing.T) {
	app := &App{}
	for _, role := range []string{"mobile_game", "game_platform", "h5_web", "indie_game"} {
		raw, payload, err := app.buildAIGenerationPayload(domain.Project{}, aiGenerateTestCasesRequest{
			ExpertRole:       role,
			GenerationType:   "case_generation",
			SourceFileName:   "策划案.docx",
			SourceContent:    "角色背包容量上限为 200 格",
			SourceFileBase64: "ZHVtbXk=",
		})
		if err != nil || payload.ExpertRole != role || !strings.Contains(raw, role) {
			t.Fatalf("role lost: %s %v", role, err)
		}
		if payload.SourceFileName != "策划案.docx" || payload.SourceContent != "角色背包容量上限为 200 格" {
			t.Fatalf("document fields lost: %+v", payload)
		}
		if strings.Contains(raw, "ZHVtbXk=") {
			t.Fatal("raw base64 binary leaked into audit promptInput")
		}
	}
	if _, _, err := app.buildAIGenerationPayload(domain.Project{}, aiGenerateTestCasesRequest{ExpertRole: "invalid"}); err == nil {
		t.Fatal("invalid role accepted")
	}
}

type roundTripFunc func(*http.Request) (*http.Response, error)

func (fn roundTripFunc) RoundTrip(req *http.Request) (*http.Response, error) {
	return fn(req)
}

func TestAIGenerationForwardsDecryptedProjectKeyAndDocumentWithoutLeakingSecret(t *testing.T) {
	const remark = "[策划待确认] 名称冲突\n策划案：https://doc.test/design#2.1"
	var received map[string]any
	aiClient := &http.Client{
		Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
			if err := json.NewDecoder(r.Body).Decode(&received); err != nil {
				t.Fatalf("decode ai payload: %v", err)
			}
			rec := httptest.NewRecorder()
			rec.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(rec).Encode(map[string]any{
				"source":      "deepseek",
				"test_points": []string{"背包上限边界验证"},
				"test_cases": []map[string]any{
					{
						"module_name":  "背包系统",
						"title":        "TC-背包-FUNC-0001 背包满格时领取奖励校验",
						"priority":     "P0",
						"case_type":    "functional",
						"remark":       remark,
						"precondition": "角色已登录且背包已占用 200/200 格",
						"steps": []map[string]any{
							{"step_order": 1, "action": "点击领取活动道具奖励", "expected_result": "提示背包已满并通过邮件补发"},
						},
					},
				},
			})
			return rec.Result(), nil
		}),
	}
	t.Setenv("AI_SERVICE_URL", "http://ai-service.local")

	server := NewTestServer(WithAIHTTPClient(aiClient))
	loginBody, _ := json.Marshal(map[string]string{"username": "alice", "password": "alice123"})
	loginReq := httptest.NewRequest(http.MethodPost, "/api/v1/auth/login", bytes.NewReader(loginBody))
	loginRec := httptest.NewRecorder()
	server.ServeHTTP(loginRec, loginReq)
	var loginRes struct {
		Token string `json:"token"`
	}
	if err := json.Unmarshal(loginRec.Body.Bytes(), &loginRes); err != nil || loginRes.Token == "" {
		t.Fatalf("login failed: %d %s", loginRec.Code, loginRec.Body.String())
	}

	// Configure DeepSeek API Key in project API settings.
	secretKey := "sk-deepseek-unit-test-secret-12345"
	patchBody, _ := json.Marshal(map[string]string{"ai_name": "DeepSeek", "ai_key": secretKey})
	patchReq := httptest.NewRequest(http.MethodPatch, "/api/v1/projects/1/api-settings", bytes.NewReader(patchBody))
	patchReq.Header.Set("Authorization", "Bearer "+loginRes.Token)
	patchRec := httptest.NewRecorder()
	server.ServeHTTP(patchRec, patchReq)
	if patchRec.Code != http.StatusOK {
		t.Fatalf("patch api-settings failed: %d %s", patchRec.Code, patchRec.Body.String())
	}

	// Trigger AI generation with mobile_game role and uploaded document content.
	genBody, _ := json.Marshal(map[string]any{
		"feature_name":            "背包系统",
		"expert_role":             "mobile_game",
		"generation_type":         "case_generation",
		"source_file_name":        "背包策划案.docx",
		"source_url":              "https://doc.test/design",
		"source_content":          "# 背包系统\n容量上限 200 格，超限时转入邮件。",
		"requirement_title":       "背包系统的测试用例",
		"requirement_description": "根据策划案生成测试用例",
		"max_cases":               12,
	})
	genReq := httptest.NewRequest(http.MethodPost, "/api/v1/projects/1/ai/test-cases/generate", bytes.NewReader(genBody))
	genReq.Header.Set("Authorization", "Bearer "+loginRes.Token)
	genRec := httptest.NewRecorder()
	server.ServeHTTP(genRec, genReq)
	if genRec.Code != http.StatusCreated {
		t.Fatalf("generate failed: %d %s", genRec.Code, genRec.Body.String())
	}
	if strings.Contains(genRec.Body.String(), secretKey) {
		t.Fatal("API key leaked into HTTP response or job prompt_input")
	}

	aiCfg, ok := received["ai_config"].(map[string]any)
	if !ok {
		t.Fatalf("missing ai_config in payload sent to ai-service: %v", received)
	}
	if aiCfg["ai_name"] != "DeepSeek" || aiCfg["api_key"] != secretKey {
		t.Fatalf("unexpected ai_config forwarded: %+v", aiCfg)
	}
	if received["expert_role"] != "mobile_game" || received["source_file_name"] != "背包策划案.docx" || received["source_url"] != "https://doc.test/design" {
		t.Fatalf("missing role/doc fields: %+v", received)
	}
	var genRes map[string]any
	if err := json.Unmarshal(genRec.Body.Bytes(), &genRes); err != nil {
		t.Fatalf("decode generate response: %v", err)
	}
	if genRes["source"] != "deepseek" || genRes["ai_name"] != "DeepSeek" {
		t.Fatalf("expected source/ai_name in response, got: %+v", genRes)
	}
	created := genRes["test_cases"].([]any)[0].(map[string]any)
	if created["remark"] != remark || created["serial"] != float64(1) {
		t.Fatalf("generated fields lost: %+v", created)
	}
	listReq := httptest.NewRequest(http.MethodGet, "/api/v1/projects/1/test-cases", nil)
	listReq.Header.Set("Authorization", "Bearer "+loginRes.Token)
	listRec := httptest.NewRecorder()
	server.ServeHTTP(listRec, listReq)
	var list struct {
		Cases []domain.TestCase `json:"test_cases"`
	}
	if err := json.Unmarshal(listRec.Body.Bytes(), &list); err != nil {
		t.Fatal(err)
	}
	for _, item := range list.Cases {
		if float64(item.ID) == created["id"] && item.Remark != nil && *item.Remark == remark && item.CaseType == "functional" {
			return
		}
	}
	t.Fatal("stored case did not preserve remark and case_type")
}

func TestAIStatusAndRejectMissingKeyWhenRequireDatabase(t *testing.T) {
	t.Setenv("REQUIRE_DATABASE", "true")
	t.Setenv("AI_API_KEY", "")

	called := false
	aiClient := &http.Client{
		Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
			called = true
			rec := httptest.NewRecorder()
			rec.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(rec).Encode(map[string]any{
				"source":      "local-mock",
				"test_points": []string{"mock"},
				"test_cases": []map[string]any{
					{
						"module_name": "测试",
						"title":       "mock case",
						"priority":    "P1",
						"case_type":   "functional",
						"steps":       []map[string]any{{"step_order": 1, "action": "a", "expected_result": "b"}},
					},
				},
			})
			return rec.Result(), nil
		}),
	}

	server := NewTestServer(WithAIHTTPClient(aiClient))
	loginBody, _ := json.Marshal(map[string]string{"username": "alice", "password": "alice123"})
	loginReq := httptest.NewRequest(http.MethodPost, "/api/v1/auth/login", bytes.NewReader(loginBody))
	loginRec := httptest.NewRecorder()
	server.ServeHTTP(loginRec, loginReq)
	var loginRes struct {
		Token string `json:"token"`
	}
	if err := json.Unmarshal(loginRec.Body.Bytes(), &loginRes); err != nil || loginRes.Token == "" {
		t.Fatalf("login failed: %d %s", loginRec.Code, loginRec.Body.String())
	}

	// Before saving key: status reports configured=false.
	statusReq := httptest.NewRequest(http.MethodGet, "/api/v1/projects/1/ai/status", nil)
	statusReq.Header.Set("Authorization", "Bearer "+loginRes.Token)
	statusRec := httptest.NewRecorder()
	server.ServeHTTP(statusRec, statusReq)
	if statusRec.Code != http.StatusOK {
		t.Fatalf("ai status failed: %d %s", statusRec.Code, statusRec.Body.String())
	}
	var statusBefore map[string]any
	if err := json.Unmarshal(statusRec.Body.Bytes(), &statusBefore); err != nil {
		t.Fatalf("decode ai status: %v", err)
	}
	if statusBefore["configured"] != false || statusBefore["source"] != "none" || statusBefore["can_manage_api"] != true {
		t.Fatalf("unexpected status before key config: %+v", statusBefore)
	}

	// Generating without saved key must fail fast with 400 instead of silently using local-mock.
	genBody, _ := json.Marshal(map[string]any{
		"feature_name":            "魔器系统",
		"expert_role":             "mobile_game",
		"requirement_title":       "魔器系统的测试用例",
		"requirement_description": "根据策划案生成测试用例",
		"max_cases":               20,
	})
	genReq := httptest.NewRequest(http.MethodPost, "/api/v1/projects/1/ai/test-cases/generate", bytes.NewReader(genBody))
	genReq.Header.Set("Authorization", "Bearer "+loginRes.Token)
	genRec := httptest.NewRecorder()
	server.ServeHTTP(genRec, genReq)
	if genRec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 when API key missing in REQUIRE_DATABASE mode, got %d %s", genRec.Code, genRec.Body.String())
	}
	if called {
		t.Fatal("ai-service should not be called when API key is missing in REQUIRE_DATABASE mode")
	}
	if !strings.Contains(genRec.Body.String(), "尚未保存 AI API Key") {
		t.Fatalf("expected actionable error message, got: %s", genRec.Body.String())
	}

	// Save key -> status flips to configured=true without leaking key.
	secretKey := "sk-live-status-check-secret"
	patchBody, _ := json.Marshal(map[string]string{"ai_name": "DeepSeek", "ai_key": secretKey})
	patchReq := httptest.NewRequest(http.MethodPatch, "/api/v1/projects/1/api-settings", bytes.NewReader(patchBody))
	patchReq.Header.Set("Authorization", "Bearer "+loginRes.Token)
	patchRec := httptest.NewRecorder()
	server.ServeHTTP(patchRec, patchReq)
	if patchRec.Code != http.StatusOK {
		t.Fatalf("patch api-settings failed: %d %s", patchRec.Code, patchRec.Body.String())
	}

	statusReq2 := httptest.NewRequest(http.MethodGet, "/api/v1/projects/1/ai/status", nil)
	statusReq2.Header.Set("Authorization", "Bearer "+loginRes.Token)
	statusRec2 := httptest.NewRecorder()
	server.ServeHTTP(statusRec2, statusReq2)
	if statusRec2.Code != http.StatusOK {
		t.Fatalf("ai status after save failed: %d %s", statusRec2.Code, statusRec2.Body.String())
	}
	if strings.Contains(statusRec2.Body.String(), secretKey) {
		t.Fatal("secret key leaked in ai status response")
	}
	var statusAfter map[string]any
	if err := json.Unmarshal(statusRec2.Body.Bytes(), &statusAfter); err != nil {
		t.Fatalf("decode ai status after save: %v", err)
	}
	if statusAfter["configured"] != true || statusAfter["ai_name"] != "DeepSeek" || statusAfter["source"] != "project" {
		t.Fatalf("unexpected status after key config: %+v", statusAfter)
	}
}
