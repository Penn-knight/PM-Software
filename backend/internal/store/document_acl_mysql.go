package store

import (
	"fmt"
	"strconv"
	"strings"
	"unicode/utf8"

	"project-management-system/backend/internal/domain"
)

// The four bits allow a single query to combine direct and inherited grants.
const documentGrantBits = "(1 | (g.can_edit << 1) | (g.can_manage * 6) | (g.can_delete << 3))"

func accessBits(v string) DocumentAccess {
	b := toInt64(v)
	return DocumentAccess{b&1 != 0, b&2 != 0, b&4 != 0, b&8 != 0}
}
func folderContainsSQL(parent, path string) string {
	// Path separators matter, and '%'/'_' in a folder name are literal characters.
	return fmt.Sprintf("(BINARY %s=BINARY %s OR BINARY LEFT(%s,CHAR_LENGTH(%s)+1)=BINARY CONCAT(%s,'/'))", path, parent, path, parent, parent)
}
func inheritedDocumentBitsSQL(project, path, user, member string) string {
	return fmt.Sprintf(`(SELECT COALESCE(BIT_OR(IF(af.created_by=%s,15,IF(g.member_id IS NULL,0,%s))),0)
 FROM document_folders af LEFT JOIN document_folder_collaborators g ON g.folder_id=af.id AND g.member_id=%s
 WHERE af.project_id=%s AND %s)`, user, documentGrantBits, member, project, folderContainsSQL("af.path", path))
}
func resourceBitsSQL(project, path, owner, id, user string) string {
	perm := projectGrantSQL(project, "acl_user.company_role", "acl_member.role", "policy:project-view", "TRUE")
	bits := inheritedDocumentBitsSQL(project, path, "acl_user.id", "acl_member.id")
	if id != "" {
		bits += " | COALESCE((SELECT " + documentGrantBits + " FROM document_collaborators g WHERE g.attachment_id=" + id + " AND g.member_id=acl_member.id),0)"
	}
	return fmt.Sprintf(`COALESCE((SELECT IF(%s=acl_user.id,15,(%s))
 FROM users acl_user JOIN projects acl_project ON acl_project.id=%s AND acl_project.deleted_at IS NULL
 LEFT JOIN project_members acl_member ON acl_member.user_id=acl_user.id AND acl_member.project_id=acl_project.id
 WHERE acl_user.id=%s AND acl_user.status='active' AND acl_user.deleted_at IS NULL
 AND (acl_user.company_role IN ('admin','super_admin') OR acl_member.role='owner' OR %s)),0)`, owner, bits, project, user, perm)
}
func fileBitsSQL(alias, user string) string {
	return resourceBitsSQL(alias+".project_id", alias+".document_path", alias+".uploaded_by", alias+".id", user)
}
func documentAccessSQL(alias, user, capability string) string {
	bit := map[string]int{"read": 1, "edit": 2, "manage": 4, "delete": 8}[capability]
	return fmt.Sprintf("(%s.target_type='document' AND %s.deleted_at IS NULL AND (%s & %d)<>0)", alias, alias, fileBitsSQL(alias, user), bit)
}
func folderBitsSQL(alias, user string) string {
	return resourceBitsSQL(alias+".project_id", alias+".path", alias+".created_by", "", user)
}
func documentResourceSQL(projectID, id int64, path, user string) (table, where, owner, bits string) {
	if id == 0 {
		return "document_folders r", fmt.Sprintf("r.project_id=%d AND BINARY r.path=%s", projectID, sqlString(path)), "r.created_by", folderBitsSQL("r", user)
	}
	return "attachments r", fmt.Sprintf("r.project_id=%d AND r.id=%d AND r.target_type='document' AND r.deleted_at IS NULL", projectID, id), "r.uploaded_by", fileBitsSQL("r", user)
}
func (s *MySQLCLIStore) DocumentResourceAccess(projectID, id int64, path string, userID int64) (DocumentAccess, error) {
	table, where, _, bits := documentResourceSQL(projectID, id, path, strconv.FormatInt(userID, 10))
	rows, err := s.queryRows("SELECT " + bits + " AS rights FROM " + table + " WHERE " + where)
	if err != nil {
		return DocumentAccess{}, err
	}
	if len(rows) == 0 {
		return DocumentAccess{}, ErrNotFound
	}
	return accessBits(rows[0]["rights"]), nil
}
func (s *MySQLCLIStore) DocumentLibraryAccess(projectID, userID int64) (map[int64]DocumentAccess, []DocumentFolder, error) {
	user := strconv.FormatInt(userID, 10)
	docs := make(map[int64]DocumentAccess)
	folders := []DocumentFolder{}
	query := fmt.Sprintf(`SELECT 'd' AS kind,a.id,'' AS path,0 AS created_by,'' AS description,NULL AS created_at,0 AS owner_project_root,%s AS rights FROM attachments a
 WHERE a.project_id=%d AND a.target_type='document' AND a.deleted_at IS NULL HAVING rights<>0
 UNION ALL SELECT 'f',f.id,f.path,f.created_by,f.description,f.created_at,f.owner_project_root,%s AS rights FROM document_folders f
 WHERE f.project_id=%d HAVING rights<>0 ORDER BY path,id`, fileBitsSQL("a", user), projectID, folderBitsSQL("f", user), projectID)
	rows, err := s.queryRows(query)
	if err != nil {
		return nil, nil, err
	}
	for _, r := range rows {
		a := accessBits(r["rights"])
		if r["kind"] == "d" {
			docs[toInt64(r["id"])] = a
		} else {
			entry := documentFolderFromRow(r)
			entry.Access = a
			folders = append(folders, entry)
		}
	}
	return docs, folders, nil
}
func documentFolderFromRow(r map[string]string) DocumentFolder {
	return DocumentFolder{ID: toInt64(r["id"]), Path: r["path"], CreatedBy: toInt64(r["created_by"]), Description: r["description"], CreatedAt: parseTime(r["created_at"]), OwnerProjectRoot: r["owner_project_root"] == "1"}
}
func (s *MySQLCLIStore) DocumentFolderByPath(projectID int64, path string) (DocumentFolder, error) {
	rows, err := s.queryRows(fmt.Sprintf("SELECT id,path,created_by,description,created_at,owner_project_root FROM document_folders WHERE project_id=%d AND path=%s", projectID, sqlString(path)))
	if err != nil {
		return DocumentFolder{}, err
	}
	if len(rows) == 0 {
		return DocumentFolder{}, ErrNotFound
	}
	return documentFolderFromRow(rows[0]), nil
}
func documentProjectLockSQL(projectID int64) string {
	return fmt.Sprintf("SET @acl_project=NULL; SELECT id INTO @acl_project FROM projects WHERE id=%d AND deleted_at IS NULL FOR UPDATE", projectID)
}

