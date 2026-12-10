package calendar

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/url"
	"sort"
	"strings"

	"project-management-system/backend/internal/domain"
)

var ErrInvalidManifest = errors.New("invalid work calendar manifest")

type Manifest struct {
	Year      int      `json:"year"`
	SourceURL string   `json:"source_url"`
	NoticeID  string   `json:"notice_id"`
	Holidays  []string `json:"holidays"`
	Workdays  []string `json:"workdays"`
}

type Store interface {
	ListWorkCalendarYear(year int) ([]domain.WorkCalendarDay, error)
	UpsertOfficialWorkCalendar(days []domain.WorkCalendarDay) ([]domain.WorkCalendarDay, error)
}

type ImportSummary struct {
	Add       int
	Update    int
	Unchanged int
}

func (summary ImportSummary) String() string {
	return fmt.Sprintf("add=%d update=%d unchanged=%d", summary.Add, summary.Update, summary.Unchanged)
}

func ParseManifest(reader io.Reader, expectedYear int) (Manifest, error) {
	decoder := json.NewDecoder(reader)
	decoder.DisallowUnknownFields()
	var manifest Manifest
	if err := decoder.Decode(&manifest); err != nil {
		return Manifest{}, ErrInvalidManifest
	}
	var extra any
	if err := decoder.Decode(&extra); !errors.Is(err, io.EOF) {
		return Manifest{}, ErrInvalidManifest
	}
	parsedURL, err := url.Parse(manifest.SourceURL)
	if err != nil || parsedURL.Scheme != "https" || parsedURL.Hostname() != "www.gov.cn" || parsedURL.User != nil || strings.TrimSpace(manifest.NoticeID) == "" || manifest.Year != expectedYear || len(manifest.Holidays)+len(manifest.Workdays) == 0 {
		return Manifest{}, ErrInvalidManifest
	}
	seen := make(map[string]struct{}, len(manifest.Holidays)+len(manifest.Workdays))
	for _, dates := range [][]string{manifest.Holidays, manifest.Workdays} {
		for _, date := range dates {
			if !domain.ValidateWorkCalendarDate(date, manifest.Year) {
				return Manifest{}, ErrInvalidManifest
			}
			if _, duplicate := seen[date]; duplicate {
				return Manifest{}, ErrInvalidManifest
			}
			seen[date] = struct{}{}
		}
	}
	return manifest, nil
}

func ImportManifest(store Store, manifest Manifest, dryRun bool) (ImportSummary, error) {
	days := manifestDays(manifest)
	existing, err := store.ListWorkCalendarYear(manifest.Year)
	if err != nil {
		return ImportSummary{}, err
	}
	byDate := make(map[string]domain.WorkCalendarDay, len(existing))
	for _, day := range existing {
		byDate[day.Date] = day
	}
	var summary ImportSummary
	for _, day := range days {
		current, found := byDate[day.Date]
		switch {
		case !found:
			summary.Add++
		case current.OfficialKind == day.Kind && current.Source == day.Source && current.SourceRef == day.SourceRef && current.Year == day.Year:
			summary.Unchanged++
		default:
			summary.Update++
		}
	}
	if !dryRun {
		if _, err := store.UpsertOfficialWorkCalendar(days); err != nil {
			return ImportSummary{}, err
		}
	}
	return summary, nil
}

func manifestDays(manifest Manifest) []domain.WorkCalendarDay {
	days := make([]domain.WorkCalendarDay, 0, len(manifest.Holidays)+len(manifest.Workdays))
	appendDays := func(dates []string, kind string) {
		for _, date := range dates {
			days = append(days, domain.WorkCalendarDay{Date: date, Kind: kind, OfficialKind: kind, Source: domain.WorkCalendarSourceOfficial, SourceRef: manifest.SourceURL, Year: manifest.Year})
		}
	}
	appendDays(manifest.Holidays, domain.WorkCalendarKindHoliday)
	appendDays(manifest.Workdays, domain.WorkCalendarKindWorkday)
	sort.Slice(days, func(i, j int) bool { return days[i].Date < days[j].Date })
	return days
}
