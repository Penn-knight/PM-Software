package store

import (
	"errors"
	"fmt"
	"project-management-system/backend/internal/domain"
	"strings"
	"time"
)

func commentEditable(c domain.Comment, actor domain.User) bool {
	return c.AuthorID == actor.ID || actor.CompanyRole == "admin"
}
func (store *MemoryStore) UpdateComment(id int64, content string, actor domain.User) (domain.Comment, error) {
	store.mu.Lock()
	defer store.mu.Unlock()
	c, ok := store.comments[id]
	if !ok {
		return c, ErrNotFound
	}
	if !commentEditable(c, actor) {
		return c, errors.New("无权编辑此评论")
	}
	if strings.TrimSpace(content) == "" {
		return c, errors.New("评论不能为空")
	}
	oldContent := c.Content
	c.Content = strings.TrimSpace(content)
	c.UpdatedAt = time.Now().UTC()
	store.comments[id] = c
	if c.TargetType == "task" && oldContent != c.Content {
		store.appendActivityLocked(c.ProjectID, actor.ID, "task", c.TargetID, "comment_updated", oldContent, c.Content)
	}
	return c, nil
}
func (store *MemoryStore) DeleteComment(id int64, actor domain.User) error {
	store.mu.Lock()
	defer store.mu.Unlock()
	c, ok := store.comments[id]
	if !ok {
		return ErrNotFound
	}
	if !commentEditable(c, actor) {
		return errors.New("无权删除此评论")
	}
	for _, child := range store.comments {
		if child.ParentID == id {
			return errors.New("请先删除该评论下的回复")
		}
	}
	delete(store.comments, id)
	store.adjustWorkItemCommentCountLocked(c, -1)
	if c.TargetType == "task" {
		store.appendActivityLocked(c.ProjectID, actor.ID, "task", c.TargetID, "comment_deleted", c.Content, "")
	}
	return nil
}
func (store *MySQLCLIStore) UpdateComment(id int64, content string, actor domain.User) (domain.Comment, error) {
	c, err := store.commentByIDWithAttachments(id)
	if err != nil {
		return c, err
	}
	if !commentEditable(c, actor) {
		return c, errors.New("无权编辑此评论")
	}
	if strings.TrimSpace(content) == "" {
		return c, errors.New("评论不能为空")
	}
	if err = store.execOnly(fmt.Sprintf("UPDATE comments SET content=%s, updated_at=UTC_TIMESTAMP() WHERE id=%d AND deleted_at IS NULL", sqlString(strings.TrimSpace(content)), id)); err != nil {
		return c, err
	}
	if c.TargetType == "task" && c.Content != strings.TrimSpace(content) {
		store.appendActivity(c.ProjectID, actor.ID, "task", c.TargetID, "comment_updated", c.Content, strings.TrimSpace(content))
	}
	return store.commentByIDWithAttachments(id)
}
func (store *MySQLCLIStore) DeleteComment(id int64, actor domain.User) error {
	c, err := store.commentByIDWithAttachments(id)
	if err != nil {
		return err
	}
	if !commentEditable(c, actor) {
		return errors.New("无权删除此评论")
	}
	rows, err := store.queryRows(fmt.Sprintf("SELECT id FROM comments WHERE parent_id=%d AND deleted_at IS NULL LIMIT 1", id))
	if err != nil {
		return err
	}
	if len(rows) > 0 {
		return errors.New("请先删除该评论下的回复")
	}
	err = store.execOnly(fmt.Sprintf("UPDATE comments SET deleted_at=UTC_TIMESTAMP() WHERE id=%d", id))
	if err == nil && c.TargetType == "task" {
		store.appendActivity(c.ProjectID, actor.ID, "task", c.TargetID, "comment_deleted", c.Content, "")
	}
	return err
}
