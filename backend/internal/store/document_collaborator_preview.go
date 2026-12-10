package store

import (
	"errors"
	"fmt"
	"sort"
	"strconv"
)

type CollaboratorIdentity struct {
	ID          int64  `json:"id"`
	DisplayName string `json:"display_name"`
	Username    string `json:"username"`
	AvatarURL   string `json:"avatar_url,omitempty"`
}

type CollaboratorPreview struct {
	Preview []CollaboratorIdentity `json:"preview"`
	Count   int                    `json:"count"`
}

func (s *MemoryStore) DocumentCollaboratorPreview(projectID, id, actorID int64) (CollaboratorPreview, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	result := CollaboratorPreview{Preview: []CollaboratorIdentity{}}
	file, ok := s.attachments[id]
	if !ok || file.ProjectID != projectID || file.TargetType != "document" {
		return result, ErrNotFound
	}
	if !s.documentAccessLocked(file, actorID).CanManage {
		return result, ErrUnauthorized
	}
	granted := map[int64]bool{file.UploadedBy: true}
	addMembers := func(grants map[int64]DocumentGrant) {
		for memberID, grant := range grants {
			if m, active := s.activeDocumentMemberLocked(projectID, memberID); active && grant.access().CanRead {
				granted[m.UserID] = true
			}
		}
	}
	addMembers(s.documentCollaborators[id])
	for path := file.DocumentPath; !rootDocumentPath(path); path = documentParent(path) {
		folder := s.documentFolders[documentFolderKey{projectID, path}]
		if folder == nil {
			continue
		}
		if _, eligible := s.documentMemberLocked(projectID, folder.CreatedBy); eligible {
			granted[folder.CreatedBy] = true
		}
		addMembers(folder.grants)
	}
	order := make(map[int64]int64, len(granted))
	for _, member := range s.members {
		if member.ProjectID == projectID && granted[member.UserID] {
			order[member.UserID] = member.ID
		}
	}
	ids := make([]int64, 0, len(granted))
	for uid := range granted {
		if s.users[uid].User.Status == "active" {
			ids = append(ids, uid)
		}
	}
	sort.Slice(ids, func(i, j int) bool {
		a, b := ids[i], ids[j]
		if a == file.UploadedBy || b == file.UploadedBy {
			return a == file.UploadedBy && b != a
		}
		ma, mb := order[a], order[b]
		if ma == mb {
			return a < b
		}
		return ma != 0 && (mb == 0 || ma < mb)
	})
	result.Count = len(ids)
	for _, uid := range ids[:min(2, len(ids))] {
		user := s.users[uid].User
		result.Preview = append(result.Preview, CollaboratorIdentity{uid, user.DisplayName, user.Username, user.AvatarURL})
	}
	return result, nil
}

func (s *MySQLCLIStore) DocumentCollaboratorPreview(projectID, id, actorID int64) (CollaboratorPreview, error) {
	// The window count and LIMIT run on numeric IDs. Only the final two user
	// records load avatar_url, which can contain an entire base64-encoded image.
	query := fmt.Sprintf(`WITH target AS (
 SELECT a.id,a.project_id,a.uploaded_by,a.document_path FROM attachments a
 WHERE a.project_id=%d AND a.id=%d AND a.target_type='document' AND a.deleted_at IS NULL AND (%s & 4)<>0
), ancestors AS (
 SELECT f.id,f.created_by FROM target t JOIN document_folders f ON f.project_id=t.project_id AND %s
), granted_members AS (
 SELECT g.member_id FROM document_collaborators g JOIN target t ON t.id=g.attachment_id
 UNION SELECT g.member_id FROM document_folder_collaborators g JOIN ancestors f ON f.id=g.folder_id
), granted_users AS (
 SELECT uploaded_by AS uid FROM target
 UNION SELECT f.created_by FROM ancestors f JOIN users u ON u.id=f.created_by
 LEFT JOIN project_members m ON m.project_id=%d AND m.user_id=u.id
 WHERE u.company_role IN ('admin','super_admin') OR m.id IS NOT NULL
 UNION SELECT m.user_id FROM granted_members g JOIN project_members m ON m.id=g.member_id AND m.project_id=%d
), top_members AS (
 SELECT u.id,(t.uploaded_by=u.id) AS is_owner,m.id AS membership_id,COUNT(*) OVER() AS total
 FROM granted_users g JOIN users u ON u.id=g.uid AND u.status='active' AND u.deleted_at IS NULL
 CROSS JOIN target t LEFT JOIN project_members m ON m.project_id=t.project_id AND m.user_id=u.id
 ORDER BY is_owner DESC, m.id IS NULL,m.id,u.id LIMIT 2
)
SELECT t.id AS resource_id,u.id AS uid,u.username,u.display_name,COALESCE(u.avatar_url,'') AS avatar_url,
 COALESCE(p.total,0) AS total,1 AS complete
 FROM (SELECT 1) seed LEFT JOIN target t ON TRUE LEFT JOIN top_members p ON TRUE LEFT JOIN users u ON u.id=p.id
 ORDER BY p.is_owner DESC,p.membership_id IS NULL,p.membership_id,u.id`,
		projectID, id, fileBitsSQL("a", strconv.FormatInt(actorID, 10)), folderContainsSQL("f.path", "t.document_path"), projectID, projectID)
	for range 2 {
		rows, err := s.queryRows(query)
		if err != nil {
			return CollaboratorPreview{}, err
		}
		if len(rows) == 0 || rows[len(rows)-1]["complete"] != "1" {
			continue
		}
		if toInt64(rows[0]["resource_id"]) == 0 {
			return CollaboratorPreview{}, ErrNotFound
		}
		count := int(toInt64(rows[0]["total"]))
		result := CollaboratorPreview{Count: count, Preview: []CollaboratorIdentity{}}
		for _, r := range rows {
			if r["complete"] == "1" && toInt64(r["uid"]) != 0 {
				result.Preview = append(result.Preview, CollaboratorIdentity{toInt64(r["uid"]), r["display_name"], r["username"], r["avatar_url"]})
			}
		}
		if len(result.Preview) == min(2, count) {
			return result, nil
		}
	}
	return CollaboratorPreview{}, errors.New("incomplete collaborator preview")
}
