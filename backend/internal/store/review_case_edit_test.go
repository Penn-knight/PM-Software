package store_test

import (
	"os"
	"strings"
	"testing"

	"project-management-system/backend/internal/store"
)

func TestReviewCaseFreeTextRoundTrip(t *testing.T) {
	var subject store.Store = store.NewMemoryStore()
	if dsn := os.Getenv("CASE_REVIEW_TEST_DSN"); dsn != "" {
		if !strings.HasSuffix(dsn, "/case_review_test") {
			t.Fatal("expected isolated case_review_test database")
		}
		mysql, err := store.NewMySQLCLIStore(dsn)
		if err != nil {
			t.Fatal(err)
		}
		subject = mysql
	}
	owner := mustAuthenticate(t, subject, "alice", "alice123")
	item, _, err := subject.CreateTestCase(store.CreateTestCaseInput{ProjectID: 1, Title: "切换画质", ImportFeature: "画质", ImportModule: "Android画质", Steps: []store.CreateTestCaseStepInput{{StepOrder: 1, Action: "1.进入设置", ExpectedResult: "1.显示画质选项"}}}, owner)
	if err != nil {
		t.Fatal(err)
	}
	module, remark := "iOS画质", "切换后重新登录\n验证显示"
	input := store.UpdateTestCaseInput{Title: item.Title, Priority: "P1", CaseType: item.CaseType, ImportModule: &module, Remark: &remark}
	for _, note := range []string{remark, "NULL", ""} {
		input.Remark = &note
		if _, err = subject.UpdateTestCase(item.ID, input, owner); err != nil {
			t.Fatal(err)
		}
		got, ok := subject.TestCaseByID(item.ID)
		if !ok || got.ImportFeature != "画质" || got.ImportModule != module || got.Remark == nil || *got.Remark != note || got.CaseType != item.CaseType {
			t.Fatalf("unexpected saved fields: %+v", got)
		}
	}
	input.Remark, input.ImportModule = nil, nil
	if _, err = subject.UpdateTestCase(item.ID, input, owner); err != nil {
		t.Fatal(err)
	}
	got, _ := subject.TestCaseByID(item.ID)
	if got.Remark == nil || *got.Remark != "" || got.ImportModule != module {
		t.Fatal("an older client overwrote the free-text fields")
	}
}
