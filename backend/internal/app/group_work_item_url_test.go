package app

import (
	"net/url"
	"testing"
)

func TestGroupWorkItemURL(t *testing.T) {
	app := &App{}
	if link := app.groupWorkItemURL("task", 19); link != "" {
		t.Fatalf("unconfigured site produced %q", link)
	}
	base, err := url.Parse("https://pm.example.com/workspace/")
	if err != nil {
		t.Fatal(err)
	}
	WithPublicBaseURL(base)(app)
	for _, tc := range []struct {
		kind string
		id   int64
		want string
	}{
		{"task", 100019, "https://pm.example.com/workspace/?task=100019"},
		{"bug", 19, "https://pm.example.com/workspace/?bug=19"},
		{"bug", 0, ""},
		{"other", 19, ""},
	} {
		if got := app.groupWorkItemURL(tc.kind, tc.id); got != tc.want {
			t.Errorf("link to %s %d = %q, want %q", tc.kind, tc.id, got, tc.want)
		}
	}
}
