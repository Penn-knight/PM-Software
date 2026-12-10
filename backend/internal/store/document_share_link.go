package store

import (
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"strconv"
	"strings"

	"project-management-system/backend/internal/domain"
)

type DocumentShareLink struct {
	Role               string `json:"role"`
	Token              string `json:"token,omitempty"`
	HasPassword        bool   `json:"has_password"`
	Public             bool   `json:"-"`
	PasswordHash       string `json:"-"`
	PasswordCiphertext string `json:"-"`
	canManage          bool
	hasStoredToken     bool
}

type DocumentLinkUpdate struct {
	Role               *string `json:"role"`
	Password           *string `json:"password"`
	PasswordCiphertext string  `json:"-"`
}

var ErrShareSettingsUnconfirmed = errors.New("incomplete share settings response")

func (l DocumentShareLink) settings() DocumentShareLink {
	l.hasStoredToken = l.Token != ""
	if !l.Public {
		l.Role = "off"
		if l.PasswordHash == "" {
			l.Token = ""
		}
	}
	l.HasPassword = l.PasswordHash != ""
	return l
}

func (l DocumentShareLink) AcceptsPassword(password string) bool {
	return l.PasswordHash == "" || (password != "" && len(password) <= 256 && verifyPassword(l.PasswordHash, password))
}

func (u DocumentLinkUpdate) passwordHash() (string, error) {
	if u.Role != nil && *u.Role != "off" && *u.Role != "reader" && *u.Role != "editor" {
		return "", ErrInvalidState
	}
	if u.Password == nil || *u.Password == "" {
		return "", nil
	}
	password := *u.Password
	if len(password) < 8 || len(password) > 18 {
		return "", ErrInvalidState
	}
	var letters, digits, symbols bool
	for _, c := range password {
		switch {
		case c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z':
			letters = true
		case c >= '0' && c <= '9':
			digits = true
		case c >= 33 && c <= 126:
			symbols = true
		default:
			return "", ErrInvalidState
		}
	}
	if !(letters && digits || letters && symbols || digits && symbols) {
		return "", ErrInvalidState
	}
	return hashPassword(password)
}

