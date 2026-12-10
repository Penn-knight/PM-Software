package app

import (
	"encoding/json"
	"reflect"
	"strconv"
)

type lockedSheetRect struct{ Top, Bottom, Left, Right int }
type nativeLockedSheet struct {
	Cells      map[string]json.RawMessage
	EntryLocks []lockedSheetRect
}

func protectedAddress(key string, ranges []lockedSheetRect) bool {
	i, col := 0, 0
	for i < len(key) && key[i] >= 'A' && key[i] <= 'Z' {
		col = col*26 + int(key[i]-'A') + 1
		i++
	}
	row, err := strconv.Atoi(key[i:])
	if err != nil || i == 0 {
		return false
	}
	for _, r := range ranges {
		if row-1 >= r.Top && row-1 <= r.Bottom && col-1 >= r.Left && col-1 <= r.Right {
			return true
		}
	}
	return false
}

// Compare protected cells against the same immutable revision that SaveDocumentEditor
// later checks. Both old and new keys matter because a protected cell may be blank.
func allowedSheetRangeChanges(previous, proposed []byte) bool {
	var old, next struct{ Sheets map[string]nativeLockedSheet }
	if len(previous) > 0 && json.Unmarshal(previous, &old) != nil || json.Unmarshal(proposed, &next) != nil {
		return false
	}
	for id, sheet := range next.Sheets {
		locks := old.Sheets[id].EntryLocks
		if len(sheet.EntryLocks) != len(locks) || len(locks) > 0 && !reflect.DeepEqual(locks, sheet.EntryLocks) {
			return false
		}
	}
	for id, sheet := range old.Sheets {
		if len(sheet.EntryLocks) == 0 {
			continue
		}
		other, ok := next.Sheets[id]
		if !ok {
			return false
		}
		for key, cell := range sheet.Cells {
			if !protectedAddress(key, sheet.EntryLocks) {
				continue
			}
			var a, b any
			lhs, rhs := json.Unmarshal(cell, &a), json.Unmarshal(other.Cells[key], &b)
			if lhs != nil || rhs != nil || !reflect.DeepEqual(a, b) {
				return false
			}
		}
		for key := range other.Cells {
			if _, ok := sheet.Cells[key]; !ok && protectedAddress(key, sheet.EntryLocks) {
				return false
			}
		}
	}
	return true
}
