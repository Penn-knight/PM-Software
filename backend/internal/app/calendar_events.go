package app

import (
	"net/http"
	"strconv"

	"project-management-system/backend/internal/domain"
	"project-management-system/backend/internal/store"
)

func (app *App) projectCalendarEvents(w http.ResponseWriter, r *http.Request, projectID int64, tail []string) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	if len(tail) == 0 {
		switch r.Method {
		case http.MethodGet:
			events, err := app.store.ListCalendarEvents(projectID, user)
			if err != nil {
				writeStoreError(w, err)
				return
			}
			writeJSON(w, http.StatusOK, map[string]any{"events": events})
		case http.MethodPost:
			var req struct {
				CalendarID     int64                       `json:"calendar_id"`
				Title          string                      `json:"title"`
				Icon           string                      `json:"icon"`
				Category       string                      `json:"category"`
				AllDay         bool                        `json:"all_day"`
				EventDate      string                      `json:"event_date"`
				EndDate        string                      `json:"end_date"`
				StartMinute    int                         `json:"start_minute"`
				EndMinute      int                         `json:"end_minute"`
				RepeatRule     string                      `json:"repeat_rule"`
				Color          string                      `json:"color"`
				Visibility     string                      `json:"visibility"`
				Bucket         string                      `json:"bucket"`
				Completed      bool                        `json:"completed"`
				ParticipantIDs []int64                     `json:"participant_ids"`
				ActionLabel    string                      `json:"action_label"`
				ActionURL      string                      `json:"action_url"`
				ActionTone     string                      `json:"action_tone"`
				LinkedType     string                      `json:"linked_type"`
				LinkedID       int64                       `json:"linked_id"`
				ReminderMin    int                         `json:"reminder_min"`
				Reminders      []int                       `json:"reminders"`
				Attachments    []domain.CalendarAttachment `json:"attachments"`
				Notes          string                      `json:"notes"`
			}
			if err := decodeJSON(r, &req); err != nil {
				writeError(w, http.StatusBadRequest, "invalid json")
				return
			}
			ev, err := app.store.CreateCalendarEvent(store.CreateCalendarEventInput{
				ProjectID:      projectID,
				CalendarID:     req.CalendarID,
				Title:          req.Title,
				Icon:           req.Icon,
				Category:       req.Category,
				AllDay:         req.AllDay,
				EventDate:      req.EventDate,
				EndDate:        req.EndDate,
				StartMinute:    req.StartMinute,
				EndMinute:      req.EndMinute,
				RepeatRule:     req.RepeatRule,
				Color:          req.Color,
				Visibility:     req.Visibility,
				Bucket:         req.Bucket,
				Completed:      req.Completed,
				ParticipantIDs: req.ParticipantIDs,
				ActionLabel:    req.ActionLabel,
				ActionURL:      req.ActionURL,
				ActionTone:     req.ActionTone,
				LinkedType:     req.LinkedType,
				LinkedID:       req.LinkedID,
				ReminderMin:    req.ReminderMin,
				Reminders:      req.Reminders,
				Attachments:    req.Attachments,
				Notes:          req.Notes,
			}, user)
			if err != nil {
				writeStoreError(w, err)
				return
			}
			writeJSON(w, http.StatusCreated, map[string]any{"event": ev})
		default:
			writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		}
		return
	}
	if len(tail) == 1 {
		eventID, err := strconv.ParseInt(tail[0], 10, 64)
		if err != nil || eventID <= 0 {
			writeError(w, http.StatusBadRequest, "invalid calendar event id")
			return
		}
		switch r.Method {
		case http.MethodPatch:
			var req struct {
				CalendarID     *int64                       `json:"calendar_id"`
				Title          *string                      `json:"title"`
				Icon           *string                      `json:"icon"`
				Category       *string                      `json:"category"`
				AllDay         *bool                        `json:"all_day"`
				EventDate      *string                      `json:"event_date"`
				EndDate        *string                      `json:"end_date"`
				StartMinute    *int                         `json:"start_minute"`
				EndMinute      *int                         `json:"end_minute"`
				RepeatRule     *string                      `json:"repeat_rule"`
				Color          *string                      `json:"color"`
				Visibility     *string                      `json:"visibility"`
				Bucket         *string                      `json:"bucket"`
				Completed      *bool                        `json:"completed"`
				ParticipantIDs *[]int64                     `json:"participant_ids"`
				ActionLabel    *string                      `json:"action_label"`
				ActionURL      *string                      `json:"action_url"`
				ActionTone     *string                      `json:"action_tone"`
				LinkedType     *string                      `json:"linked_type"`
				LinkedID       *int64                       `json:"linked_id"`
				ReminderMin    *int                         `json:"reminder_min"`
				Reminders      *[]int                       `json:"reminders"`
				Attachments    *[]domain.CalendarAttachment `json:"attachments"`
				Notes          *string                      `json:"notes"`
			}
			if err := decodeJSON(r, &req); err != nil {
				writeError(w, http.StatusBadRequest, "invalid json")
				return
			}
			ev, err := app.store.UpdateCalendarEvent(projectID, eventID, store.UpdateCalendarEventInput{
				CalendarID:     req.CalendarID,
				Title:          req.Title,
				Icon:           req.Icon,
				Category:       req.Category,
				AllDay:         req.AllDay,
				EventDate:      req.EventDate,
				EndDate:        req.EndDate,
				StartMinute:    req.StartMinute,
				EndMinute:      req.EndMinute,
				RepeatRule:     req.RepeatRule,
				Color:          req.Color,
				Visibility:     req.Visibility,
				Bucket:         req.Bucket,
				Completed:      req.Completed,
				ParticipantIDs: req.ParticipantIDs,
				ActionLabel:    req.ActionLabel,
				ActionURL:      req.ActionURL,
				ActionTone:     req.ActionTone,
				LinkedType:     req.LinkedType,
				LinkedID:       req.LinkedID,
				ReminderMin:    req.ReminderMin,
				Reminders:      req.Reminders,
				Attachments:    req.Attachments,
				Notes:          req.Notes,
			}, user)
			if err != nil {
				writeStoreError(w, err)
				return
			}
			writeJSON(w, http.StatusOK, map[string]any{"event": ev})
		case http.MethodDelete:
			if err := app.store.DeleteCalendarEvent(projectID, eventID, user); err != nil {
				writeStoreError(w, err)
				return
			}
			writeJSON(w, http.StatusOK, map[string]any{"deleted": true})
		default:
			writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		}
		return
	}
	writeError(w, http.StatusNotFound, "not found")
}

