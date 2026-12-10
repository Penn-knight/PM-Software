package app

import (
	"encoding/json"
	"errors"
	"net/http"
	"time"
	_ "time/tzdata"

	"project-management-system/backend/internal/store"
)

func documentReminderTime(raw string) (string, time.Time) {
	var data struct {
		ID, Day, Time, Zone string
		WithTime, Reminder  *bool
		Offset              *int
	}
	if len(raw) > 4096 || json.Unmarshal([]byte(raw), &data) != nil || data.WithTime == nil || data.Reminder == nil || data.Offset == nil || !store.ValidDocumentReminderID(data.ID) || data.Zone == "" || data.Zone == "Local" {
		return "", time.Time{}
	}
	switch *data.Offset {
	case 0, 5, 15, 30, 60, 120, 1440, 2880, 10080:
	default:
		return "", time.Time{}
	}
	location, err := time.LoadLocation(data.Zone)
	if err != nil {
		return "", time.Time{}
	}
	offset := *data.Offset
	if !*data.WithTime {
		// All-day reminders are wall-clock appointments on a calendar day. Crossing
		// a daylight-saving transition must keep the selected local hour.
		day, err := time.Parse(time.DateOnly, data.Day)
		if err != nil {
			return "", time.Time{}
		}
		data.Day = day.AddDate(0, 0, -offset/1440).Format(time.DateOnly)
		data.Time = "09:00"
		offset = 0
	}
	const layout = "2006-01-02T15:04"
	wall := data.Day + "T" + data.Time
	at, err := time.ParseInLocation(layout, wall, location)
	if err != nil || at.Format(layout) != wall || at.Year() < 1000 {
		return "", time.Time{}
	}
	// Browser date inputs use the earlier instant when the local clock repeats.
	_, before := at.Add(-24 * time.Hour).Zone()
	_, current := at.Zone()
	if before > current {
		earlier := at.Add(-time.Duration(before-current) * time.Second)
		if earlier.In(location).Format(layout) == wall {
			at = earlier
		}
	}
	return data.ID, at.Add(-time.Duration(offset) * time.Minute).UTC()
}

func (app *App) documentReminder(w http.ResponseWriter, r *http.Request, projectID, id int64, key string) {
	user, ok := app.projectDocumentUser(w, r, projectID)
	if !ok {
		return
	}
	var input struct {
		At *time.Time `json:"remind_at"`
	}
	switch r.Method {
	case http.MethodGet, http.MethodDelete:
	case http.MethodPut:
		if decodeJSON(r, &input) != nil || input.At == nil || input.At.Nanosecond() != 0 {
			writeError(w, http.StatusBadRequest, "请选择有效的提醒时间")
			return
		}
	default:
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	at, err := app.store.DocumentReminder(projectID, id, key, user.ID, r.Method != http.MethodGet, input.At, nil)
	var revision store.ReminderFileRevision
	if errors.As(err, &revision) {
		var defs *nativeBlockDefinitions
		defs, err = app.nativeDocumentBlocks(r.Context(), string(revision))
		if err == nil {
			due, found := defs.reminders[key]
			if !found {
				err = store.ErrNotFound
			} else {
				at, err = app.store.DocumentReminder(projectID, id, key, user.ID, true, input.At, &store.NativeReminderDefinition{Revision: string(revision), Due: due})
			}
		}
	}
	if err != nil {
		writeStoreError(w, err)
		return
	}
	w.Header().Set("Cache-Control", "private, no-store")
	writeJSON(w, http.StatusOK, map[string]any{"remind_at": at})
}
