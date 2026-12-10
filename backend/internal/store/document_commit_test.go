package store

import (
	"errors"
	"strings"
	"testing"
)

func TestDocumentCommitWithMissingAcknowledgement(t *testing.T) {
	for _, committed := range []string{"0", "1"} {
		verify := func(sql string) ([]map[string]string, error) {
			if !strings.Contains(sql, "FROM attachments") || !strings.Contains(sql, "FROM document_versions") || strings.Count(sql, "'new-key'") != 2 {
				t.Fatal("confirmation must look for the staged key in current and archived versions")
			}
			return []map[string]string{{"committed": committed}}, nil
		}
		for _, operationErr := range []error{nil, errors.New("client response interrupted")} {
			err := documentCommitResult(3, 7, "new-key", nil, operationErr, verify)
			if (err == nil) != (committed == "1") || errors.Is(err, ErrVersionConflict) || errors.Is(err, ErrNotFound) || errors.Is(err, ErrUnauthorized) {
				t.Fatalf("missing acknowledgement, confirmed=%s: %v", committed, err)
			}
		}
	}
}
