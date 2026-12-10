package calendar

import (
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"

	"project-management-system/backend/internal/domain"
)

const validManifest = `{"year":2026,"source_url":"https://www.gov.cn/zhengce/content/202511/content_7047090.htm","notice_id":"国办发明电〔2025〕7号","holidays":["2026-01-01","2026-01-02"],"workdays":["2026-01-04"]}`

func TestParseManifestStrictValidation(t *testing.T) {
	manifest, err := ParseManifest(strings.NewReader(validManifest), 2026)
	if err != nil || manifest.NoticeID != "国办发明电〔2025〕7号" {
		t.Fatalf("ParseManifest() = %#v, %v", manifest, err)
	}
	bad := []string{
		`{"year":2026,"source_url":"https://example.com/x","notice_id":"x","holidays":["2026-01-01"],"workdays":[]}`,
		`{"year":2025,"source_url":"https://www.gov.cn/x","notice_id":"x","holidays":["2025-01-01"],"workdays":[]}`,
		`{"year":2026,"source_url":"https://www.gov.cn/x","notice_id":"x","holidays":["2026-01-01","2026-01-01"],"workdays":[]}`,
		`{"year":2026,"source_url":"https://www.gov.cn/x","notice_id":"x","holidays":["2026-01-01"],"workdays":["2026-01-01"]}`,
		`{"year":2026,"source_url":"https://www.gov.cn/x","notice_id":"x","holidays":["2026-02-30"],"workdays":[]}`,
		`{"year":2026,"source_url":"https://www.gov.cn/x","notice_id":"x","holidays":["2027-01-01"],"workdays":[]}`,
		`{"year":2026,"source_url":"https://www.gov.cn/x","notice_id":"x","holidays":[],"workdays":[]}`,
		`{"year":2026,"source_url":"https://www.gov.cn/x","notice_id":"x","holidays":["2026-01-01"],"workdays":[],"extra":true}`,
		`{"year":2026`,
	}
	for _, input := range bad {
		if _, err := ParseManifest(strings.NewReader(input), 2026); err == nil {
			t.Errorf("ParseManifest(%s) error=nil", input)
		}
	}
}

func TestCommittedManifestsMatchFilenameAndOfficialSourceContract(t *testing.T) {
	paths, err := filepath.Glob(filepath.Join("..", "..", "data", "china-work-calendar", "*.json"))
	if err != nil || len(paths) == 0 {
		t.Fatalf("manifest glob = %v, %v", paths, err)
	}
	for _, path := range paths {
		year, err := strconv.Atoi(strings.TrimSuffix(filepath.Base(path), filepath.Ext(path)))
		if err != nil {
			t.Fatalf("manifest filename %q is not a year", path)
		}
		file, err := os.Open(path)
		if err != nil {
			t.Fatal(err)
		}
		manifest, parseErr := ParseManifest(file, year)
		_ = file.Close()
		if parseErr != nil {
			t.Fatalf("ParseManifest(%s): %v", path, parseErr)
		}
		if !strings.HasPrefix(manifest.SourceURL, "https://www.gov.cn/") {
			t.Fatalf("source URL %q is not direct China government source", manifest.SourceURL)
		}
	}
}

type fakeCalendarStore struct {
	existing []domain.WorkCalendarDay
	upserted []domain.WorkCalendarDay
}

func (store *fakeCalendarStore) ListWorkCalendarYear(int) ([]domain.WorkCalendarDay, error) {
	return append([]domain.WorkCalendarDay(nil), store.existing...), nil
}
func (store *fakeCalendarStore) UpsertOfficialWorkCalendar(days []domain.WorkCalendarDay) ([]domain.WorkCalendarDay, error) {
	store.upserted = append([]domain.WorkCalendarDay(nil), days...)
	return days, nil
}

func TestImportManifestSummaryAndOverrideSafety(t *testing.T) {
	manifest, _ := ParseManifest(strings.NewReader(validManifest), 2026)
	store := &fakeCalendarStore{existing: []domain.WorkCalendarDay{
		{Date: "2026-01-01", Year: 2026, OfficialKind: domain.WorkCalendarKindHoliday, Kind: domain.WorkCalendarKindWorkday, Source: domain.WorkCalendarSourceOfficial, SourceRef: manifest.SourceURL, AdminOverride: true, OverrideKind: domain.WorkCalendarKindWorkday},
		{Date: "2026-01-02", Year: 2026, OfficialKind: domain.WorkCalendarKindWorkday, Kind: domain.WorkCalendarKindWorkday, Source: domain.WorkCalendarSourceOfficial, SourceRef: manifest.SourceURL},
	}}
	summary, err := ImportManifest(store, manifest, false)
	if err != nil || summary != (ImportSummary{Add: 1, Update: 1, Unchanged: 1}) {
		t.Fatalf("ImportManifest() = %#v, %v", summary, err)
	}
	if summary.String() != "add=1 update=1 unchanged=1" {
		t.Fatalf("summary=%q", summary.String())
	}
	for _, day := range store.upserted {
		if day.AdminOverride || day.OverrideKind != "" || day.UpdatedBy != 0 {
			t.Fatalf("import touched override fields: %#v", day)
		}
		if day.SourceRef != manifest.SourceURL {
			t.Fatalf("source ref=%q", day.SourceRef)
		}
	}

	dry := &fakeCalendarStore{existing: store.existing}
	if _, err := ImportManifest(dry, manifest, true); err != nil || dry.upserted != nil {
		t.Fatalf("dry-run wrote: %#v, %v", dry.upserted, err)
	}
}
