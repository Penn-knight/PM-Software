package store

import (
	"fmt"
	"project-management-system/backend/internal/domain"
	"strings"
	"time"
)

type WorkItemFollowers struct {
	ProjectID    int64   `json:"project_id"`
	FollowerIDs  []int64 `json:"follower_ids"`
	AutomaticIDs []int64 `json:"automatic_ids"`
	CanEdit      bool    `json:"can_edit"`
}

func (store *MemoryStore) WorkItemFollowers(kind string, id int64, actor domain.User) (WorkItemFollowers, error) {
	store.mu.RLock()
	defer store.mu.RUnlock()
	var projectID, creator, assignee int64
	var ids []int64
	if kind == "task" {
		item, ok := store.taskByIDLocked(id)
		if !ok {
			return WorkItemFollowers{}, ErrNotFound
		}
		projectID, creator, assignee, ids = item.ProjectID, item.CreatedBy, item.AssigneeID, item.FollowerIDs
		ids = nil
		for followerID := range store.taskFollowers[id] {
			ids = append(ids, followerID)
		}
	} else if kind == "bug" {
		item, ok := store.bugByIDLocked(id)
		if !ok {
			return WorkItemFollowers{}, ErrNotFound
		}
		projectID, creator, assignee, ids = item.ProjectID, item.CreatedBy, item.AssigneeID, store.bugFollowers[id]
	} else {
		return WorkItemFollowers{}, ErrNotFound
	}
	if !store.canViewProjectLocked(actor, projectID) {
		return WorkItemFollowers{}, ErrUnauthorized
	}
	automatic := uniquePositiveIDs([]int64{creator})
	return WorkItemFollowers{projectID, uniquePositiveIDs(append(append([]int64{}, ids...), automatic...)), automatic, store.canUpdateWorkItemLocked(actor, projectID, assignee)}, nil
}

func (store *MySQLCLIStore) WorkItemFollowers(kind string, id int64, actor domain.User) (WorkItemFollowers, error) {
	var projectID, creator, assignee int64
	var ids []int64
	if kind == "task" {
		item, ok := store.TaskByID(id)
		if !ok {
			return WorkItemFollowers{}, ErrNotFound
		}
		projectID, creator, assignee, ids = item.ProjectID, item.CreatedBy, item.AssigneeID, item.FollowerIDs
	} else if kind == "bug" {
		item, ok := store.BugByID(id)
		if !ok {
			return WorkItemFollowers{}, ErrNotFound
		}
		projectID, creator, assignee = item.ProjectID, item.CreatedBy, item.AssigneeID
	} else {
		return WorkItemFollowers{}, ErrNotFound
	}
	if !store.CanViewProject(actor, projectID) {
		return WorkItemFollowers{}, ErrUnauthorized
	}
	if kind == "bug" {
		rows, err := store.queryRows(fmt.Sprintf("SELECT user_id FROM bug_followers WHERE bug_id = %d ORDER BY user_id", id))
		if err != nil {
			return WorkItemFollowers{}, err
		}
		for _, row := range rows {
			ids = append(ids, toInt64(row["user_id"]))
		}
	}
	automatic := uniquePositiveIDs([]int64{creator})
	return WorkItemFollowers{projectID, uniquePositiveIDs(append(ids, automatic...)), automatic, store.canUpdateWorkItem(actor, projectID, assignee)}, nil
}

func (store *MemoryStore) UpdateBugFollowers(id int64, ids []int64, actor domain.User) error {
	store.mu.Lock()
	defer store.mu.Unlock()
	item, ok := store.bugByIDLocked(id)
	if !ok {
		return ErrNotFound
	}
	if !store.canViewProjectLocked(actor, item.ProjectID) || !store.canUpdateWorkItemLocked(actor, item.ProjectID, item.AssigneeID) {
		return ErrUnauthorized
	}
	ids = uniquePositiveIDs(ids)
	existing := make(map[int64]bool)
	for _, userID := range store.bugFollowers[id] {
		existing[userID] = true
	}
	for _, userID := range ids {
		if userID == item.CreatedBy || existing[userID] {
			continue
		}
		record, ok := store.users[userID]
		if !ok || record.User.Status != "active" || !store.isMemberLocked(item.ProjectID, userID) {
			return ErrUnauthorized
		}
	}
	if store.bugFollowers == nil {
		store.bugFollowers = make(map[int64][]int64)
	}
	before := uniquePositiveIDs(append(append([]int64{}, store.bugFollowers[id]...), item.CreatedBy))
	store.bugFollowers[id] = uniquePositiveIDs(append(ids, item.CreatedBy))
	change := changedFields(item.ProjectID, actor.ID, "bug", id, store.appendActivityLocked)
	change("followers_changed", activityJSON(before), activityJSON(store.bugFollowers[id]))
	return nil
}

func (store *MemoryStore) UpdateTaskFollowers(id int64, ids []int64, actor domain.User) error {
	store.mu.Lock()
	defer store.mu.Unlock()
	item, ok := store.taskByIDLocked(id)
	if !ok {
		return ErrNotFound
	}
	if !store.canViewProjectLocked(actor, item.ProjectID) || !store.canUpdateWorkItemLocked(actor, item.ProjectID, item.AssigneeID) {
		return ErrUnauthorized
	}
	for _, userID := range uniquePositiveIDs(ids) {
		if userID == item.CreatedBy {
			continue
		}
		if _, exists := store.taskFollowers[id][userID]; exists {
			continue
		}
		record, ok := store.users[userID]
		if !ok || record.User.Status != "active" || !store.isMemberLocked(item.ProjectID, userID) {
			return ErrUnauthorized
		}
	}
	if store.taskFollowers == nil {
		store.taskFollowers = make(map[int64]map[int64]domain.TaskFollower)
	}
	before := item
	store.hydrateTaskFollowersLocked(&before)
	store.taskFollowers[id] = make(map[int64]domain.TaskFollower)
	for _, userID := range uniquePositiveIDs(append(append([]int64{}, ids...), item.CreatedBy)) {
		store.taskFollowers[id][userID] = domain.TaskFollower{TaskID: id, UserID: userID, CreatedAt: time.Now()}
	}
	store.hydrateTaskFollowersLocked(&item)
	appendTaskFieldActivity(before, item, actor, nil, store.appendActivityLocked)
	return nil
}

