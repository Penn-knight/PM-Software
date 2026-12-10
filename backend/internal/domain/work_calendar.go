package domain

import (
	"errors"
	"strings"
	"time"
)

const (
	WorkCalendarKindHoliday    = "holiday"
	WorkCalendarKindWorkday    = "workday"
	WorkCalendarSourceOfficial = "official"
	WorkCalendarSourceAdmin    = "admin"
)

var ErrInvalidWorkCalendarDay = errors.New("invalid work calendar day")

func (day WorkCalendarDay) EffectiveKind() string {
	if day.AdminOverride && validWorkCalendarKind(day.OverrideKind) {
		return day.OverrideKind
	}
	if validWorkCalendarKind(day.OfficialKind) {
		return day.OfficialKind
	}
	return day.Kind
}

func IsWorkday(date time.Time, exceptions []WorkCalendarDay) (bool, error) {
	if date.IsZero() {
		return false, ErrInvalidWorkCalendarDay
	}
	location, err := ChinaLocation()
	if err != nil {
		return false, ErrInvalidWorkCalendarDay
	}
	local := date.In(location)
	dateText := local.Format("2006-01-02")
	var match *WorkCalendarDay
	for index := range exceptions {
		day := exceptions[index]
		parsed, parseErr := time.ParseInLocation("2006-01-02", strings.TrimSpace(day.Date), location)
		if parseErr != nil || parsed.Format("2006-01-02") != strings.TrimSpace(day.Date) || day.Year != parsed.Year() || !validWorkCalendarKind(day.Kind) || (day.OfficialKind != "" && !validWorkCalendarKind(day.OfficialKind)) || (day.AdminOverride && !validWorkCalendarKind(day.OverrideKind)) || (!day.AdminOverride && day.OverrideKind != "") {
			return false, ErrInvalidWorkCalendarDay
		}
		if day.Date == dateText {
			if match != nil {
				return false, ErrInvalidWorkCalendarDay
			}
			copy := day
			match = &copy
		}
	}
	if match != nil {
		switch match.EffectiveKind() {
		case WorkCalendarKindHoliday:
			return false, nil
		case WorkCalendarKindWorkday:
			return true, nil
		default:
			return false, ErrInvalidWorkCalendarDay
		}
	}
	weekday := local.Weekday()
	return weekday != time.Saturday && weekday != time.Sunday, nil
}

func validWorkCalendarKind(kind string) bool {
	return kind == WorkCalendarKindHoliday || kind == WorkCalendarKindWorkday
}

func ValidateWorkCalendarKind(kind string) bool {
	return validWorkCalendarKind(strings.TrimSpace(kind))
}

func ValidateWorkCalendarDate(date string, year int) bool {
	if year < 1900 || year > 9999 {
		return false
	}
	location, err := ChinaLocation()
	if err != nil {
		return false
	}
	parsed, err := time.ParseInLocation("2006-01-02", strings.TrimSpace(date), location)
	return err == nil && parsed.Format("2006-01-02") == strings.TrimSpace(date) && parsed.Year() == year
}
