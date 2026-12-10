package store

import (
	"fmt"
	"sort"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"project-management-system/backend/internal/domain"
)

type DocumentAccess struct {
	CanRead   bool `json:"can_read"`
	CanEdit   bool `json:"can_edit"`
	CanManage bool `json:"can_manage"`
	CanDelete bool `json:"can_delete"`
}
type DocumentGrant struct {
	Role      DocumentCollaboratorRole `json:"role"`
	CanDelete bool                     `json:"can_delete"`
}
type DocumentFolder struct {
	OwnerProjectRoot bool           `json:"-"`
	ID               int64          `json:"id"`
	Path             string         `json:"path"`
	CreatedBy        int64          `json:"created_by"`
	Description      string         `json:"description"`
	CreatedAt        time.Time      `json:"created_at"`
	Access           DocumentAccess `json:"access"`
}
type documentFolderKey struct {
	projectID int64
	path      string
}
type memoryDocumentFolder struct {
	DocumentFolder
	grants map[int64]DocumentGrant
}

func (g DocumentGrant) access() DocumentAccess {
	return DocumentAccess{g.Role == DocumentReader || g.Role == DocumentEditor || g.Role == DocumentManager, g.Role == DocumentEditor || g.Role == DocumentManager, g.Role == DocumentManager, g.CanDelete}
}
func (a DocumentAccess) union(b DocumentAccess) DocumentAccess {
	return DocumentAccess{a.CanRead || b.CanRead, a.CanEdit || b.CanEdit, a.CanManage || b.CanManage, a.CanDelete || b.CanDelete}
}

var documentOwnerAccess = DocumentAccess{true, true, true, true}

func documentParent(path string) string {
	if i := strings.LastIndexByte(path, '/'); i >= 0 {
		return path[:i]
	}
	return ""
}
func rootDocumentPath(path string) bool { return path == "" || path == "project" || path == "shared" }

// DocumentFolderScope returns the public root of a stored path. The private
// root prefix cannot collide with a user-entered folder name.
func DocumentFolderScope(path string) string {
	root, _, _ := strings.Cut(path, "/")
	scope, owner, private := strings.Cut(root, ":")
	if !private {
		scope, owner, private = strings.Cut(root, "~")
	}
	if scope != "project" && scope != "shared" {
		return ""
	}
	if private {
		id, err := strconv.ParseInt(owner, 10, 64)
		if err != nil || id <= 0 || strconv.FormatInt(id, 10) != owner {
			return ""
		}
	}
	return scope
}

func isTopDocumentFolder(path string) bool {
	return DocumentFolderScope(path) != "" && strings.Count(path, "/") == 1
}

const maxDocumentFolderPathLength = 512

func documentFolderPathLength(path string) int {
	root, _, _ := strings.Cut(path, "/")
	return utf8.RuneCountInString(path) - len(root) + len(DocumentFolderScope(path))
}

// Plain and owner-prefixed paths remain occupied after a transfer. A root
// with neither slot available gets a separate storage prefix based on its ID.
func (s *MemoryStore) rootFolderDestinationLocked(projectID, ownerID int64, path string, source *memoryDocumentFolder) string {
	scope := DocumentFolderScope(path)
	_, name, _ := strings.Cut(path, "/")
	id := s.nextDocumentFolderID + 1
	if source != nil {
		id = source.ID
	}
	independent := scope + "~" + strconv.FormatInt(id, 10) + "/" + name
	if source != nil && source.OwnerProjectRoot {
		return independent
	}
	for k, f := range s.documentFolders {
		if k.projectID == projectID && f.CreatedBy == ownerID && !f.OwnerProjectRoot && isTopDocumentFolder(k.path) && DocumentFolderScope(k.path) == scope && strings.HasSuffix(k.path, "/"+name) {
			return k.path
		}
	}
	plain := scope + "/" + name
	if s.documentFolders[documentFolderKey{projectID, plain}] == nil {
		return plain
	}
	private := scope + ":" + strconv.FormatInt(ownerID, 10) + "/" + name
	if s.documentFolders[documentFolderKey{projectID, private}] == nil {
		return private
	}
	return independent
}

