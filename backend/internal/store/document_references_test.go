package store

import (
	"encoding/json"
	"fmt"
	"os"
	"regexp"
	"strings"
	"testing"
)

func TestMySQLDocumentReferenceIndexBackfillAndRestore(t *testing.T) {
	dsn := os.Getenv("PM_MYSQL_REFERENCE_TEST_DSN")
	if dsn == "" {
		t.Skip("set PM_MYSQL_REFERENCE_TEST_DSN to an empty pm_ref_test_* database")
	}
	db, err := NewMySQLCLIStore(dsn)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(db.config.Database, "pm_ref_test_") {
		t.Fatal("fixture requires an isolated pm_ref_test_* database")
	}
	schema, err := os.ReadFile("../../migrations/001_initial_schema.sql")
	if err != nil {
		t.Fatal(err)
	}
	run := func(sql string) {
		t.Helper()
		if err := db.execOnly(sql); err != nil {
			t.Fatal(err)
		}
	}
	for _, name := range []string{"attachments", "document_editor_content", "document_reference_edges"} {
		ddl := regexp.MustCompile("(?s)CREATE TABLE IF NOT EXISTS " + name + ` \(.*?;`).FindString(string(schema))
		if ddl == "" {
			t.Fatal("missing schema", name)
		}
		run(ddl)
	}
	for i := 1; i <= 12; i++ {
		sql := fmt.Sprintf(`INSERT INTO attachments(id,project_id,target_type,target_id,file_name,file_size,storage_key,uploaded_by)
 VALUES(%d,1,'document',1,'doc-%d.docx',0,'v1',1)`, i, i)
		run(sql)
		html := "<p>旧版文档</p>"
		if i == 2 {
			html = `<a href="/?documentProject=1&amp;document=1">引用</a>`
		}
		obj, _ := json.Marshal(map[string]string{"html": html})
		run(fmt.Sprintf("INSERT INTO document_editor_content VALUES(1,%d,'v1',%s)", i, sqlString(string(obj))))
	}
	check := func() {
		t.Helper()
		in, err := db.DocumentReferences(1, 1, "test.local")
		if err != nil || len(in.References) != 1 || in.References[0].ID != 2 {
			t.Fatal(in, err)
		}
		out, err := db.DocumentReferences(1, 2, "test.local")
		if err != nil || len(out.Outgoing) != 1 || out.Outgoing[0].ID != 1 {
			t.Fatal(out, err)
		}
	}
	check()
	rows, err := db.queryRows("SELECT COUNT(*) AS n FROM document_reference_edges WHERE target_id=0")
	if err != nil || len(rows) != 1 || rows[0]["n"] != "12" {
		t.Fatal("incomplete legacy backfill", rows, err)
	}
	run(copyDocumentContentSQL(1, 2, "v1", "restored", "1") + "; UPDATE attachments SET storage_key='restored' WHERE id=2")
	check()
	run(indexDocumentLinksSQL(1, 2, "v2", nil, "1") + "; UPDATE attachments SET storage_key='v2' WHERE id=2")
	result, err := db.DocumentReferences(1, 1, "test.local")
	if err != nil || len(result.References) != 0 {
		t.Fatal("stale reverse link", result, err)
	}
}