func ownedRootWhereSQL(projectID int64, scope, name, ownerSQL string) string {
	return fmt.Sprintf(`f.project_id=%d AND f.created_by=%s AND f.owner_project_root=0
 AND SUBSTRING_INDEX(SUBSTRING_INDEX(SUBSTRING_INDEX(f.path,'/',1),':',1),'~',1)=%s
 AND BINARY SUBSTRING(f.path,LOCATE('/',f.path)+1)=BINARY %s`, projectID, ownerSQL, sqlString(scope), sqlString(name))
}

// Call under the project lock so concurrent creates and renames choose a
// consistent private root. Previously transferred folders keep their own IDs.
func folderDestinationSQL(projectID int64, path, ownerSQL, idSQL, transferredSQL string) string {
	if !isTopDocumentFolder(path) {
		return sqlString(path)
	}
	scope := DocumentFolderScope(path)
	_, name, _ := strings.Cut(path, "/")
	plain := sqlString(scope + "/" + name)
	private := fmt.Sprintf("CONCAT(%s,%s,%s)", sqlString(scope+":"), ownerSQL, sqlString("/"+name))
	independent := fmt.Sprintf("CONCAT(%s,%s,%s)", sqlString(scope+"~"), idSQL, sqlString("/"+name))
	return fmt.Sprintf(`CASE WHEN %s THEN %s ELSE COALESCE((SELECT f.path FROM document_folders f WHERE %s LIMIT 1),
 CASE WHEN NOT EXISTS (SELECT 1 FROM document_folders WHERE project_id=%d AND path=%s) THEN %s
 WHEN NOT EXISTS (SELECT 1 FROM document_folders WHERE project_id=%d AND path=%s) THEN %s ELSE %s END) END`,
		transferredSQL, independent, ownedRootWhereSQL(projectID, scope, name, ownerSQL), projectID, plain, plain, projectID, private, private, independent)
}
func writableFolderSQL(projectID int64, path string, userID int64) string {
	uid := strconv.FormatInt(userID, 10)
	if rootDocumentPath(path) {
		fallback := "(acl_user.company_role IN ('admin','super_admin') OR (acl_user.company_role<>'guest' AND acl_member.role<>'observer'))"
		upload := projectGrantSQL(projectID, "acl_user.company_role", "acl_member.role", "policy:document-upload", fallback)
		create := projectGrantSQL(projectID, "acl_user.company_role", "acl_member.role", "task:create", fallback)
		view := projectGrantSQL(projectID, "acl_user.company_role", "acl_member.role", "policy:project-view", "TRUE")
		return fmt.Sprintf(`EXISTS(SELECT 1 FROM users acl_user JOIN projects p ON p.id=%d AND p.deleted_at IS NULL LEFT JOIN project_members acl_member ON acl_member.user_id=acl_user.id AND acl_member.project_id=p.id
 WHERE acl_user.id=%d AND acl_user.status='active' AND acl_user.deleted_at IS NULL AND %s AND %s AND (acl_user.company_role IN ('admin','super_admin') OR acl_member.role='owner' OR %s))`, projectID, userID, upload, create, view)
	}
	return fmt.Sprintf("EXISTS(SELECT 1 FROM document_folders destination WHERE destination.project_id=%d AND BINARY destination.path=%s AND (%s & 2)<>0)", projectID, sqlString(path), folderBitsSQL("destination", uid))
}
func (s *MySQLCLIStore) CreateDocumentFolder(projectID int64, path string, actor domain.User, description ...string) error {
	if err := validateFolderPath(path); err != nil {
		return err
	}
	desc := folderDescription(description)
	if utf8.RuneCountInString(desc) > 512 {
		return ErrInvalidState
	}
	target := folderDestinationSQL(projectID, path, strconv.FormatInt(actor.ID, 10), "(SELECT COALESCE(MAX(id),0)+1 FROM document_folders)", "FALSE")
	rows, err := s.queryRows(fmt.Sprintf(`START TRANSACTION; %s; SET @folder_path=%s;
 INSERT INTO document_folders(project_id,path,created_by,description) SELECT @acl_project,@folder_path,%d,%s WHERE @acl_project IS NOT NULL AND %s;
 SET @created=ROW_COUNT(); COMMIT; SELECT @created AS created;`, documentProjectLockSQL(projectID), target, actor.ID, sqlString(desc), writableFolderSQL(projectID, documentParent(path), actor.ID)))
	if err != nil {
		return normalizeMySQLError(err)
	}
	if len(rows) != 1 || rows[0]["created"] != "1" {
		return ErrUnauthorized
	}
	return nil
}
func grantRelation(id int64) (string, string) {
	if id == 0 {
		return "document_folder_collaborators", "folder_id"
	}
	return "document_collaborators", "attachment_id"
}
func (s *MySQLCLIStore) DocumentResourceGrants(projectID, id int64, path string) (map[int64]DocumentGrant, error) {
	target, where, _, _ := documentResourceSQL(projectID, id, path, "0")
	table, key := grantRelation(id)
	rows, err := s.queryRows(fmt.Sprintf(`SELECT u.id AS user_id,m.id AS member_id,g.can_edit,g.can_manage,g.can_delete FROM %s
 LEFT JOIN %s g ON g.%s=r.id LEFT JOIN project_members m ON m.id=g.member_id AND m.project_id=r.project_id
 LEFT JOIN users u ON u.id=m.user_id AND u.deleted_at IS NULL AND u.status='active' WHERE %s`, target, table, key, where))
	if err != nil {
		return nil, err
	}
	if len(rows) == 0 {
		return nil, ErrNotFound
	}
	grants := make(map[int64]DocumentGrant)
	for _, r := range rows {
		if toInt64(r["user_id"]) > 0 {
			role := DocumentReader
			if r["can_manage"] == "1" {
				role = DocumentManager
			} else if r["can_edit"] == "1" {
				role = DocumentEditor
			}
			grants[toInt64(r["member_id"])] = DocumentGrant{role, r["can_delete"] == "1"}
		}
	}
	return grants, nil
}
func (s *MySQLCLIStore) DocumentInheritedGrants(projectID, id int64, path string) (map[int64]DocumentAccess, error) {
	table, where, _, _ := documentResourceSQL(projectID, id, path, "0")
	targetPath := "r.document_path"
	if id == 0 {
		targetPath = "r.path"
	}
	ancestors := folderContainsSQL("f.path", targetPath)
	if id == 0 {
		ancestors += " AND f.id<>r.id"
	}
	rows, err := s.queryRows(fmt.Sprintf(`WITH ancestors AS (SELECT f.id,f.created_by FROM %s JOIN document_folders f ON f.project_id=r.project_id AND %s WHERE %s)
 SELECT a.created_by AS user_id,15 AS rights FROM ancestors a JOIN users owner ON owner.id=a.created_by AND owner.deleted_at IS NULL AND owner.status='active'
 UNION ALL SELECT m.user_id,%s AS rights FROM ancestors a JOIN document_folder_collaborators g ON g.folder_id=a.id
 JOIN project_members m ON m.id=g.member_id AND m.project_id=%d JOIN users u ON u.id=m.user_id AND u.deleted_at IS NULL AND u.status='active'`, table, ancestors, where, documentGrantBits, projectID))
	if err != nil {
		return nil, err
	}
	result := make(map[int64]DocumentAccess)
	for _, r := range rows {
		uid := toInt64(r["user_id"])
		result[uid] = result[uid].union(accessBits(r["rights"]))
	}
	return result, nil
}
func (s *MySQLCLIStore) SetDocumentResourceGrant(projectID, id int64, path string, memberID int64, g DocumentGrant, actor domain.User) error {
	if !g.Role.Valid() {
		return ErrInvalidState
	}
	table, where, owner, bits := documentResourceSQL(projectID, id, path, strconv.FormatInt(actor.ID, 10))
	rel, key := grantRelation(id)
	cond := "@allowed=1"
	action := fmt.Sprintf("DELETE FROM %s WHERE %s=@target AND member_id=@member AND %s", rel, key, cond)
	if g.Role != RemoveDocumentCollaborator {
		a := g.access()
		action = fmt.Sprintf(`INSERT INTO %s(%s,member_id,can_edit,can_manage,can_delete) SELECT @target,@member,%t,%t,%t WHERE %s
 ON DUPLICATE KEY UPDATE can_edit=%t,can_manage=%t,can_delete=%t`, rel, key, a.CanEdit, a.CanManage, a.CanDelete, cond, a.CanEdit, a.CanManage, a.CanDelete)
	}
	rows, err := s.queryRows(fmt.Sprintf(`START TRANSACTION; %s;
 SET @target=NULL,@owner=NULL,@rights=0,@member=NULL,@uid=NULL;
 SELECT r.id,%s,%s INTO @target,@owner,@rights FROM %s WHERE %s FOR UPDATE;
 SELECT m.id,u.id INTO @member,@uid FROM project_members m JOIN users u ON u.id=m.user_id AND u.deleted_at IS NULL AND u.status='active' WHERE m.project_id=%d AND m.id=%d FOR UPDATE;
 SET @allowed=(@target IS NOT NULL AND @member IS NOT NULL AND (@rights & 4)<>0 AND (NOT %t OR (@rights & 8)<>0 OR EXISTS(SELECT 1 FROM %s WHERE %s=@target AND member_id=@member AND can_delete=1)) AND @uid<>@owner AND @uid<>%d);
 %s; COMMIT; SELECT @target AS target,@member AS member,@allowed AS allowed;`, documentProjectLockSQL(projectID), owner, bits, table, where, projectID, memberID, g.CanDelete, rel, key, actor.ID, action))
	if err != nil {
		return err
	}
	if len(rows) != 1 {
		return ErrInvalidState
	}
	r := rows[0]
	if toInt64(r["target"]) == 0 || toInt64(r["member"]) == 0 {
		return ErrNotFound
	}
	if r["allowed"] != "1" {
		return ErrUnauthorized
	}
	return nil
}

