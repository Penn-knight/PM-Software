package domain

import "time"

type CalendarMember struct {
	UserID int64  `json:"user_id"`
	Role   string `json:"role"`
}

type ProjectCalendar struct {
	ID          int64            `json:"id"`
	ProjectID   int64            `json:"project_id"`
	Name        string           `json:"name"`
	Color       string           `json:"color"`
	Description string           `json:"description"`
	AvatarURL   string           `json:"avatar_url"`
	Members     []CalendarMember `json:"members"`
	CreatedBy   int64            `json:"created_by"`
	CreatedAt   time.Time        `json:"created_at"`
	UpdatedAt   time.Time        `json:"updated_at"`
}

type CalendarAttachment struct {
	ID   int64  `json:"id"`
	Name string `json:"name"`
	Size int64  `json:"size"`
	URL  string `json:"url"`
}

type CalendarEvent struct {
	ID             int64                `json:"id"`
	ProjectID      int64                `json:"project_id"`
	CalendarID     int64                `json:"calendar_id"`
	Title          string               `json:"title"`
	Icon           string               `json:"icon"`
	Category       string               `json:"category"`
	AllDay         bool                 `json:"all_day"`
	EventDate      string               `json:"event_date"`
	EndDate        string               `json:"end_date"`
	StartMinute    int                  `json:"start_minute"`
	EndMinute      int                  `json:"end_minute"`
	RepeatRule     string               `json:"repeat_rule"`
	Color          string               `json:"color"`
	Visibility     string               `json:"visibility"`
	Bucket         string               `json:"bucket"`
	Completed      bool                 `json:"completed"`
	ParticipantIDs []int64              `json:"participant_ids"`
	ActionLabel    string               `json:"action_label"`
	ActionURL      string               `json:"action_url"`
	ActionTone     string               `json:"action_tone"`
	LinkedType     string               `json:"linked_type"`
	LinkedID       int64                `json:"linked_id"`
	ReminderMin    int                  `json:"reminder_min"`
	Reminders      []int                `json:"reminders"`
	Attachments    []CalendarAttachment `json:"attachments"`
	Notes          string               `json:"notes"`
	CreatedBy      int64                `json:"created_by"`
	CreatedAt      time.Time            `json:"created_at"`
	UpdatedAt      time.Time            `json:"updated_at"`
}
