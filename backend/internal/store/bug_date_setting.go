package store

import (
	"fmt"
	"project-management-system/backend/internal/domain"
)

// Validate dates when they actually change. Historical inconsistent dates must
// not block an unrelated PATCH (for example selecting or clearing a version).
// Both stores use this rule; unchanged dates remain untouched.
func normalizeBugUpdateDates(bug domain.Bug, input UpdateBugInput) (string, string, error) {
	start, due := bug.StartDate, bug.DueDate
	if input.StartDate != nil {
		start = *input.StartDate
	}
	if input.DueDate != nil {
		due = *input.DueDate
	}
	if start == bug.StartDate && due == bug.DueDate {
		return start, due, nil
	}
	return normalizeBugDates(start, due)
}

func bugDateReminderLockSQL(bugID int64) []string {
	return []string{
		fmt.Sprintf("SELECT project_id, assignee_id, status INTO @reminder_project_id, @reminder_entity_user_id, @reminder_entity_status FROM bugs WHERE id = %d AND deleted_at IS NULL FOR UPDATE", bugID),
		"SELECT GROUP_CONCAT(id ORDER BY id) INTO @reminder_member_locks FROM project_members WHERE project_id = @reminder_project_id FOR UPDATE",
	}
}

func bugDateReminderRelationshipSQL(bugID int64) string {
	return fmt.Sprintf("EXISTS (SELECT 1 FROM bugs b WHERE b.id = %d AND b.deleted_at IS NULL AND b.status NOT IN ('verified','closed','rejected') AND (b.assignee_id = u.id OR (b.assignee_id = 0 AND ds.set_by = u.id)))", bugID)
}

func dateReminderBugComplete(bug domain.Bug) bool {
	return bug.Status == domain.BugStatusVerified || bug.Status == domain.BugStatusClosed || bug.Status == domain.BugStatusRejected
}

// Older bug PATCH clients still send calendar dates. Keep persisted settings
// current, while preserving precise times when the calendar date did not change.
func (store *MemoryStore) syncBugLegacyDateSettingsLocked(bug domain.Bug) {
	for field, date := range map[string]string{"start_date": bug.StartDate, "due_date": bug.DueDate} {
		key := dateSettingKey{entityType: "bug", entityID: bug.ID, fieldKey: field}
		setting, ok := store.dateSettings[key]
		if !ok {
			continue
		}
		value := setting.EndAt
		if field == "start_date" {
			value = setting.StartAt
		}
		if dateSettingCalendarDate(value) == date {
			continue
		}
		if field == "start_date" {
			setting.StartAt = legacyDateSettingMidnight(date)
		} else {
			setting.EndAt = legacyDateSettingMidnight(date)
		}
		setting.Version++
		setting.SetBy = bug.UpdatedBy
		setting.UpdatedAt = bug.UpdatedAt
		if date == "" {
			setting.RemindAt = ""
			setting.ReminderAttemptCount = 0
			setting.ReminderProcessedAt = nil
			for id, delivery := range store.dateReminderDeliveries {
				if delivery.DateSettingID == setting.ID {
					delete(store.dateReminderDeliveries, id)
				}
			}
		}
		store.dateSettings[key] = setting
	}
}

func bugLegacyDateSettingsSyncSQL(bugID int64) []string {
	parts := make([]string, 0, 3)
	for _, field := range []struct{ key, column string }{{"start_date", "start_at"}, {"due_date", "end_at"}} {
		parts = append(parts, fmt.Sprintf("UPDATE date_settings ds JOIN bugs b ON b.id = ds.entity_id AND b.deleted_at IS NULL SET ds.%s = TIMESTAMP(b.%s), ds.remind_at = IF(b.%s IS NULL, NULL, ds.remind_at), ds.reminder_attempt_count = IF(b.%s IS NULL, 0, ds.reminder_attempt_count), ds.reminder_processed_at = IF(b.%s IS NULL, NULL, ds.reminder_processed_at), ds.set_by = b.updated_by, ds.version = ds.version + 1 WHERE ds.entity_type = 'bug' AND ds.entity_id = %d AND ds.field_key = '%s' AND NOT (DATE(ds.%s) <=> b.%s)", field.column, field.key, field.key, field.key, field.key, bugID, field.key, field.column, field.key))
	}
	parts = append(parts, fmt.Sprintf("DELETE drd FROM date_reminder_deliveries drd JOIN date_settings ds ON ds.id = drd.date_setting_id WHERE ds.entity_type = 'bug' AND ds.entity_id = %d AND ds.remind_at IS NULL", bugID))
	return parts
}