func (s *MemoryStore) ConfigureDocumentLink(projectID, id, userID int64, u DocumentLinkUpdate) (DocumentShareLink, error) {
	hash, err := u.passwordHash()
	if err != nil {
		return DocumentShareLink{}, err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	a, ok := s.sharedSheetLocked(projectID, id)
	if !ok || !s.canReadDocumentLocked(userID, a) {
		return DocumentShareLink{}, ErrNotFound
	}
	l := s.documentShareLinks[id]
	if u.Role == nil && u.Password == nil {
		l.canManage = s.documentAccessLocked(a, userID).CanManage
		if !l.canManage {
			l.PasswordCiphertext = ""
		}
		return l.settings(), nil
	}
	if !s.documentAccessLocked(a, userID).CanManage {
		return DocumentShareLink{}, ErrUnauthorized
	}
	public := l.Public
	if u.Role != nil {
		l.Role = *u.Role
		l.Public = l.Role != "off"
	}
	if u.Password != nil {
		if hash != "" && !l.Public {
			return DocumentShareLink{}, ErrInvalidState
		}
		l.PasswordHash = hash
		l.PasswordCiphertext = u.PasswordCiphertext
	}
	if u.Role != nil && *u.Role == "off" {
		l.PasswordHash = ""
		l.PasswordCiphertext = ""
	}
	if l.PasswordHash == "" && !l.Public {
		delete(s.sharedSheetIDs, l.Token)
		delete(s.documentShareLinks, id)
		return l.settings(), nil
	}
	// A previously private or revoked URL never becomes a public capability.
	if l.Token == "" || public != l.Public || (!public && s.documentShareLinks[id].PasswordHash == "") {
		delete(s.sharedSheetIDs, l.Token)
		l.Token = newSheetToken()
	}
	if s.documentShareLinks == nil {
		s.documentShareLinks = make(map[int64]DocumentShareLink)
		s.sharedSheetIDs = make(map[string]int64)
	}
	s.documentShareLinks[id] = l
	s.sharedSheetIDs[l.Token] = id
	return l.settings(), nil
}

func (s *MemoryStore) DocumentLinkByToken(token string) (domain.Attachment, DocumentShareLink, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	id := s.sharedSheetIDs[token]
	a, ok := s.sharedSheetLocked(s.attachments[id].ProjectID, id)
	if !ok || id == 0 {
		return domain.Attachment{}, DocumentShareLink{}, ErrNotFound
	}
	return a, s.documentShareLinks[id], nil
}

func newSheetToken() string {
	var secret [32]byte
	rand.Read(secret[:])
	return hex.EncodeToString(secret[:])
}

func (s *MemoryStore) sharedSheetLocked(projectID, id int64) (domain.Attachment, bool) {
	a, exists := s.attachments[id]
	_, active := s.projects[projectID]
	name := strings.ToLower(a.FileName)
	return a, exists && active && a.ProjectID == projectID && a.TargetType == "document" &&
		(strings.HasSuffix(name, ".xlsx") || strings.HasSuffix(name, ".docx"))
}

func (s *MemoryStore) DocumentShareLink(projectID, id int64, role *string) (DocumentShareLink, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, ok := s.sharedSheetLocked(projectID, id); !ok {
		return DocumentShareLink{}, ErrNotFound
	}
	link, exists := s.documentShareLinks[id]
	if !exists {
		link.Role = "off"
	}
	if role == nil {
		return link, nil
	}
	switch *role {
	case "off":
		delete(s.documentShareLinks, id)
		delete(s.sharedSheetIDs, link.Token)
		return DocumentShareLink{Role: "off"}, nil
	case "reader", "editor":
		if !exists {
			link.Token = newSheetToken()
			if s.documentShareLinks == nil {
				s.documentShareLinks = make(map[int64]DocumentShareLink)
				s.sharedSheetIDs = make(map[string]int64)
			}
			s.sharedSheetIDs[link.Token] = id
		}
		link.Role = *role
		s.documentShareLinks[id] = link
		return link, nil
	default:
		return DocumentShareLink{}, ErrUnauthorized
	}
}

func (s *MemoryStore) ResolveDocumentShareLink(token string, userID int64) (projectID, documentID int64, err error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	id, exists := s.sharedSheetIDs[token]
	a, ok := s.sharedSheetLocked(s.attachments[id].ProjectID, id)
	if !exists || !ok || !s.canReadDocumentLocked(userID, a) {
		return 0, 0, ErrNotFound
	}
	return a.ProjectID, a.ID, nil
}

func (s *MySQLCLIStore) DocumentShareLink(projectID, id int64, role *string) (DocumentShareLink, error) {
	lock, change := "", ""
	if role != nil {
		lock = " FOR UPDATE"
		switch *role {
		case "off":
			change = "DELETE FROM document_share_links WHERE attachment_id=@sheet;"
		case "reader", "editor":
			change = fmt.Sprintf(`INSERT INTO document_share_links(attachment_id,token,access_role)
SELECT @sheet,%s,%s WHERE @sheet IS NOT NULL ON DUPLICATE KEY UPDATE access_role=%s;`, sqlString(newSheetToken()), sqlString(*role), sqlString(*role))
		default:
			return DocumentShareLink{}, ErrUnauthorized
		}
	}
	rows, err := s.queryRows(fmt.Sprintf(`START TRANSACTION;
SET @sheet=NULL;
SELECT a.id INTO @sheet FROM attachments a JOIN projects p ON p.id=a.project_id
 WHERE a.id=%d AND a.project_id=%d AND a.target_type='document' AND RIGHT(LOWER(a.file_name),5) IN ('.docx','.xlsx') AND a.deleted_at IS NULL AND p.deleted_at IS NULL%s;
%s
SELECT COALESCE(@sheet,0) AS id,COALESCE(l.access_role,'off') AS access_role,COALESCE(l.token,'') AS token
 FROM (SELECT 1) seed LEFT JOIN document_share_links l ON l.attachment_id=@sheet;
COMMIT;`, id, projectID, lock, change))
	if err != nil {
		return DocumentShareLink{}, err
	}
	if len(rows) != 1 || toInt64(rows[0]["id"]) == 0 {
		return DocumentShareLink{}, ErrNotFound
	}
	return DocumentShareLink{Role: rows[0]["access_role"], Token: rows[0]["token"]}, nil
}

func (s *MySQLCLIStore) ResolveDocumentShareLink(token string, userID int64) (projectID, documentID int64, err error) {
	// A token is unique. Return a complete result even for an inaccessible link
	// so a truncated CLI response can be retried without exposing either ID.
	q := fmt.Sprintf(`SELECT COALESCE(MAX(a.project_id),0) AS project_id,COALESCE(MAX(a.id),0) AS id,1 AS complete
 FROM document_share_links l JOIN attachments a ON a.id=l.attachment_id
 WHERE l.token=%s AND RIGHT(LOWER(a.file_name),5) IN ('.docx','.xlsx') AND %s`, sqlString(token), documentAccessSQL("a", strconv.FormatInt(userID, 10), "read"))
	for range 2 {
		rows, err := s.queryRows(q)
		if err != nil {
			return 0, 0, err
		}
		if len(rows) != 1 || rows[0]["complete"] != "1" {
			continue
		}
		projectID, documentID = toInt64(rows[0]["project_id"]), toInt64(rows[0]["id"])
		if documentID == 0 {
			return 0, 0, ErrNotFound
		}
		return projectID, documentID, nil
	}
	return 0, 0, errors.New("incomplete document link response")
}

func linkFromRow(row map[string]string) DocumentShareLink {
	return DocumentShareLink{Token: row["token"], Role: row["role"], Public: row["public_enabled"] == "1", PasswordHash: row["password_hash"], PasswordCiphertext: row["password_ciphertext"]}
}

func (s *MySQLCLIStore) DocumentLinkByToken(token string) (domain.Attachment, DocumentShareLink, error) {
	query := fmt.Sprintf(`SELECT matched.*,1 AS complete FROM (SELECT 1) seed LEFT JOIN (
 SELECT a.*,l.token,l.access_role AS role,l.public_enabled,l.password_hash FROM document_share_links l
 JOIN (SELECT %s FROM attachments WHERE target_type='document' AND deleted_at IS NULL) a ON a.id=l.attachment_id
 JOIN projects p ON p.id=a.project_id AND p.deleted_at IS NULL
 WHERE l.token=%s AND RIGHT(LOWER(a.file_name),5) IN ('.docx','.xlsx')) matched ON TRUE`, attachmentSelectColumns, sqlString(token))
	for range 2 {
		rows, err := s.queryRows(query)
		if err != nil {
			return domain.Attachment{}, DocumentShareLink{}, err
		}
		if len(rows) != 1 || rows[0]["complete"] != "1" {
			continue
		}
		if toInt64(rows[0]["id"]) == 0 {
			return domain.Attachment{}, DocumentShareLink{}, ErrNotFound
		}
		return attachmentFromRow(rows[0]), linkFromRow(rows[0]), nil
	}
	return domain.Attachment{}, DocumentShareLink{}, errors.New("incomplete shared file response")
}

func (s *MySQLCLIStore) ConfigureDocumentLink(projectID, id, userID int64, u DocumentLinkUpdate) (DocumentShareLink, error) {
	hash, err := u.passwordHash()
	if err != nil {
		return DocumentShareLink{}, err
	}
	uid := strconv.FormatInt(userID, 10)
	update := u.Role != nil || u.Password != nil
	change := ""
	if update {
		public, role, pwd, encrypted := "@old_public", "@old_role", "@old_pwd", "@old_encrypted"
		if u.Role != nil {
			public = strconv.FormatBool(*u.Role != "off")
			role = "'reader'"
			if *u.Role == "editor" {
				role = "'editor'"
			}
		}
		if u.Password != nil {
			pwd = sqlString(hash)
			encrypted = sqlString(u.PasswordCiphertext)
		}
		if u.Role != nil && *u.Role == "off" {
			pwd, encrypted = "''", "''"
		}
		change = fmt.Sprintf(`SET @public=%s,@role=%s,@pwd=%s,@encrypted=%s;
SET @invalid=%t AND NOT @public;
SET @token=IF(@old_token='' OR @old_public<>@public OR (NOT @old_public AND @old_pwd=''),%s,@old_token);
DELETE FROM document_share_links WHERE attachment_id=%d AND NOT @invalid AND (@rights & 4)<>0 AND NOT @public AND @pwd='';
INSERT INTO document_share_links(attachment_id,token,access_role,public_enabled,password_hash,password_ciphertext)
 SELECT %d,@token,@role,@public,@pwd,@encrypted WHERE NOT @invalid AND (@rights & 4)<>0 AND (@public OR @pwd<>'')
 ON DUPLICATE KEY UPDATE token=@token,access_role=@role,public_enabled=@public,password_hash=@pwd,password_ciphertext=@encrypted;`, public, role, pwd, encrypted, hash != "", sqlString(newSheetToken()), id, id)
	}
	lock := ""
	if update {
		lock = documentProjectLockSQL(projectID) + ";"
	}
	query := fmt.Sprintf(`START TRANSACTION;%s
SET @rights=0,@invalid=0,@old_public=0,@old_role='reader',@old_token='',@old_pwd='',@old_encrypted='';
SELECT %s, COALESCE(l.public_enabled,0),COALESCE(l.access_role,'reader'),COALESCE(l.token,''),COALESCE(l.password_hash,''),COALESCE(l.password_ciphertext,'')
 INTO @rights,@old_public,@old_role,@old_token,@old_pwd,@old_encrypted FROM attachments a LEFT JOIN document_share_links l ON l.attachment_id=a.id
 WHERE a.id=%d AND a.project_id=%d AND a.target_type='document' AND a.deleted_at IS NULL AND RIGHT(LOWER(a.file_name),5) IN ('.docx','.xlsx');
%s
SELECT @rights AS rights,@invalid AS invalid, COALESCE(l.token,'') AS token,COALESCE(l.access_role,'reader') AS role,COALESCE(l.public_enabled,0) AS public_enabled,COALESCE(l.password_hash,'') AS password_hash,IF((@rights & 4)<>0,COALESCE(l.password_ciphertext,''),'') AS password_ciphertext,1 AS complete
 FROM (SELECT 1) seed LEFT JOIN document_share_links l ON l.attachment_id=%d; COMMIT;`, lock, fileBitsSQL("a", uid), id, projectID, change, id)
	rows, err := s.queryRows(query)
	if err == nil && !update && (len(rows) != 1 || rows[0]["complete"] != "1") {
		rows, err = s.queryRows(query)
	}
	if err != nil {
		return DocumentShareLink{}, err
	}
	if len(rows) != 1 || rows[0]["complete"] != "1" {
		if update {
			// A missing CLI result may follow COMMIT. Read back the requested state
			// without replaying a role change or rotating a capability a second time.
			current, readErr := s.ConfigureDocumentLink(projectID, id, userID, DocumentLinkUpdate{})
			switch {
			case readErr != nil:
				return DocumentShareLink{}, readErr
			case !current.canManage:
				return DocumentShareLink{}, ErrUnauthorized
			case u.Role != nil && *u.Role == "off" && hash != "":
				return DocumentShareLink{}, ErrInvalidState
			case u.Password != nil && hash != "" && !current.Public:
				return DocumentShareLink{}, ErrInvalidState
			}
			roleMatches := u.Role == nil || current.Role == *u.Role
			passwordMatches := u.Password == nil || current.PasswordHash == hash
			closed := u.Role != nil && *u.Role == "off"
			if roleMatches && passwordMatches && (!closed || !current.hasStoredToken) {
				return current, nil
			}
		}
		return DocumentShareLink{}, ErrShareSettingsUnconfirmed
	}
	if !accessBits(rows[0]["rights"]).CanRead {
		return DocumentShareLink{}, ErrNotFound
	}
	if update && !accessBits(rows[0]["rights"]).CanManage {
		return DocumentShareLink{}, ErrUnauthorized
	}
	if rows[0]["invalid"] == "1" {
		return DocumentShareLink{}, ErrInvalidState
	}
	current := linkFromRow(rows[0]).settings()
	current.canManage = accessBits(rows[0]["rights"]).CanManage
	return current, nil
}
