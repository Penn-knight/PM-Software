package app

import (
	"strings"
	"time"

	"project-management-system/backend/internal/domain"
	"project-management-system/backend/internal/store"
)

func (app *App) applyWorkCreationDefaults(actor domain.User, projectID int64, kind string, assigneeID *int64, startDate, dueDate *string, supplied workCreateFields, now time.Time, dateSettings map[string]store.CreateDateSettingInput) error {
	if err := applyWorkCreationDates(startDate, dueDate, supplied, now, dateSettings); err != nil {
		return err
	}
	if *assigneeID != 0 || supplied.has("assignee_id") {
		return nil
	}
	grants, err := app.store.ProjectPermissions(actor, projectID)
	if err != nil || !grants[kind+":assign"] {
		return err
	}
	directory, err := app.store.ProjectMemberDirectory([]int64{projectID})
	if err != nil {
		return err
	}
	// The single-project directory contains its members plus company super admins.
	// The web assignee picker excludes the latter and shows users in directory order.
	selectable := func(user domain.User) bool {
		return user.Status == "active" && user.CompanyRole != domain.CompanyRoleSuperAdmin
	}
	for _, user := range directory.Users {
		if user.ID == actor.ID && selectable(user) {
			*assigneeID = actor.ID
			return nil
		}
	}
	for _, user := range directory.Users {
		if selectable(user) && app.store.CanViewProject(user, projectID) {
			*assigneeID = user.ID
			break
		}
	}
	return nil
}

func applyWorkCreationDates(startDate, dueDate *string, supplied workCreateFields, now time.Time, settings map[string]store.CreateDateSettingInput) error {
	location, err := domain.ChinaLocation()
	if err != nil {
		return err
	}
	today := now.In(location)
	for key, destination := range map[string]*string{"start_date": startDate, "due_date": dueDate} {
		draft, ok := settings[key]
		if !ok {
			continue
		}
		setting, err := domain.NormalizeDateSetting(domain.DateSettingInput{
			EntityType: "task", EntityID: 1, FieldKey: key, StartAt: draft.StartAt, EndAt: draft.EndAt, RemindAt: draft.RemindAt,
		}, now)
		if err != nil {
			return err
		}
		value := setting.StartAt
		if key == "due_date" {
			value = setting.EndAt
		}
		// Rich settings are authoritative for the stored calendar-day columns.
		*destination, _, _ = strings.Cut(value, "T")
	}
	_, hasStartSetting := settings["start_date"]
	_, hasDueSetting := settings["due_date"]
	if !hasStartSetting && !supplied.has("start_date") && *startDate == "" {
		*startDate = today.Format(time.DateOnly)
	}
	if !hasDueSetting && !supplied.has("due_date") && *dueDate == "" {
		*dueDate = max(today.AddDate(0, 0, 7).Format(time.DateOnly), *startDate)
		if hasStartSetting && *dueDate == *startDate {
			// A default on the same day must accommodate a selected start time.
			settings["due_date"] = store.CreateDateSettingInput{EndAt: *dueDate + "T23:59:59+08:00"}
		}
	}
	return nil
}
