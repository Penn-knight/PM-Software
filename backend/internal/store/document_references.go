package store

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"encoding/xml"
	"errors"
	"fmt"
	"net/url"
	"sort"
	"strconv"
	"strings"
)

type ReferencedDocument struct {
	ID       int64  `json:"id"`
	FileName string `json:"file_name"`
}

type DocumentReferenceList struct {
	References []ReferencedDocument `json:"references"`
	Outgoing   []ReferencedDocument `json:"outgoing"`
}

type documentLink struct {
	ID   int64  `json:"id"`
	Host string `json:"host"`
}

// Native mentions identify the project and document directly. Hyperlinks and
// sync blocks also carry an origin, so another installation's IDs must stay separate.
func indexedDocumentLinks(content []byte, projectID int64) []documentLink {
	if !bytes.Contains(content, []byte("data-word-team")) && !bytes.Contains(content, []byte("documentProject")) && !bytes.Contains(content, []byte("data-word-sync-reference")) {
		return nil
	}
	var model struct {
		HTML   string
		Sheets map[string]struct {
			Cells map[string]struct{ L struct{ Target string } }
		}
	}
	if json.Unmarshal(content, &model) != nil {
		return nil
	}
	links := make(map[documentLink]bool)
	remember := func(project, id int64, host string) {
		if project == projectID && id > 0 && len(host) <= 255 && strings.IndexFunc(host, func(r rune) bool { return r > 127 }) < 0 {
			links[documentLink{id, strings.ToLower(host)}] = true
		}
	}
	addURL := func(raw string) {
		if !strings.Contains(raw, "documentProject") {
			return
		}
		u, err := url.Parse(raw)
		if err != nil || u.User != nil || (u.Scheme != "" && u.Scheme != "https" && u.Scheme != "http") {
			return
		}
		args := u.Query()
		remember(toInt64(args.Get("documentProject")), toInt64(args.Get("document")), u.Host)
	}
	for _, sheet := range model.Sheets {
		for _, cell := range sheet.Cells {
			addURL(cell.L.Target)
		}
	}
	reader := xml.NewDecoder(strings.NewReader(model.HTML))
	reader.Strict = false
	reader.Entity = xml.HTMLEntity
	for {
		tok, err := reader.RawToken()
		if err != nil {
			break
		}
		tag, ok := tok.(xml.StartElement)
		if !ok || (tag.Name.Local != "a" && tag.Name.Local != "span" && tag.Name.Local != "div") {
			continue
		}
		var ref, origin string
		var project, id int64
		for _, attr := range tag.Attr {
			switch attr.Name.Local {
			case "href":
				if tag.Name.Local == "a" {
					addURL(attr.Value)
				}
			case "data-word-team":
				var card struct {
					Type          string
					ID, ProjectID int64
				}
				if json.Unmarshal([]byte(attr.Value), &card) == nil && card.Type == "云文档" {
					remember(card.ProjectID, card.ID, "")
				}
			case "data-word-sync-project":
				project = toInt64(attr.Value)
			case "data-word-sync-document":
				id = toInt64(attr.Value)
			case "data-word-sync-reference":
				ref = attr.Value
			case "data-word-sync-origin":
				origin = attr.Value
			}
		}
		if tag.Name.Local == "div" && ref != "" {
			if u, err := url.Parse(origin); err == nil && u.Host != "" && (u.Scheme == "http" || u.Scheme == "https") && u.User == nil {
				remember(project, id, u.Host)
			}
		}
	}
	result := make([]documentLink, 0, len(links))
	for link := range links {
		result = append(result, link)
	}
	sort.Slice(result, func(i, j int) bool {
		return result[i].ID < result[j].ID || (result[i].ID == result[j].ID && result[i].Host < result[j].Host)
	})
	return result
}

func (s *MemoryStore) DocumentReferences(projectID, id int64, host string) (DocumentReferenceList, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	result := DocumentReferenceList{[]ReferencedDocument{}, []ReferencedDocument{}}
	if s.documentReferences == nil {
		s.documentReferences = make(map[documentContentKey][]documentLink)
	}
	seenOutgoing := make(map[int64]bool)
	for _, source := range s.attachments {
		if source.ProjectID != projectID || source.TargetType != "document" {
			continue
		}
		key := documentContentKey{projectID, source.ID, source.StorageKey}
		links, cached := s.documentReferences[key]
		if !cached {
			links = indexedDocumentLinks(s.documentEditorContent[key], projectID)
			s.documentReferences[key] = links
		}
		for _, link := range links {
			if link.ID == source.ID || link.Host != "" && link.Host != host {
				continue
			}
			if source.ID == id && !seenOutgoing[link.ID] {
				if target, ok := s.attachments[link.ID]; ok && target.TargetType == "document" && target.ProjectID == projectID {
					result.Outgoing = append(result.Outgoing, ReferencedDocument{target.ID, target.FileName})
					seenOutgoing[link.ID] = true
				}
			} else if link.ID == id {
				result.References = append(result.References, ReferencedDocument{source.ID, source.FileName})
				break
			}
		}
	}
	for _, docs := range [][]ReferencedDocument{result.References, result.Outgoing} {
		sort.Slice(docs, func(i, j int) bool { return docs[i].ID < docs[j].ID })
	}
	return result, nil
}