func validateFolderPath(path string) error {
	if DocumentFolderScope(path) == "" || !strings.Contains(path, "/") || documentFolderPathLength(path) > maxDocumentFolderPathLength || strings.ContainsAny(path, "\\\x00\r\n") {
		return ErrInvalidState
	}
	for _, part := range strings.Split(path, "/")[1:] {
		if strings.TrimSpace(part) != part || part == "" || part == "." || part == ".." || utf8.RuneCountInString(part) > 100 {
			return ErrInvalidState
		}
	}
	return nil
}
func folderDescription(input []string) string {
	if len(input) > 0 {
		return strings.TrimSpace(input[0])
	}
	return ""
}
func (s *MemoryStore) documentMemberLocked(projectID, userID int64) (int64, bool) {
	user, ok := s.users[userID]
	if _, found := s.projects[projectID]; !found || !ok || user.User.Status != "active" || !s.canViewProjectLocked(user.User, projectID) {
		return 0, false
	}
	for id, m := range s.members {
		if m.UserID == userID && m.ProjectID == projectID {
			return id, true
		}
	}
	return 0, true // A creator who is a company administrator can lack a membership row.
}
func (s *MemoryStore) ancestorAccessLocked(projectID int64, path string, userID, memberID int64) (a DocumentAccess) {
	for ; !rootDocumentPath(path); path = documentParent(path) {
		if f := s.documentFolders[documentFolderKey{projectID, path}]; f != nil {
			if f.CreatedBy == userID {
				return documentOwnerAccess
			}
			a = a.union(f.grants[memberID].access())
		}
	}
	return
}
func (s *MemoryStore) documentAccessLocked(item domain.Attachment, userID int64) DocumentAccess {
	member, valid := s.documentMemberLocked(item.ProjectID, userID)
	if !valid || item.TargetType != "document" {
		return DocumentAccess{}
	}
	return s.documentFileAccessLocked(item, userID, member)
}
func (s *MemoryStore) documentFileAccessLocked(item domain.Attachment, userID, member int64) DocumentAccess {
	if item.UploadedBy == userID {
		return documentOwnerAccess
	}
	return s.ancestorAccessLocked(item.ProjectID, item.DocumentPath, userID, member).union(s.documentCollaborators[item.ID][member].access())
}
func (s *MemoryStore) resourceAccessLocked(projectID, id int64, path string, userID int64) (DocumentAccess, error) {
	if id != 0 {
		item, ok := s.attachments[id]
		if !ok || item.ProjectID != projectID || item.TargetType != "document" {
			return DocumentAccess{}, ErrNotFound
		}
		return s.documentAccessLocked(item, userID), nil
	}
	if s.documentFolders[documentFolderKey{projectID, path}] == nil {
		return DocumentAccess{}, ErrNotFound
	}
	member, valid := s.documentMemberLocked(projectID, userID)
	if !valid {
		return DocumentAccess{}, nil
	}
	return s.ancestorAccessLocked(projectID, path, userID, member), nil
}
func (s *MemoryStore) DocumentResourceAccess(projectID, id int64, path string, userID int64) (DocumentAccess, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.resourceAccessLocked(projectID, id, path, userID)
}
func (s *MemoryStore) DocumentLibraryAccess(projectID, userID int64) (map[int64]DocumentAccess, []DocumentFolder, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	docs := make(map[int64]DocumentAccess)
	folders := []DocumentFolder{}
	member, valid := s.documentMemberLocked(projectID, userID)
	if !valid {
		return docs, folders, nil
	}
	for k, f := range s.documentFolders {
		if k.projectID == projectID {
			entry := f.DocumentFolder
			entry.Access = s.ancestorAccessLocked(projectID, k.path, userID, member)
			if entry.Access.CanRead {
				folders = append(folders, entry)
			}
		}
	}
	sort.Slice(folders, func(i, j int) bool { return folders[i].Path < folders[j].Path })
	for id, item := range s.attachments {
		if item.ProjectID == projectID && item.TargetType == "document" {
			a := s.documentFileAccessLocked(item, userID, member)
			if a.CanRead {
				docs[id] = a
			}
		}
	}
	return docs, folders, nil
}
func (s *MemoryStore) DocumentFolderByPath(projectID int64, path string) (DocumentFolder, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	f := s.documentFolders[documentFolderKey{projectID, path}]
	if f == nil {
		return DocumentFolder{}, ErrNotFound
	}
	return f.DocumentFolder, nil
}
func (s *MemoryStore) writableFolderLocked(projectID int64, path string, actor domain.User) bool {
	if rootDocumentPath(path) {
		_, valid := s.documentMemberLocked(projectID, actor.ID)
		return valid && s.hasProjectPermissionLocked(actor, projectID, "task:create") && s.hasProjectPermissionLocked(actor, projectID, "policy:document-upload")
	}
	a, err := s.resourceAccessLocked(projectID, 0, path, actor.ID)
	return err == nil && a.CanEdit
}
func (s *MemoryStore) CreateDocumentFolder(projectID int64, path string, actor domain.User, description ...string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := validateFolderPath(path); err != nil {
		return err
	}
	desc := folderDescription(description)
	if utf8.RuneCountInString(desc) > 512 {
		return ErrInvalidState
	}
	if !s.writableFolderLocked(projectID, documentParent(path), actor) {
		return ErrUnauthorized
	}
	if isTopDocumentFolder(path) {
		path = s.rootFolderDestinationLocked(projectID, actor.ID, path, nil)
	}
	key := documentFolderKey{projectID, path}
	if s.documentFolders[key] != nil {
		return ErrDuplicate
	}
	s.nextDocumentFolderID++
	s.documentFolders[key] = &memoryDocumentFolder{DocumentFolder: DocumentFolder{ID: s.nextDocumentFolderID, Path: path, CreatedBy: actor.ID, CreatedAt: time.Now().UTC(), Description: desc}, grants: make(map[int64]DocumentGrant)}
	return nil
}
func (s *MemoryStore) resourceGrantsLocked(projectID, id int64, path string) (map[int64]DocumentGrant, int64, error) {
	if id == 0 {
		f := s.documentFolders[documentFolderKey{projectID, path}]
		if f == nil {
			return nil, 0, ErrNotFound
		}
		return f.grants, f.CreatedBy, nil
	}
	item, ok := s.attachments[id]
	if !ok || item.TargetType != "document" || item.ProjectID != projectID {
		return nil, 0, ErrNotFound
	}
	return s.documentCollaborators[id], item.UploadedBy, nil
}
func (s *MemoryStore) DocumentResourceGrants(projectID, id int64, path string) (map[int64]DocumentGrant, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	grants, _, err := s.resourceGrantsLocked(projectID, id, path)
	if err != nil {
		return nil, err
	}
	result := make(map[int64]DocumentGrant)
	for k, g := range grants {
		if _, ok := s.activeDocumentMemberLocked(projectID, k); ok {
			result[k] = g
		}
	}
	return result, nil
}
func (s *MemoryStore) DocumentInheritedGrants(projectID, id int64, path string) (map[int64]DocumentAccess, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	if _, _, err := s.resourceGrantsLocked(projectID, id, path); err != nil {
		return nil, err
	}
	if id != 0 {
		path = s.attachments[id].DocumentPath
	} else {
		path = documentParent(path)
	}
	result := make(map[int64]DocumentAccess)
	for ; !rootDocumentPath(path); path = documentParent(path) {
		if f := s.documentFolders[documentFolderKey{projectID, path}]; f != nil {
			if f.CreatedBy != 0 {
				if _, valid := s.documentMemberLocked(projectID, f.CreatedBy); valid {
					result[f.CreatedBy] = documentOwnerAccess
				}
			}
			for k, g := range f.grants {
				if m, ok := s.activeDocumentMemberLocked(projectID, k); ok {
					result[m.UserID] = result[m.UserID].union(g.access())
				}
			}
		}
	}
	return result, nil
}
func (s *MemoryStore) SetDocumentResourceGrant(projectID, id int64, path string, memberID int64, g DocumentGrant, actor domain.User) error {
	if !g.Role.Valid() {
		return ErrInvalidState
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	a, err := s.resourceAccessLocked(projectID, id, path, actor.ID)
	if err != nil {
		return err
	}
	if !a.CanManage {
		return ErrUnauthorized
	}
	grants, owner, _ := s.resourceGrantsLocked(projectID, id, path)
	if g.CanDelete && !a.CanDelete && !grants[memberID].CanDelete {
		return ErrUnauthorized
	}
	m, found := s.activeDocumentMemberLocked(projectID, memberID)
	if !found {
		return ErrNotFound
	}
	if m.UserID == owner || m.UserID == actor.ID {
		return ErrUnauthorized
	}
	if g.Role == RemoveDocumentCollaborator {
		delete(grants, memberID)
		return nil
	}
	if grants == nil {
		grants = make(map[int64]DocumentGrant)
		s.documentCollaborators[id] = grants
	}
	grants[memberID] = g
	return nil
}

func (s *MemoryStore) TransferDocumentResourceOwner(projectID, id int64, path string, memberID int64, actor domain.User) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	m, found := s.activeDocumentMemberLocked(projectID, memberID)
	if !found {
		return ErrNotFound
	}
	oldMemberID, _ := s.documentMemberLocked(projectID, actor.ID)
	if id != 0 {
		item, ok := s.attachments[id]
		if !ok || item.ProjectID != projectID || item.TargetType != "document" {
			return ErrNotFound
		}
		if item.UploadedBy != actor.ID || m.UserID == actor.ID {
			return ErrUnauthorized
		}
		item.UploadedBy = m.UserID
		item.OwnerProjectRoot = true
		s.attachments[id] = item
		grants := s.documentCollaborators[id]
		if grants != nil {
			delete(grants, memberID)
		}
		if oldMemberID > 0 {
			if grants == nil {
				grants = make(map[int64]DocumentGrant)
				s.documentCollaborators[id] = grants
			}
			grants[oldMemberID] = DocumentGrant{Role: DocumentManager, CanDelete: true}
		}
		return nil
	}
	f := s.documentFolders[documentFolderKey{projectID, path}]
	if f == nil {
		return ErrNotFound
	}
	if f.CreatedBy != actor.ID || m.UserID == actor.ID {
		return ErrUnauthorized
	}
	f.CreatedBy = m.UserID
	f.OwnerProjectRoot = true
	delete(f.grants, memberID)
	if oldMemberID > 0 {
		f.grants[oldMemberID] = DocumentGrant{Role: DocumentManager, CanDelete: true}
	}
	return nil
}

