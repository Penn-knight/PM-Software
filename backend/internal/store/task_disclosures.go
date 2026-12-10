package store

import "fmt"

// Only expanded items need a row. An untouched or explicitly collapsed item is closed.
type TaskDisclosure struct {
	Kind   string `json:"kind"`
	ListID int64  `json:"list_id"`
	ItemID int64  `json:"item_id"`
}

func (s *MemoryStore) ExpandedTaskDisclosures(userID, projectID int64) ([]TaskDisclosure, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	items := s.taskDisclosures[[2]int64{userID, projectID}]
	result := make([]TaskDisclosure, 0, len(items))
	for item := range items {
		result = append(result, item)
	}
	return result, nil
}

func (s *MemoryStore) SetTaskDisclosure(userID, projectID int64, item TaskDisclosure, expanded bool) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	scope := [2]int64{userID, projectID}
	if !expanded {
		delete(s.taskDisclosures[scope], item)
		return nil
	}
	if s.taskDisclosures == nil {
		s.taskDisclosures = make(map[[2]int64]map[TaskDisclosure]bool)
	}
	if s.taskDisclosures[scope] == nil {
		s.taskDisclosures[scope] = make(map[TaskDisclosure]bool)
	}
	s.taskDisclosures[scope][item] = true
	return nil
}

func (s *MySQLCLIStore) ExpandedTaskDisclosures(userID, projectID int64) ([]TaskDisclosure, error) {
	rows, err := s.queryRows(fmt.Sprintf("SELECT kind,list_id,item_id FROM user_task_disclosures WHERE user_id=%d AND project_id=%d", userID, projectID))
	if err != nil {
		return nil, err
	}
	items := make([]TaskDisclosure, 0, len(rows))
	for _, row := range rows {
		items = append(items, TaskDisclosure{Kind: row["kind"], ListID: toInt64(row["list_id"]), ItemID: toInt64(row["item_id"])})
	}
	return items, nil
}

func (s *MySQLCLIStore) SetTaskDisclosure(userID, projectID int64, item TaskDisclosure, expanded bool) error {
	var query string
	if expanded {
		query = fmt.Sprintf("INSERT INTO user_task_disclosures (user_id,project_id,kind,list_id,item_id) VALUES (%d,%d,%s,%d,%d) ON DUPLICATE KEY UPDATE item_id=%d", userID, projectID, sqlString(item.Kind), item.ListID, item.ItemID, item.ItemID)
	} else {
		query = fmt.Sprintf("DELETE FROM user_task_disclosures WHERE user_id=%d AND project_id=%d AND kind=%s AND list_id=%d AND item_id=%d", userID, projectID, sqlString(item.Kind), item.ListID, item.ItemID)
	}
	_, err := s.queryRows(query)
	return err
}
