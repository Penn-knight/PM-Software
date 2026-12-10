package app

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"reflect"
	"testing"

	"project-management-system/backend/internal/auth"
	"project-management-system/backend/internal/domain"
	"project-management-system/backend/internal/store"
)

type caseStepReadStore struct {
	store.Store
	cases                []domain.TestCase
	steps                map[int64][]domain.TestCaseStep
	allowed              bool
	caseReads, stepReads int
}

func (s *caseStepReadStore) UserByID(int64) (domain.User, bool) {
	return domain.User{ID: 2, Username: "tester", Status: "active"}, true
}
func (s *caseStepReadStore) CanViewProject(domain.User, int64) bool { return s.allowed }
func (s *caseStepReadStore) ListTestCases(int64) []domain.TestCase {
	s.caseReads++
	return s.cases
}
func (s *caseStepReadStore) ListTestCaseSteps(id int64) []domain.TestCaseStep {
	s.stepReads++
	return s.steps[id]
}

type caseStepBatchReadStore struct {
	*caseStepReadStore
	batchReads int
	projectID  int64
	ids        []int64
}

func (s *caseStepBatchReadStore) ListTestCaseStepsBatch(projectID int64, ids []int64) map[int64][]domain.TestCaseStep {
	s.batchReads++
	s.projectID = projectID
	s.ids = append([]int64{}, ids...)
	return s.steps
}

func requestCaseStepList(t *testing.T, data store.Store, query string, authenticated bool) *httptest.ResponseRecorder {
	t.Helper()
	a := &App{store: data, tokens: auth.NewTokenService("test-case-step-batch")}
	r := httptest.NewRequest(http.MethodGet, "/api/v1/projects/7/test-cases"+query, nil)
	if authenticated {
		token, err := a.tokens.Sign(auth.Claims{UserID: 2, Username: "tester"})
		if err != nil {
			t.Fatal(err)
		}
		r.Header.Set("Authorization", "Bearer "+token)
	}
	w := httptest.NewRecorder()
	a.projectTestCases(w, r, 7)
	return w
}

func TestCaseStepListBatchMatchesFallbackWithConstantReads(t *testing.T) {
	for _, count := range []int{0, 1, 1000} {
		t.Run(fmt.Sprint(count), func(t *testing.T) {
			cases := make([]domain.TestCase, count)
			steps := map[int64][]domain.TestCaseStep{}
			for i := range cases {
				id := int64(i + 1)
				cases[i] = domain.TestCase{ID: id, ProjectID: 7}
				steps[id] = []domain.TestCaseStep{}
			}
			if count > 0 {
				steps[1] = []domain.TestCaseStep{{ID: 2, TestCaseID: 1, StepOrder: 1}, {ID: 3, TestCaseID: 1, StepOrder: 1}, {ID: 1, TestCaseID: 1, StepOrder: 2}}
			}
			legacy := &caseStepReadStore{cases: cases, steps: steps, allowed: true}
			batch := &caseStepBatchReadStore{caseStepReadStore: &caseStepReadStore{cases: cases, steps: steps, allowed: true}}
			oldResponse := requestCaseStepList(t, legacy, "", true)
			newResponse := requestCaseStepList(t, batch, "", true)
			if oldResponse.Code != 200 || newResponse.Code != 200 || oldResponse.Body.String() != newResponse.Body.String() {
				t.Fatal("batch path changed the successful response or step order")
			}
			wantBatchReads := 1
			if count == 0 {
				wantBatchReads = 0
			}
			if legacy.stepReads != count || batch.stepReads != 0 || batch.batchReads != wantBatchReads {
				t.Fatalf("reads: legacy=%d batch=%d fallback=%d", legacy.stepReads, batch.batchReads, batch.stepReads)
			}
		})
	}
}

func TestCaseStepListBatchPreservesFilterAndProjectAuthorization(t *testing.T) {
	s := &caseStepBatchReadStore{caseStepReadStore: &caseStepReadStore{allowed: true,
		cases: []domain.TestCase{{ID: 7, ProjectID: 7, Priority: "P1"}, {ID: 9, ProjectID: 7, Priority: "P2"}, {ID: 3, ProjectID: 7, Priority: "P1"}},
		steps: map[int64][]domain.TestCaseStep{7: {}, 3: {}, 9: {}, 999: {}},
	}}
	w := requestCaseStepList(t, s, "?priority=P1", true)
	var result struct {
		Steps map[string][]domain.TestCaseStep `json:"steps_by_test_case"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &result); err != nil {
		t.Fatal(err)
	}
	if w.Code != 200 || s.projectID != 7 || !reflect.DeepEqual(s.ids, []int64{7, 3}) || len(result.Steps) != 2 {
		t.Fatalf("filtered batch scope changed: status=%d project=%d ids=%v steps=%v", w.Code, s.projectID, s.ids, result.Steps)
	}
	for _, access := range []struct {
		authenticated, allowed bool
		status                 int
	}{{false, true, 401}, {true, false, 403}} {
		guarded := &caseStepBatchReadStore{caseStepReadStore: &caseStepReadStore{cases: s.cases, allowed: access.allowed}}
		response := requestCaseStepList(t, guarded, "", access.authenticated)
		if response.Code != access.status || guarded.caseReads != 0 || guarded.batchReads != 0 || guarded.stepReads != 0 {
			t.Fatalf("unauthorized list read: status=%d caseReads=%d batchReads=%d", response.Code, guarded.caseReads, guarded.batchReads)
		}
	}
}

func TestCaseStepListBatchPreservesFailedReadResponse(t *testing.T) {
	cases := []domain.TestCase{{ID: 1, ProjectID: 7}, {ID: 2, ProjectID: 7}}
	legacy := &caseStepReadStore{cases: cases, allowed: true}
	batch := &caseStepBatchReadStore{caseStepReadStore: &caseStepReadStore{cases: cases, allowed: true}}
	oldResponse := requestCaseStepList(t, legacy, "", true)
	newResponse := requestCaseStepList(t, batch, "", true)
	if oldResponse.Code != 200 || newResponse.Code != 200 || oldResponse.Body.String() != newResponse.Body.String() || batch.stepReads != 0 || batch.batchReads != 1 {
		t.Fatalf("failed read response changed: old=%s new=%s", oldResponse.Body, newResponse.Body)
	}
}
