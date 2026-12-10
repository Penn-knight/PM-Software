package store

import (
	"errors"
	"fmt"
	"os"
	"strings"
	"testing"
	"time"

	"project-management-system/backend/internal/domain"
)

func TestDocumentFolderACLInheritance(t *testing.T) { exerciseDocumentACL(t, NewMemoryStore()) }

func TestDocumentFolderPathLengthWithPrivateRoot(t *testing.T) {
	for _, scope := range []string{"project", "shared"} {
		// Keep every component below its individual limit in both test cases.
		tail := strings.Repeat("/"+strings.Repeat("测", 90), 5) + "/" + strings.Repeat("试", 512-len(scope)-456)
		for _, root := range []string{scope, scope + ":9223372036854775807", scope + "~9223372036854775807"} {
			path := root + tail
			if n := documentFolderPathLength(path); n != 512 {
				t.Fatalf("logical length %d; want 512", n)
			}
			if err := validateFolderPath(path); err != nil {
				t.Fatalf("512-character folder under %s: %v", root, err)
			}
			if err := validateFolderPath(path + "长"); !errors.Is(err, ErrInvalidState) {
				t.Fatalf("513-character folder under %s: %v", root, err)
			}
		}
	}
}

func TestMySQLDocumentFolderACLInheritance(t *testing.T) {
	dsn := os.Getenv("PM_MYSQL_ACL_TEST_DSN")
	if dsn == "" {
		t.Skip("requires a migrated, seeded, isolated ACL test database")
	}
	db, err := NewMySQLCLIStore(dsn)
	if err != nil {
		t.Fatal(err)
	}
	if db.config.Database != "pm_acl_test" && !strings.HasPrefix(db.config.Database, "pm_acl_test_") {
		t.Fatal("requires an isolated ACL test database")
	}
	exerciseDocumentACL(t, db)
}

func TestMySQLLegacyDocumentFoldersKeepSeparateOwnersPrivate(t *testing.T) {
	dsn := os.Getenv("PM_MYSQL_ACL_TEST_DSN")
	if dsn == "" {
		t.Skip("requires a migrated, seeded, isolated ACL test database")
	}
	db, err := NewMySQLCLIStore(dsn)
	if err != nil {
		t.Fatal(err)
	}
	if db.config.Database != "pm_acl_test" && !strings.HasPrefix(db.config.Database, "pm_acl_test_") {
		t.Fatal("requires an isolated ACL test database")
	}
	schema, err := os.ReadFile("../../migrations/001_initial_schema.sql")
	if err != nil {
		t.Fatal(err)
	}
	_, after, start := strings.Cut(string(schema), "INSERT IGNORE INTO document_folders(project_id,path,created_by,created_at)")
	migration, _, end := strings.Cut(after, ";")
	if !start || !end {
		t.Fatal("folder backfill statement missing")
	}
	root := fmt.Sprintf("project/legacy-%d", time.Now().UnixNano())
	ids := make([]int64, 0, 2)
	for i, owner := range []int64{2, 3} {
		path := fmt.Sprintf("%s/%d", root, i)
		id, err := db.execInsert(fmt.Sprintf(`INSERT INTO attachments(project_id,target_type,target_id,file_name,file_size,storage_key,uploaded_by,document_path)
 VALUES(1,'document',1,'legacy.docx',1,%s,%d,%s); SELECT LAST_INSERT_ID() AS id;`, sqlString(path), owner, sqlString(path)))
		if err != nil {
			t.Fatal(err)
		}
		ids = append(ids, id)
	}
	for i := 0; i < 2; i++ {
		if err := db.execOnly("INSERT IGNORE INTO document_folders(project_id,path,created_by,created_at)" + migration + ";"); err != nil {
			t.Fatal(err)
		}
	}
	for i, owner := range []int64{2, 3} {
		parent, err := db.DocumentResourceAccess(1, 0, root, owner)
		if err != nil || parent.CanRead {
			t.Fatalf("ambiguous parent was exposed: %+v %v", parent, err)
		}
		foreign, err := db.DocumentResourceAccess(1, ids[1-i], "", owner)
		if err != nil || foreign.CanRead {
			t.Fatalf("peer's file was exposed: %+v %v", foreign, err)
		}
		own, err := db.DocumentResourceAccess(1, ids[i], "", owner)
		if err != nil || !own.CanManage {
			t.Fatalf("lost own file: %+v %v", own, err)
		}
	}
}