func (s *MySQLCLIStore) TransferDocumentResourceOwner(projectID, id int64, path string, memberID int64, actor domain.User) error {
	table, where, owner, _ := documentResourceSQL(projectID, id, path, strconv.FormatInt(actor.ID, 10))
	rel, key := grantRelation(id)
	updateOwner := "UPDATE attachments SET uploaded_by=@new_owner,owner_project_root=1 WHERE id=@target AND @allowed=1"
	if id == 0 {
		updateOwner = "UPDATE document_folders SET created_by=@new_owner,owner_project_root=1 WHERE id=@target AND @allowed=1"
	}
	rows, err := s.queryRows(fmt.Sprintf(`START TRANSACTION; %s;
 SET @target=NULL,@owner=NULL,@member=NULL,@new_owner=NULL,@old_member=NULL;
 SELECT r.id,%s INTO @target,@owner FROM %s WHERE %s FOR UPDATE;
 SELECT m.id,u.id INTO @member,@new_owner FROM project_members m JOIN users u ON u.id=m.user_id AND u.deleted_at IS NULL AND u.status='active' WHERE m.project_id=%d AND m.id=%d FOR UPDATE;
 SELECT m.id INTO @old_member FROM project_members m JOIN users u ON u.id=m.user_id AND u.deleted_at IS NULL AND u.status='active' WHERE m.project_id=%d AND m.user_id=%d LIMIT 1;
 SET @allowed=(@target IS NOT NULL AND @member IS NOT NULL AND @owner=%d AND @new_owner<>@owner);
 %s;
 DELETE FROM %s WHERE %s=@target AND member_id=@member AND @allowed=1;
 INSERT INTO %s(%s,member_id,can_edit,can_manage,can_delete) SELECT @target,@old_member,1,1,1 WHERE @allowed=1 AND @old_member IS NOT NULL ON DUPLICATE KEY UPDATE can_edit=1,can_manage=1,can_delete=1;
 COMMIT; SELECT @target AS target,@member AS member,@allowed AS allowed;`,
		documentProjectLockSQL(projectID), owner, table, where, projectID, memberID, projectID, actor.ID, actor.ID, updateOwner, rel, key, rel, key))
	if err != nil {
		return err
	}
	if len(rows) != 1 {
		return ErrInvalidState
	}
	r := rows[0]
	if toInt64(r["target"]) == 0 || toInt64(r["member"]) == 0 {
		return ErrNotFound
	}
	if r["allowed"] != "1" {
		return ErrUnauthorized
	}
	return nil
}