func collaboratorRoleLabel(role DocumentCollaboratorRole) string {
	switch role {
	case DocumentManager:
		return "可管理"
	case DocumentEditor:
		return "可编辑"
	default:
		return "可阅读"
	}
}

func cleanCollaboratorResourceName(raw string, isFolder bool) string {
	name := strings.TrimSpace(raw)
	if isFolder {
		if idx := strings.LastIndexByte(name, '/'); idx >= 0 {
			name = name[idx+1:]
		}
		if name == "" {
			return "文件夹"
		}
		return name
	}
	lower := strings.ToLower(name)
	for _, ext := range []string{".docx", ".xlsx", ".doc", ".xls", ".pptx", ".ppt", ".pdf", ".md", ".txt"} {
		if strings.HasSuffix(lower, ext) && len(name) > len(ext) {
			name = name[:len(name)-len(ext)]
			break
		}
	}
	if name == "" {
		return "文档"
	}
	return name
}

func formatCollaboratorInviteMessage(actor domain.User, resourceName string, isFolder bool, role DocumentCollaboratorRole, note string) string {
	actorName := strings.TrimSpace(actor.DisplayName)
	if actorName == "" {
		actorName = strings.TrimSpace(actor.Username)
	}
	if actorName == "" {
		actorName = "项目成员"
	}
	kindLabel := "文档"
	if isFolder {
		kindLabel = "文件夹"
	}
	msg := fmt.Sprintf("%s将你添加为%s「%s」的协作者（%s）", actorName, kindLabel, resourceName, collaboratorRoleLabel(role))
	if trimmedNote := strings.TrimSpace(note); trimmedNote != "" {
		msg += "：" + trimmedNote
	}
	return msg
}