// The zero target is the completeness marker. Every edge belongs to one
// immutable revision, making retries and simultaneous legacy backfills idempotent.
func indexDocumentLinksSQL(projectID, source int64, key string, links []documentLink, condition string) string {
	records := append([]documentLink{{}}, links...)
	data, _ := json.Marshal(records)
	return fmt.Sprintf(`INSERT IGNORE INTO document_reference_edges(project_id,attachment_id,storage_key,target_id,link_host)
SELECT %d,%d,%s,link.id,link.host FROM JSON_TABLE(%s,'$[*]' COLUMNS(id BIGINT PATH '$.id',host VARCHAR(255) PATH '$.host')) link WHERE %s`, projectID, source, sqlString(key), sqlString(string(data)), condition)
}

func (s *MySQLCLIStore) backfillDocumentLinks(projectID int64) error {
	// Old versions had no index. Scan only missing *current* revisions, in
	// batches, and transfer content only if it can contain a supported link.
	const query = `SELECT missing.attachment_id,missing.storage_key,OCTET_LENGTH(missing.body) AS size,REPLACE(TO_BASE64(missing.body),CHAR(10),'') AS data FROM (
 SELECT c.attachment_id,c.storage_key,IF(LOCATE('documentProject',c.content) OR LOCATE('data-word-team',c.content) OR LOCATE('data-word-sync-reference',c.content),c.content,'') AS body
 FROM attachments a JOIN document_editor_content c ON c.project_id=a.project_id AND c.attachment_id=a.id AND c.storage_key=a.storage_key
 LEFT JOIN document_reference_edges marker ON marker.project_id=a.project_id AND marker.attachment_id=a.id AND marker.storage_key=a.storage_key AND marker.target_id=0 AND marker.link_host=''
 WHERE a.project_id=%d AND a.id>%d AND a.target_type='document' AND a.deleted_at IS NULL AND marker.target_id IS NULL
 ORDER BY a.id LIMIT 8) missing ORDER BY missing.attachment_id`
	var after int64
	for {
		rows, err := s.queryRows(fmt.Sprintf(query, projectID, after))
		if err != nil || len(rows) == 0 {
			return err
		}
		statements := []string{"START TRANSACTION"}
		for _, row := range rows {
			body, err := base64.StdEncoding.DecodeString(row["data"])
			if err != nil || strconv.Itoa(len(body)) != row["size"] {
				return errors.New("incomplete document reference data")
			}
			after = toInt64(row["attachment_id"])
			statements = append(statements, indexDocumentLinksSQL(projectID, after, row["storage_key"], indexedDocumentLinks(body, projectID), "1"))
		}
		statements = append(statements, "COMMIT")
		if err = s.execOnly(strings.Join(statements, ";\n") + ";"); err != nil {
			return err
		}
		if len(rows) < 8 {
			return nil
		}
	}
}

func (s *MySQLCLIStore) DocumentReferences(projectID, id int64, host string) (DocumentReferenceList, error) {
	result := DocumentReferenceList{[]ReferencedDocument{}, []ReferencedDocument{}}
	if err := s.backfillDocumentLinks(projectID); err != nil {
		return result, err
	}
	query := fmt.Sprintf(`SELECT DISTINCT IF(e.attachment_id=%[2]d,'outgoing','incoming') AS direction,
 IF(e.attachment_id=%[2]d,t.id,a.id) AS id,IF(e.attachment_id=%[2]d,t.file_name,a.file_name) AS file_name
 FROM document_reference_edges e
 JOIN attachments a ON a.id=e.attachment_id AND a.project_id=e.project_id AND a.storage_key=e.storage_key AND a.target_type='document' AND a.deleted_at IS NULL
 JOIN attachments t ON t.id=e.target_id AND t.project_id=e.project_id AND t.target_type='document' AND t.deleted_at IS NULL
 WHERE e.project_id=%[1]d AND (e.target_id=%[2]d OR e.attachment_id=%[2]d) AND a.id<>t.id AND (e.link_host='' OR e.link_host=%[3]s)
 ORDER BY direction,id`, projectID, id, sqlString(host))
	rows, err := s.queryRows(query)
	for _, row := range rows {
		entry := ReferencedDocument{toInt64(row["id"]), row["file_name"]}
		if row["direction"] == "outgoing" {
			result.Outgoing = append(result.Outgoing, entry)
		} else {
			result.References = append(result.References, entry)
		}
	}
	return result, err
}