func (s *MySQLCLIStore) NotifyDocumentCollaborator(projectID, id int64, folder string, receiverID int64, role DocumentCollaboratorRole, note string, actor domain.User) error {
	if receiverID <= 0 || receiverID == actor.ID || role == RemoveDocumentCollaborator {
		return nil
	}
	var targetID int64
	var title, targetType, desktopKind, resourceName string
	if id > 0 {
		item, ok := s.AttachmentByID(id)
		if !ok || item.ProjectID != projectID || item.TargetType != "document" {
			return ErrNotFound
		}
		targetID = item.ID
		title = documentCollaboratorTitle
		targetType = "document"
		desktopKind = "doc_invite"
		resourceName = cleanCollaboratorResourceName(item.FileName, false)
	} else {
		f, err := s.DocumentFolderByPath(projectID, folder)
		if err != nil {
			return err
		}
		targetID = f.ID
		title = folderCollaboratorTitle
		targetType = "document_folder"
		desktopKind = "folder_invite"
		resourceName = cleanCollaboratorResourceName(f.Path, true)
	}
	msg := formatCollaboratorInviteMessage(actor, resourceName, id == 0, role, note)
	return s.execOnly(fmt.Sprintf(
		`INSERT INTO notifications (receiver_id, title, content, target_type, target_id, actor_id) VALUES (%d, %s, %s, %s, %d, %d);
INSERT INTO task_desktop_reminders (task_id, receiver_id, kind, actor_id, event_at) VALUES (%d, %d, %s, %d, UTC_TIMESTAMP());`,
		receiverID, sqlString(title), sqlString(msg), sqlString(targetType), targetID, actor.ID,
		targetID, receiverID, sqlString(desktopKind), actor.ID,
	))
}
