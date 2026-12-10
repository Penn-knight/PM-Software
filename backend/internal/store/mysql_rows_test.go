package store

import (
	"strings"
	"testing"
)

func BenchmarkParseWorkbenchRows(b *testing.B) {
	header := "id\tproject_id\ttitle\tstatus\tpriority\tassignee_id\tdue_date\tlist_id\tgroup_id\tcreated_at\n"
	row := "47\t1\t含有\\t转义的标题\tin_progress\tP1\t5\t2026-12-03\t3\t6\t2026-12-03 10:15:00\n"
	raw := header + strings.Repeat(row, 1000)
	b.ReportAllocs()
	for b.Loop() {
		parseTSVRows(raw)
	}
}

func TestParseTSVRowsPreservesEmptyAndWhitespaceRecords(t *testing.T) {
	for _, tc := range []struct {
		name, raw string
		want      []map[string]string
	}{
		{"empty value", "value\n\n", []map[string]string{{"value": ""}}},
		{"whitespace value", "value\n  \n", []map[string]string{{"value": "  "}}},
		{"empty columns", "left\tright\n\t\n", []map[string]string{{"left": "", "right": ""}}},
		{"empty final record", "value\nfirst\n\n", []map[string]string{{"value": "first"}, {"value": ""}}},
		{"warning-like data", "value\nmysql: [Warning] saved text\n", []map[string]string{{"value": "mysql: [Warning] saved text"}}},
		{"CRLF", "value\r\n\r\n", []map[string]string{{"value": ""}}},
		{"header without rows", "value\n", nil},
		{"empty output", "", nil},
	} {
		t.Run(tc.name, func(t *testing.T) {
			rows := parseTSVRows(tc.raw)
			if len(rows) != len(tc.want) {
				t.Fatalf("rows=%#v, want %#v", rows, tc.want)
			}
			for i, want := range tc.want {
				for key, value := range want {
					if rows[i][key] != value {
						t.Fatalf("row %d %s=%q, want %q", i, key, rows[i][key], value)
					}
				}
			}
		})
	}
}
