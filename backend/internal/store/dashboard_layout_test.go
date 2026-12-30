package store

import (
	"reflect"
	"testing"
)

func TestDashboardLayoutFromRow(t *testing.T) {
	for _, tc := range []struct {
		name    string
		version string
		cards   string
		want    DashboardLayout
	}{
		{"default", "0", "NULL", DashboardLayout{}},
		{"empty", "2", "[]", DashboardLayout{Version: 2, Cards: []DashboardCard{}}},
		{"saved", "4", `[{"id":"risk-1","type":"risk","title":"项目风险","x":3,"y":2,"w":3,"h":2}]`,
			DashboardLayout{Version: 4, Cards: []DashboardCard{{ID: "risk-1", Type: "risk", Title: "项目风险", X: 3, Y: 2, W: 3, H: 2}}}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			got, err := dashboardLayoutFromRow(map[string]string{"version": tc.version, "cards": tc.cards})
			if err != nil || !reflect.DeepEqual(got, tc.want) {
				t.Fatalf("layout = %#v, err = %v, want %#v", got, err, tc.want)
			}
		})
	}
}
