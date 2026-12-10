package domain

import "time"

type ProjectFieldOption struct {
	AllowedTransitions *[]string `json:"allowed_transitions,omitempty"`
	ID                 string    `json:"id"`
	Label              string    `json:"label"`
	Color              string    `json:"color"`
	Position           int       `json:"position"`
	Active             bool      `json:"active"`
	Semantic           string    `json:"semantic,omitempty"`
	BuiltIn            bool      `json:"built_in"`
}

type ProjectFieldConfiguration struct {
	ProjectID int64                `json:"project_id"`
	Target    string               `json:"target"`
	FieldKey  string               `json:"field_key"`
	FieldType string               `json:"field_type"`
	Version   int64                `json:"version"`
	Options   []ProjectFieldOption `json:"options"`
	UpdatedBy int64                `json:"updated_by,omitempty"`
	CreatedAt time.Time            `json:"created_at,omitempty"`
	UpdatedAt time.Time            `json:"updated_at,omitempty"`
}