func exerciseDocumentACL(t *testing.T, db Store) {
	t.Helper()
	owner, _ := db.UserByID(2)
	recipient, _ := db.UserByID(3)
	admin, _ := db.UserByID(1)
	var memberID int64
	for _, m := range db.ListProjectMembers(1) {
		if m.UserID == recipient.ID {
			memberID = m.ID
		}
	}
	if memberID == 0 {
		m, err := db.AddProjectMember(AddProjectMemberInput{ProjectID: 1, UserID: recipient.ID, Role: domain.ProjectRoleDeveloper})
		if err != nil {
			t.Fatal(err)
		}
		memberID = m.ID
	}
	path := fmt.Sprintf("project/质检_%%%d", time.Now().UnixNano())
	child := path + "/小组"
	nearby := path + "X"
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	for _, p := range []string{path, child, nearby} {
		must(db.CreateDocumentFolder(1, p, owner, "说明"))
	}
	makeFile := func(path string, actor domain.User) (domain.Attachment, error) {
		return db.CreateAttachment(CreateAttachmentInput{ProjectID: 1, TargetType: "document", TargetID: 1, FileName: "A.docx", FileSize: 4, StorageKey: fmt.Sprintf("acl-%d", time.Now().UnixNano()), DocumentPath: path}, actor)
	}
	file, err := makeFile(child, owner)
	must(err)
	other, err := makeFile(child, owner)
	must(err)
	outside, err := makeFile(nearby, owner)
	must(err)
	assertAccess := func(actor domain.User, id int64, path string, want DocumentAccess) {
		t.Helper()
		got, err := db.DocumentResourceAccess(1, id, path, actor.ID)
		if err != nil || got != want {
			t.Fatalf("user %d resource %d %s access %+v, %v; want %+v", actor.ID, id, path, got, err, want)
		}
	}
	grant := func(id int64, p string, role DocumentCollaboratorRole, del bool) {
		t.Helper()
		must(db.SetDocumentResourceGrant(1, id, p, memberID, DocumentGrant{role, del}, owner))
	}
	assertAccess(admin, file.ID, "", DocumentAccess{})
	assertAccess(recipient, 0, path, DocumentAccess{})
	assertAccess(owner, file.ID, "", documentOwnerAccess)
	grant(file.ID, "", DocumentReader, false)
	docs, folders, err := db.DocumentLibraryAccess(1, recipient.ID)
	must(err)
	if !docs[file.ID].CanRead || docs[other.ID].CanRead || docs[outside.ID].CanRead {
		t.Fatalf("file-only share exposed peers: %v", docs)
	}
	for _, f := range folders {
		if strings.HasPrefix(f.Path, path) {
			t.Fatalf("file-only share exposed path: %+v", f)
		}
	}
	inherited, err := db.DocumentInheritedGrants(1, file.ID, "")
	must(err)
	if inherited[owner.ID] != documentOwnerAccess || inherited[recipient.ID].CanRead {
		t.Fatalf("direct recipient appeared as inherited: %v", inherited)
	}
	if _, err := makeFile(child, recipient); err == nil {
		t.Fatal("could upload into private folder")
	}
	grant(0, path, DocumentEditor, false)
	inherited, err = db.DocumentInheritedGrants(1, file.ID, "")
	must(err)
	if inherited[recipient.ID] != (DocumentAccess{CanRead: true, CanEdit: true}) {
		t.Fatal("missing inherited editor", inherited)
	}
	assertAccess(recipient, file.ID, "", DocumentAccess{CanRead: true, CanEdit: true})
	assertAccess(recipient, 0, child, DocumentAccess{CanRead: true, CanEdit: true})
	assertAccess(recipient, outside.ID, "", DocumentAccess{})
	newFile, err := makeFile(child, recipient)
	must(err)
	assertAccess(recipient, newFile.ID, "", documentOwnerAccess)
	assertAccess(owner, newFile.ID, "", documentOwnerAccess)
	if err := db.ManageDocument(1, file.ID, "", "", true, recipient); !errors.Is(err, ErrUnauthorized) {
		t.Fatal("editor could delete", err)
	}
	if err := db.SetDocumentResourceGrant(1, 0, path, memberID, DocumentGrant{DocumentManager, true}, recipient); !errors.Is(err, ErrUnauthorized) {
		t.Fatal("grantee could grant self delete", err)
	}
	grant(0, path, DocumentManager, false)
	personal := child + "/成员工作区"
	must(db.CreateDocumentFolder(1, personal, recipient))
	if err := db.MoveDocument(1, file.ID, personal, recipient); !errors.Is(err, ErrUnauthorized) {
		t.Fatal("moving into recipient-owned folder granted deletion", err)
	}
	must(db.MoveDocument(1, file.ID, path, recipient))
	must(db.MoveDocument(1, file.ID, child, recipient))
	must(db.ManageDocument(1, other.ID, "", "新名.docx", false, recipient))
	if err := db.ManageDocument(1, file.ID, "", "", true, recipient); !errors.Is(err, ErrUnauthorized) {
		t.Fatal("manager could delete without grant", err)
	}
	grant(0, path, DocumentReader, true)
	assertAccess(recipient, other.ID, "", DocumentAccess{CanRead: true, CanDelete: true})
	must(db.ManageDocument(1, other.ID, "", "", true, recipient))
	grant(0, path, RemoveDocumentCollaborator, false)
	assertAccess(recipient, file.ID, "", DocumentAccess{CanRead: true})
	assertAccess(recipient, 0, child, DocumentAccess{})
	must(db.ManageDocument(1, 0, path, "更名"+strings.TrimPrefix(path, "project/"), false, owner))
	newPath := "project/更名" + strings.TrimPrefix(path, "project/")
	assertAccess(owner, 0, newPath+"/小组", documentOwnerAccess)
	after, ok := db.AttachmentByID(file.ID)
	if !ok || after.DocumentPath != newPath+"/小组" {
		t.Fatal("descendant path lost", after)
	}
	must(db.MoveDocument(1, file.ID, nearby, owner))
	must(db.ManageDocument(1, 0, newPath, "", true, owner))
	assertAccess(recipient, file.ID, "", DocumentAccess{CanRead: true})
	must(db.ManageDocument(1, 0, nearby, "", true, owner))
	for _, scope := range []string{"project", "shared"} {
		t.Run(scope+"_private_root_names", func(t *testing.T) {
			exercisePrivateRootNames(t, db, scope, owner, recipient, memberID)
		})
	}
}