func (app *App) projectCalendars(w http.ResponseWriter, r *http.Request, projectID int64, tail []string) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	if len(tail) == 0 {
		switch r.Method {
		case http.MethodGet:
			calendars, err := app.store.ListProjectCalendars(projectID, user)
			if err != nil {
				writeStoreError(w, err)
				return
			}
			writeJSON(w, http.StatusOK, map[string]any{"calendars": calendars})
		case http.MethodPost:
			var req struct {
				Name        string                  `json:"name"`
				Color       string                  `json:"color"`
				Description string                  `json:"description"`
				AvatarURL   string                  `json:"avatar_url"`
				Members     []domain.CalendarMember `json:"members"`
			}
			if err := decodeJSON(r, &req); err != nil {
				writeError(w, http.StatusBadRequest, "invalid json")
				return
			}
			cal, err := app.store.CreateProjectCalendar(store.CreateProjectCalendarInput{
				ProjectID:   projectID,
				Name:        req.Name,
				Color:       req.Color,
				Description: req.Description,
				AvatarURL:   req.AvatarURL,
				Members:     req.Members,
			}, user)
			if err != nil {
				writeStoreError(w, err)
				return
			}
			writeJSON(w, http.StatusCreated, map[string]any{"calendar": cal})
		default:
			writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		}
		return
	}
	if len(tail) == 1 {
		calendarID, err := strconv.ParseInt(tail[0], 10, 64)
		if err != nil || calendarID <= 0 {
			writeError(w, http.StatusBadRequest, "invalid calendar id")
			return
		}
		switch r.Method {
		case http.MethodPatch:
			var req struct {
				Name        *string                  `json:"name"`
				Color       *string                  `json:"color"`
				Description *string                  `json:"description"`
				AvatarURL   *string                  `json:"avatar_url"`
				Members     *[]domain.CalendarMember `json:"members"`
			}
			if err := decodeJSON(r, &req); err != nil {
				writeError(w, http.StatusBadRequest, "invalid json")
				return
			}
			cal, err := app.store.UpdateProjectCalendar(projectID, calendarID, store.UpdateProjectCalendarInput{
				Name:        req.Name,
				Color:       req.Color,
				Description: req.Description,
				AvatarURL:   req.AvatarURL,
				Members:     req.Members,
			}, user)
			if err != nil {
				writeStoreError(w, err)
				return
			}
			writeJSON(w, http.StatusOK, map[string]any{"calendar": cal})
		case http.MethodDelete:
			if err := app.store.DeleteProjectCalendar(projectID, calendarID, user); err != nil {
				writeStoreError(w, err)
				return
			}
			writeJSON(w, http.StatusOK, map[string]any{"deleted": true})
		default:
			writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		}
		return
	}
	writeError(w, http.StatusNotFound, "not found")
}
