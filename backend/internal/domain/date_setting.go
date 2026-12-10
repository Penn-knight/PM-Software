package domain

import (
	"errors"
	"fmt"
	"strings"
	"time"
	_ "time/tzdata"
)

const ChinaTimezone = "Asia/Shanghai"

var chinaLocation, chinaLocationErr = time.LoadLocation(ChinaTimezone)

// ChinaLocation reuses the IANA rules when parsing local timestamps in each database row.
func ChinaLocation() (*time.Location, error) {
	return chinaLocation, chinaLocationErr
}

var (
	ErrInvalidDateSetting = errors.New("invalid date setting")
	ErrDateRange          = errors.New("date setting end is before start")
	ErrPastReminder       = errors.New("date setting reminder must be in the future")
	ErrVersionConflict    = errors.New("date setting version conflict")
)

type DateSetting struct {
	ID                   int64      `json:"id"`
	EntityType           string     `json:"entity_type"`
	EntityID             int64      `json:"entity_id"`
	FieldKey             string     `json:"field_key"`
	StartAt              string     `json:"start_at"`
	EndAt                string     `json:"end_at"`
	RemindAt             string     `json:"remind_at"`
	SetBy                int64      `json:"set_by"`
	Timezone             string     `json:"timezone"`
	Version              int64      `json:"version"`
	CreatedAt            time.Time  `json:"created_at"`
	UpdatedAt            time.Time  `json:"updated_at"`
	ReminderAttemptCount int        `json:"-"`
	ReminderProcessedAt  *time.Time `json:"-"`
}

type DateSettingInput struct {
	EntityType string `json:"entity_type"`
	EntityID   int64  `json:"entity_id"`
	FieldKey   string `json:"field_key"`
	StartAt    string `json:"start_at"`
	EndAt      string `json:"end_at"`
	RemindAt   string `json:"remind_at"`
	Version    int64  `json:"version"`
}

func NormalizeDateSetting(input DateSettingInput, now time.Time) (DateSetting, error) {
	input.EntityType = strings.TrimSpace(input.EntityType)
	input.FieldKey = strings.TrimSpace(input.FieldKey)
	if input.EntityType == "" || input.EntityID <= 0 || input.FieldKey == "" {
		return DateSetting{}, ErrInvalidDateSetting
	}
	if input.EntityType == "bug" && input.FieldKey != "start_date" && input.FieldKey != "due_date" && input.FieldKey != "closed_at" {
		return DateSetting{}, ErrInvalidDateSetting
	}

	location, err := ChinaLocation()
	if err != nil {
		return DateSetting{}, fmt.Errorf("%w: load timezone: %v", ErrInvalidDateSetting, err)
	}

	_, startText, err := normalizeDateSettingTime(input.StartAt, location)
	if err != nil {
		return DateSetting{}, err
	}
	_, endText, err := normalizeDateSettingTime(input.EndAt, location)
	if err != nil {
		return DateSetting{}, err
	}
	_, remindText, err := normalizeDateSettingTime(input.RemindAt, location)
	if err != nil {
		return DateSetting{}, err
	}

	timestamp := now.In(location)
	return DateSetting{
		EntityType: input.EntityType,
		EntityID:   input.EntityID,
		FieldKey:   input.FieldKey,
		StartAt:    startText,
		EndAt:      endText,
		RemindAt:   remindText,
		Timezone:   ChinaTimezone,
		Version:    input.Version,
		CreatedAt:  timestamp,
		UpdatedAt:  timestamp,
	}, nil
}

func normalizeDateSettingTime(value string, location *time.Location) (*time.Time, string, error) {
	value = strings.TrimSpace(value)
	if value == "" {
		return nil, "", nil
	}

	parsed, err := time.ParseInLocation("2006-01-02T15:04", value, location)
	if err != nil {
		parsed, err = time.Parse(time.RFC3339, value)
		if err != nil {
			return nil, "", fmt.Errorf("%w: invalid date-time %q", ErrInvalidDateSetting, value)
		}
	}

	parsed = parsed.In(location)
	return &parsed, parsed.Format(time.RFC3339), nil
}