func (s *MemoryStore) NotifyDocumentCollaborator(projectID, id int64, folder string, receiverID int64, role DocumentCollaboratorRole, note string, actor domain.User) error {
	if receiverID <= 0 || receiverID == actor.ID || role == RemoveDocumentCollaborator {
		return nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if id > 0 {
		item, ok := s.attachments[id]
		if !ok || item.ProjectID != projectID || item.TargetType != "document" {
			return ErrNotFound
		}
		resourceName := cleanCollaboratorResourceName(item.FileName, false)
		msg := formatCollaboratorInviteMessage(actor, resourceName, false, role, note)
		s.appendNotificationLocked(receiverID, documentCollaboratorTitle, msg, "document", item.ID, actor.ID)
		s.enqueueDesktopDetailLocked(receiverID, item.ID, actor.ID, "doc_invite", msg, time.Now())
		return nil
	}
	f := s.documentFolders[documentFolderKey{projectID, folder}]
	if f == nil {
		return ErrNotFound
	}
	resourceName := cleanCollaboratorResourceName(f.Path, true)
	msg := formatCollaboratorInviteMessage(actor, resourceName, true, role, note)
	s.appendNotificationLocked(receiverID, folderCollaboratorTitle, msg, "document_folder", f.ID, actor.ID)
	s.enqueueDesktopDetailLocked(receiverID, f.ID, actor.ID, "folder_invite", msg, time.Now())
	return nil
}
