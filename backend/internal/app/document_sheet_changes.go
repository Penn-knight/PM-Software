package app

import (
	"bytes"
	"encoding/json"
	"fmt"
	"reflect"
	"strings"
	"unicode/utf8"

	"project-management-system/backend/internal/store"
)

// On the first edit of an uploaded XLSX the server has the binary but no native
// model. The editor supplies the names/order it imported and which sheets it edited.
type importedSheetState struct {
	ID     string `json:"id"`
	Name   string `json:"name"`
	Edited bool   `json:"edited"`
}

type workbookSheetState struct {
	Order  []string
	Sheets map[string]json.RawMessage
}

func readWorkbookSheets(raw []byte, book *workbookSheetState) bool {
	if json.Unmarshal(raw, book) != nil || len(book.Order) == 0 || len(book.Order) != len(book.Sheets) {
		return false
	}
	seen := make(map[string]bool, len(book.Order))
	for _, id := range book.Order {
		if seen[id] || book.Sheets[id] == nil {
			return false
		}
		seen[id] = true
	}
	return true
}

func sheetName(raw json.RawMessage) string {
	var sheet struct{ Name string }
	if json.Unmarshal(raw, &sheet) != nil {
		return ""
	}
	return sheet.Name
}

// A save usually changes a handful of cells. Compare the raw cell objects
// first so one edited value does not decode both complete sheets into trees.
func equalSheetCells(before, after json.RawMessage) bool {
	var a, b map[string]json.RawMessage
	if json.Unmarshal(before, &a) != nil || json.Unmarshal(after, &b) != nil || len(a) != len(b) {
		return false
	}
	for key, old := range a {
		if other, ok := b[key]; !ok || !equalJSON(old, other) {
			return false
		}
	}
	return true
}

func equalJSON(old, newValue json.RawMessage) bool {
	if bytes.Equal(old, newValue) {
		return true
	}
	var lhs, rhs any
	left, right := json.NewDecoder(bytes.NewReader(old)), json.NewDecoder(bytes.NewReader(newValue))
	left.UseNumber()
	right.UseNumber()
	return left.Decode(&lhs) == nil && right.Decode(&rhs) == nil && reflect.DeepEqual(lhs, rhs)
}

func equalSheetBody(before, after json.RawMessage) bool {
	if bytes.Equal(before, after) {
		return true
	}
	var a, b map[string]json.RawMessage
	if json.Unmarshal(before, &a) != nil || json.Unmarshal(after, &b) != nil {
		return false
	}
	delete(a, "name")
	delete(b, "name")
	if len(a) != len(b) {
		return false
	}
	for key, old := range a {
		newValue, ok := b[key]
		if !ok {
			return false
		}
		if bytes.Equal(old, newValue) {
			continue
		}
		if key == "cells" {
			if !equalSheetCells(old, newValue) {
				return false
			}
		} else if !equalJSON(old, newValue) {
			return false
		}
	}
	return true
}

func sheetVersionChanges(previous, proposed []byte, imported []importedSheetState) []store.SheetVersionChange {
	var old, next workbookSheetState
	if !readWorkbookSheets(proposed, &next) {
		return nil
	}
	prior := make(map[string]importedSheetState)
	if len(previous) > 0 {
		if !readWorkbookSheets(previous, &old) {
			return nil
		}
		for _, id := range old.Order {
			raw := old.Sheets[id]
			prior[id] = importedSheetState{ID: id, Name: sheetName(raw), Edited: next.Sheets[id] != nil && !equalSheetBody(raw, next.Sheets[id])}
		}
	} else {
		if len(imported) == 0 {
			return nil
		}
		for _, s := range imported {
			if s.ID == "" || len(s.ID) > 256 || s.Name == "" || utf8.RuneCountInString(s.Name) > 128 || prior[s.ID].ID != "" {
				return nil
			}
			prior[s.ID] = s
			old.Order = append(old.Order, s.ID)
		}
	}
	// Compare only common sheets so inserting or removing a tab does not mark
	// all of its neighbours as moved.
	oldRank := make(map[string]int)
	for _, id := range old.Order {
		if next.Sheets[id] != nil {
			oldRank[id] = len(oldRank)
		}
	}
	common := 0
	changes := []store.SheetVersionChange{}
	for pos, id := range next.Order {
		name := sheetName(next.Sheets[id])
		if name == "" {
			continue
		}
		details := []string{}
		if before, ok := prior[id]; !ok {
			details = append(details, "新建工作表")
		} else {
			if before.Name != name {
				details = append(details, "从「"+before.Name+"」重命名为「"+name+"」")
			}
			if oldRank[id] != common {
				details = append(details, fmt.Sprintf("移动至第 %d 位", pos+1))
			}
			common++
			if before.Edited {
				details = append(details, "编辑工作表内容或设置")
			}
		}
		if len(details) > 0 {
			changes = append(changes, store.SheetVersionChange{SheetID: id, Sheet: name, Text: strings.Join(details, "，")})
		}
	}
	for _, id := range old.Order {
		if next.Sheets[id] == nil {
			changes = append(changes, store.SheetVersionChange{SheetID: id, Sheet: prior[id].Name, Text: "删除工作表"})
		}
	}
	return changes
}
