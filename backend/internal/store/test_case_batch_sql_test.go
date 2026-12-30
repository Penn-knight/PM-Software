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

func TestCreateTestCaseBatchSQLAndAtomicity(t *testing.T) {
	remark := "备注'测试"
	inputs := []CreateTestCaseInput{
		{
			ProjectID: 1, ModuleID: 2, VersionID: 3, ImportFeature: "魔器系统", ImportModule: "进阶与免损",
			Title: "用例1", Precondition: "前置", Priority: "P1", CaseType: "functional", Remark: &remark,
			Source: domain.TestCaseSourceAI, AIJobID: 27,
			Steps: []CreateTestCaseStepInput{{StepOrder: 1, Action: "操作1", ExpectedResult: "结果1"}},
		},
		{
			ProjectID: 1, ImportFeature: "魔器系统", ImportModule: "进阶与免损",
			Title: "用例2", Source: domain.TestCaseSourceAI, AIJobID: 27,
			Steps: []CreateTestCaseStepInput{{StepOrder: 1, Action: "操作2", ExpectedResult: "结果2"}},
		},
	}
	sql := buildCreateTestCaseBatchSQL(1, inputs, domain.User{ID: 10})
	for _, fragment := range []string{"START TRANSACTION", "COMMIT", "case_batch_ids", "INSERT INTO test_cases", "INSERT INTO test_case_steps", "INSERT INTO activity_logs", "魔器系统", "备注\\'测试", "ORDER BY i.seq"} {
		if !strings.Contains(sql, fragment) {
			t.Fatalf("batch create SQL missing %q", fragment)
		}
	}
	if strings.Count(sql, "START TRANSACTION") != 1 || strings.Count(sql, "COMMIT") != 1 {
		t.Fatal("batch create must use a single transaction")
	}

	mem := NewMemoryStore()
	actor := domain.User{ID: 2, CompanyRole: domain.CompanyRoleAdmin}
	before := len(mem.ListTestCases(1))
	invalid := append(append([]CreateTestCaseInput(nil), inputs...), CreateTestCaseInput{
		ProjectID: 1, Title: "无步骤用例", Source: domain.TestCaseSourceAI, AIJobID: 27,
		Steps: []CreateTestCaseStepInput{{Action: "操作", ExpectedResult: ""}},
	})
	if _, err := mem.CreateTestCaseBatch(1, invalid, actor); err == nil {
		t.Fatal("expected error for invalid step in batch")
	}
	if got := len(mem.ListTestCases(1)); got != before {
		t.Fatalf("failed batch leaked cases: got %d want %d", got, before)
	}
	created, err := mem.CreateTestCaseBatch(1, inputs, actor)
	if err != nil {
		t.Fatalf("CreateTestCaseBatch: %v", err)
	}
	if len(created) != 2 || len(mem.ListTestCaseSteps(created[0].ID)) != 1 || len(mem.ListTestCaseSteps(created[1].ID)) != 1 {
		t.Fatalf("unexpected batch result: %+v", created)
	}
}
