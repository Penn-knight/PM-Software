package app

import (
	"encoding/json"
	"testing"
	"time"
)

func TestDocumentDateReminderWallClockAndOffsets(t *testing.T) {
	const key = "abcd1234abcd1234abcd1234abcd1234"
	for _, tc := range []struct{ day, wall, zone, utc string }{
		{"2027-10-31", "02:30", "Europe/Berlin", "2027-10-31T00:30:00Z"},
		{"2027-11-07", "01:30", "America/New_York", "2027-11-07T05:30:00Z"},
		{"2027-01-03", "10:15", "Asia/Kathmandu", "2027-01-03T04:30:00Z"},
	} {
		at, err := time.Parse(time.RFC3339, tc.utc)
		if err != nil {
			t.Fatal(err)
		}
		for _, offset := range []int{0, 5, 15, 30, 60, 120, 1440, 2880, 10080} {
			raw, _ := json.Marshal(map[string]any{"id": key, "day": tc.day, "time": tc.wall, "zone": tc.zone, "withTime": true, "reminder": true, "offset": offset})
			gotID, got := documentReminderTime(string(raw))
			if gotID != key || !got.Equal(at.Add(-time.Duration(offset)*time.Minute)) {
				t.Errorf("%s %s %d: %s %v", tc.zone, tc.wall, offset, gotID, got)
			}
		}
	}
	// In Berlin the interval from Saturday morning to the following Sunday is
	// 25 hours in autumn and 23 in spring. "One day before" stays at 09:00.
	for day, utc := range map[string]string{"2027-10-31": "2027-10-30T07:00:00Z", "2027-03-28": "2027-03-27T08:00:00Z"} {
		raw, _ := json.Marshal(map[string]any{"id": key, "day": day, "time": "13:30", "zone": "Europe/Berlin", "withTime": false, "reminder": true, "offset": 1440})
		_, at := documentReminderTime(string(raw))
		if at.Format(time.RFC3339) != utc {
			t.Errorf("all-day reminder %s, got %s, want %s", day, at, utc)
		}
	}
}
