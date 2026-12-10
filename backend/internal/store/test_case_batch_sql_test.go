package store

import (
	"strings"
	"testing"

	"project-management-system/backend/internal/domain"
)

func TestCaseBatchSQLUsesSingleTransactionAndProjection(t *testing.T) {
	inputs := make([]CreateTestCaseInput, 100)
	for i := range inputs {
		inputs[i] = CreateTestCaseInput{ProjectID: 1, Title: "标题'", Steps: []CreateTestCaseStepInput{{Action: "操作\n下一步", ExpectedResult: "结果"}}}
	}
	if err := validateCaseImport(1, inputs); err != nil {
		t.Fatal(err)
	}
	sql := buildCaseImportSQL(1, inputs, true, domain.User{ID: 2})
	for _, fragment := range []string{"START TRANSACTION", "COMMIT", "LAST_INSERT_ID()", "JOIN test_case_steps", "pending_review", "标题\\'", "操作\\n下一步"} {
		if !strings.Contains(sql, fragment) {
			t.Fatalf("missing %q", fragment)
		}
	}
	if strings.Count(sql, "START TRANSACTION") != 1 || strings.Count(sql, "COMMIT") != 1 || strings.Count(sql, "SELECT t.") != 1 {
		t.Fatal("import must use one transaction/result set")
	}
	inputs[99].Steps[0].ExpectedResult = ""
	if validateCaseImport(1, inputs) == nil {
		t.Fatal("invalid last row accepted")
	}
	sql = buildCaseMoveSQL(1, []int64{1, 2, 3}, "in_library", domain.User{ID: 2})
	for _, fragment := range []string{"FOR UPDATE", "project_id=1", "deleted_at IS NULL", "COUNT(*)", "@case_move_ok", "status NOT IN", "'approved'", "UPDATE test_cases t JOIN", "COMMIT"} {
		if !strings.Contains(sql, fragment) {
			t.Fatalf("missing guard %q", fragment)
		}
	}
	if strings.Count(sql, "UPDATE test_cases") != 1 || strings.Count(sql, "START TRANSACTION") != 1 {
		t.Fatal("move must use one set update")
	}
	if _, err := caseMovePath("draft", "in_library"); err == nil {
		t.Fatal("unreviewed draft entered library")
	}
	if _, err := caseMovePath("rejected", "in_library"); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(buildCaseMoveSQL(1, []int64{1}, "pending_review", domain.User{ID: 2}), "test_case_steps") {
		t.Fatal("submission missing steps guard")
	}
}