func exercisePrivateRootNames(t *testing.T, db Store, scope string, alice, bob domain.User, bobMember int64) {
	t.Helper()
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	duplicate := func(err error) {
		t.Helper()
		if !errors.Is(err, ErrDuplicate) {
			t.Fatalf("want duplicate, got %v", err)
		}
	}
	name := fmt.Sprintf("传奇-M-%d", time.Now().UnixNano())
	root := scope + "/" + name
	must(db.CreateDocumentFolder(1, root, alice))
	must(db.CreateDocumentFolder(1, root, bob))
	duplicate(db.CreateDocumentFolder(1, root, bob))
	duplicate(db.CreateDocumentFolder(1, root, alice))
	bobPath := fmt.Sprintf("%s:%d/%s", scope, bob.ID, name)
	if DocumentFolderScope(bobPath+"/子") != scope {
		t.Fatal("incorrect public root for descendant", bobPath)
	}
	bobFolder, err := db.DocumentFolderByPath(1, bobPath)
	must(err)
	if bobFolder.CreatedBy != bob.ID {
		t.Fatal("wrong creator", bobFolder)
	}
	for _, pair := range []struct {
		actor      domain.User
		own, other string
	}{{alice, root, bobPath}, {bob, bobPath, root}} {
		must(db.CreateDocumentFolder(1, pair.own+"/子", pair.actor))
		access, err := db.DocumentResourceAccess(1, 0, pair.other, pair.actor.ID)
		must(err)
		if access.CanRead {
			t.Fatal("private sibling was visible", pair.other)
		}
	}
	must(db.SetDocumentResourceGrant(1, 0, root, bobMember, DocumentGrant{DocumentManager, false}, alice))
	duplicate(db.CreateDocumentFolder(1, root+"/子", bob))
	next := name + "-更名"
	must(db.CreateDocumentFolder(1, scope+"/"+next, bob))
	must(db.ManageDocument(1, 0, root, next, false, bob))
	renamed := fmt.Sprintf("%s:%d/%s", scope, alice.ID, next)
	access, err := db.DocumentResourceAccess(1, 0, renamed+"/子", bob.ID)
	must(err)
	if !access.CanManage || access.CanDelete {
		t.Fatalf("inherited grant changed after manager rename: %+v", access)
	}
	duplicate(db.CreateDocumentFolder(1, root, bob)) // The plain name is free but Bob still owns a namespaced folder.
	duplicate(db.ManageDocument(1, 0, scope+"/"+next, name, false, bob))
	must(db.ManageDocument(1, 0, renamed, "", true, alice))
	must(db.ManageDocument(1, 0, bobPath, "", true, bob))
	must(db.ManageDocument(1, 0, scope+"/"+next, "", true, bob))

	ready := make(chan struct{})
	results := make(chan error, 4)
	for _, actor := range []domain.User{alice, bob, alice, bob} {
		go func(actor domain.User) {
			<-ready
			results <- db.CreateDocumentFolder(1, root, actor)
		}(actor)
	}
	close(ready)
	created := 0
	for i := 0; i < 4; i++ {
		if err := <-results; err == nil {
			created++
		} else {
			duplicate(err)
		}
	}
	if created != 2 {
		t.Fatalf("concurrent retries created %d folders for two users", created)
	}
	first, err := db.DocumentFolderByPath(1, root)
	must(err)
	for _, actor := range []domain.User{alice, bob} {
		path := root
		if actor.ID != first.CreatedBy {
			path = fmt.Sprintf("%s:%d/%s", scope, actor.ID, name)
		}
		must(db.ManageDocument(1, 0, path, "", true, actor))
	}
}
