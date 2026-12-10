package domain

// Defect lists are independent of task lists, with the same hierarchy and ownership.
type BugList = TaskList
type BugGroup struct {
	ID        int64  `json:"id"`
	ProjectID int64  `json:"project_id"`
	BugListID int64  `json:"bug_list_id"`
	Name      string `json:"name"`
	CreatedBy int64  `json:"created_by"`
	SortOrder int64  `json:"sort_order"`
	BugCount  int    `json:"bug_count"`
}
