package domain

type TaskGroup struct {
	ID         int64  `json:"id"`
	ProjectID  int64  `json:"project_id"`
	TaskListID int64  `json:"task_list_id"`
	Name       string `json:"name"`
	CreatedBy  int64  `json:"created_by"`
	SortOrder  int64  `json:"sort_order"`
	TaskCount  int    `json:"task_count"`
}
