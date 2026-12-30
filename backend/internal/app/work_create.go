package app

import (
	"bytes"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"time"

	"project-management-system/backend/internal/domain"
	"project-management-system/backend/internal/store"
)

var errInvalidBugFixedFields = errors.New("invalid bug fixed fields")

// Presence distinguishes an omitted field from an intentionally empty choice.
type workCreateFields map[string]json.RawMessage

func workCreationOption(options []domain.ProjectFieldOption, preferred string) string {
	var first string
	for _, option := range options {
		if !option.Active {
			continue
		}
		if option.ID == preferred {
			return preferred
		}
		if first == "" {
			first = option.ID
		}
	}
	return first
}

func (fields workCreateFields) has(key string) bool {
	_, ok := fields[key]
	return ok
}

func decodeWorkCreate(r *http.Request, input any) (workCreateFields, error) {
	var raw json.RawMessage
	if err := decodeJSON(r, &raw); err != nil {
		return nil, err
	}
	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(input); err != nil {
		return nil, err
	}
	var fields workCreateFields
	if err := json.Unmarshal(raw, &fields); err != nil {
		return nil, err
	}
	// encoding/json also accepts case-insensitive struct field names.
	for key := range fields {
		if lower := strings.ToLower(key); lower != key {
			fields[lower] = fields[key]
		}
	}
	return fields, nil
}

func (app *App) createTaskWithDefaults(input store.CreateTaskInput, actor domain.User, supplied workCreateFields) (domain.Task, error) {
	if supplied.has("start_date") && input.StartDate == "" {
		// A blank start submitted without a date picker is also an explicit clear.
		if input.DateSettings == nil {
			input.DateSettings = make(map[string]store.CreateDateSettingInput)
		}
		if _, exists := input.DateSettings["start_date"]; !exists {
			input.DateSettings["start_date"] = store.CreateDateSettingInput{}
		}
	}
	if err := app.applyWorkCreationDefaults(actor, input.ProjectID, "task", &input.AssigneeID, &input.StartDate, &input.DueDate, supplied, time.Now(), input.DateSettings); err != nil {
		return domain.Task{}, err
	}
	return app.store.CreateTask(input, actor)
}

func (app *App) createBugWithDefaults(input store.CreateBugInput, actor domain.User, supplied workCreateFields, listName string) (domain.Bug, error) {
	if err := app.applyBugCreationFieldDefaults(&input, actor, listName, supplied); err != nil {
		return domain.Bug{}, err
	}
	if err := app.applyWorkCreationDefaults(actor, input.ProjectID, "bug", &input.AssigneeID, &input.StartDate, &input.DueDate, supplied, time.Now(), nil); err != nil {
		return domain.Bug{}, err
	}
	return app.store.CreateBug(input, actor)
}
