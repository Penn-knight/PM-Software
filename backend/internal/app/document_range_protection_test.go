package app

import "testing"

func TestAllowedSheetRangeChanges(t *testing.T) {
	const original = `{"sheets":{"s":{"cells":{"A1":{"v":2,"t":"n"}},"entryLocks":[{"top":0,"bottom":1,"left":0,"right":0}]}}}`
	for _, test := range []struct {
		data    string
		allowed bool
	}{
		{original, true},
		{`{"sheets":{"s":{"cells":{"A1":{"t":"n","v":2},"B2":{"v":1}},"entryLocks":[{"top":0,"bottom":1,"left":0,"right":0}]}}}`, true},
		{`{"sheets":{"s":{"cells":{"A1":{"v":2,"t":"n"},"A2":{"v":"new"}},"entryLocks":[{"top":0,"bottom":1,"left":0,"right":0}]}}}`, false},
		{`{"sheets":{"s":{"cells":{"A1":{"v":3,"t":"n"}},"entryLocks":[{"top":0,"bottom":1,"left":0,"right":0}]}}}`, false},
		{`{"sheets":{"s":{"cells":{},"entryLocks":[{"top":0,"bottom":1,"left":0,"right":0}]}}}`, false},
		{`{"sheets":{"s":{"cells":{"A1":{"v":2,"t":"n"}}}}}`, false},
		{`{"sheets":{}}`, false},
	} {
		if got := allowedSheetRangeChanges([]byte(original), []byte(test.data)); got != test.allowed {
			t.Errorf("allowed %v for %s", got, test.data)
		}
	}
}
