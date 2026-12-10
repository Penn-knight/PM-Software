package app

import "project-management-system/backend/internal/domain"

// Ancestors describe the navigation path only. They must not be added to the
// store's visible-list set, which is also used to authorize mutations.
type taskListNavigationItem struct {
	domain.TaskList
	NavigationOnly bool `json:"navigation_only,omitempty"`
}

func taskListNavigation(visible, all []domain.TaskList) []taskListNavigationItem {
	byID := make(map[int64]domain.TaskList, len(all))
	for _, item := range all {
		byID[item.ID] = item
	}
	items := make(map[int64]taskListNavigationItem, len(visible))
	for _, item := range visible {
		items[item.ID] = taskListNavigationItem{TaskList: item}
	}
	for _, item := range visible {
		seen := map[int64]bool{item.ID: true}
		for parentID := item.ParentID; parentID > 0 && !seen[parentID]; {
			seen[parentID] = true
			parent, exists := byID[parentID]
			if !exists || parent.ProjectID != item.ProjectID {
				break
			}
			if _, exists := items[parentID]; !exists {
				items[parentID] = taskListNavigationItem{TaskList: domain.TaskList{
					ID: parent.ID, ProjectID: parent.ProjectID, ParentID: parent.ParentID, Name: parent.Name,
				}, NavigationOnly: true}
			}
			parentID = parent.ParentID
		}
	}
	result := make([]taskListNavigationItem, 0, len(items))
	for _, item := range all {
		if visibleItem, exists := items[item.ID]; exists {
			result = append(result, visibleItem)
			delete(items, item.ID)
		}
	}
	// Retain readable lists if the hierarchy changes between the two reads.
	for _, item := range visible {
		if visibleItem, exists := items[item.ID]; exists {
			result = append(result, visibleItem)
			delete(items, item.ID)
		}
	}
	return result
}