func buildWorkItemFollowersSQL(task bool, id int64, ids []int64, actor domain.User) string {
	entity, followers, key := "bugs", "bug_followers", "bug_id"
	if task {
		entity, followers, key = "tasks", "task_followers", "task_id"
	}
	parts := []string{
		"START TRANSACTION",
		"SET @follow_project = NULL, @follow_creator = NULL, @follow_assignee = NULL, @follow_role = NULL, @follow_company_role = NULL",
		fmt.Sprintf("SELECT project_id, created_by, assignee_id INTO @follow_project, @follow_creator, @follow_assignee FROM %s WHERE id = %d AND deleted_at IS NULL FOR UPDATE", entity, id),
		fmt.Sprintf("SELECT company_role INTO @follow_company_role FROM users WHERE id = %d AND status = 'active' AND deleted_at IS NULL FOR UPDATE", actor.ID),
		fmt.Sprintf("SELECT role INTO @follow_role FROM project_members WHERE project_id = @follow_project AND user_id = %d FOR UPDATE", actor.ID),
		fmt.Sprintf("SET @follow_allowed = (@follow_project IS NOT NULL AND @follow_company_role IS NOT NULL AND (@follow_company_role IN ('admin','super_admin') OR (@follow_role IS NOT NULL AND (@follow_role = 'owner' OR @follow_assignee = %d))))", actor.ID),
		"SET @follow_valid = 1",
	}
	for _, userID := range uniquePositiveIDs(ids) {
		// Existing followers may remain after leaving the project; new additions require active membership.
		parts = append(parts, fmt.Sprintf("SET @follow_valid = @follow_valid AND (%d = @follow_creator OR EXISTS (SELECT 1 FROM %s f WHERE f.%s = %d AND f.user_id = %d) OR EXISTS (SELECT 1 FROM project_members pm JOIN users u ON u.id = pm.user_id WHERE pm.project_id = @follow_project AND pm.user_id = %d AND u.status = 'active' AND u.deleted_at IS NULL))", userID, followers, key, id, userID, userID))
	}
	parts = append(parts, replaceFollowersSQL(task, id, ids, actor.ID, "@follow_project", "@follow_creator", "@follow_allowed = 1 AND @follow_valid = 1")...)
	parts = append(parts, "SELECT @follow_project IS NOT NULL AS entity_exists, COALESCE(@follow_allowed AND @follow_valid,0) AS allowed", "COMMIT")
	return strings.Join(parts, "; ") + ";"
}

// The caller holds the work-item row lock so the audit snapshots and follower edits commit together.
func replaceFollowersSQL(task bool, id int64, ids []int64, actorID int64, project, creator, allowed string) []string {
	kind := "bug"
	if task {
		kind = "task"
	}
	followers, key := kind+"_followers", kind+"_id"
	snapshot := fmt.Sprintf("(SELECT COALESCE(JSON_ARRAYAGG(user_id),JSON_ARRAY()) FROM (SELECT user_id FROM %s WHERE %s=%d UNION SELECT %s WHERE %s>0) AS members)", followers, key, id, creator, creator)
	parts := []string{"SET @old_followers=" + snapshot, fmt.Sprintf("DELETE FROM %s WHERE %s = %d AND %s", followers, key, id, allowed)}
	for _, userID := range uniquePositiveIDs(ids) {
		parts = append(parts, fmt.Sprintf("INSERT INTO %s (%s,user_id) SELECT %d,%d WHERE %s", followers, key, id, userID, allowed))
	}
	return append(parts, fmt.Sprintf("INSERT IGNORE INTO %s (%s,user_id) SELECT %d,%s WHERE %s AND %s > 0", followers, key, id, creator, allowed, creator),
		"SET @new_followers="+snapshot,
		fmt.Sprintf("INSERT INTO activity_logs (project_id,actor_id,target_type,target_id,action,old_value,new_value) SELECT %s,%d,'%s',%d,'followers_changed',@old_followers,@new_followers WHERE %s AND NOT (JSON_CONTAINS(@old_followers,@new_followers) AND JSON_CONTAINS(@new_followers,@old_followers))", project, actorID, kind, id, allowed))
}

func (store *MySQLCLIStore) UpdateBugFollowers(id int64, ids []int64, actor domain.User) error {
	return store.updateFollowersSQL(buildWorkItemFollowersSQL(false, id, ids, actor))
}

func (store *MySQLCLIStore) UpdateTaskFollowers(id int64, ids []int64, actor domain.User) error {
	return store.updateFollowersSQL(buildWorkItemFollowersSQL(true, id, ids, actor))
}
func (store *MySQLCLIStore) updateFollowersSQL(sql string) error {
	rows, err := store.queryRows(sql)
	if err != nil {
		return err
	}
	if len(rows) == 0 || toInt64(rows[0]["entity_exists"]) != 1 {
		return ErrNotFound
	}
	if toInt64(rows[0]["allowed"]) != 1 {
		return ErrUnauthorized
	}
	return nil
}
