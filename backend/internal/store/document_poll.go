package store

import (
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"slices"
	"strings"
	"time"
)

var pollIDPattern = regexp.MustCompile(`^[A-Za-z0-9_-]{1,80}$`)
var ErrInvalidPollChoice = errors.New("请选择有效的投票选项")
var ErrPollClosed = errors.New("投票已截止")

type pollOption struct {
	ID    string `json:"id"`
	Label string `json:"label"`
}

// PublishedPoll extracts only the settings needed to authorize a vote from an editor block.
func PublishedPoll(raw string) (string, json.RawMessage) {
	var block struct {
		pollDefinition
		ID        string `json:"id"`
		Published bool   `json:"published"`
		Timed     bool   `json:"timed"`
	}
	if len(raw) > 64<<10 || json.Unmarshal([]byte(raw), &block) != nil || !block.Published || !ValidDocumentPollID(block.ID) || block.pollDefinition.validate(nil) != nil {
		return "", nil
	}
	if !block.Timed {
		block.Deadline = nil
	}
	data, _ := json.Marshal(block.pollDefinition)
	return block.ID, data
}

type pollDefinition struct {
	Title     string       `json:"title"`
	Options   []pollOption `json:"options"`
	Multiple  bool         `json:"multiple"`
	Anonymous bool         `json:"anonymous"`
	Deadline  *time.Time   `json:"deadline"`
	Closed    bool         `json:"closed"`
}
type pollBallot struct {
	Choices   []string          `json:"choices"`
	Labels    map[string]string `json:"labels,omitempty"`
	Anonymous bool              `json:"-"`
}
type DocumentPollVote struct {
	Choices  []string        `json:"choices"`
	Expected *pollDefinition `json:"expected"`
}
type namedPollBallot struct {
	Name    string   `json:"name"`
	Choices []string `json:"choices"`
}
type DocumentPollResult struct {
	Counts map[string]int    `json:"counts"`
	Total  int               `json:"total"`
	Mine   []string          `json:"mine"`
	Voters []namedPollBallot `json:"voters,omitempty"`
	Closed bool              `json:"closed"`
}
type documentPollKey struct {
	documentID int64
	pollID     string
}

type PollFileRevision string

func (r PollFileRevision) Error() string { return "the poll is stored in the uploaded DOCX" }

type NativePollDefinition struct {
	Revision   string
	Definition json.RawMessage
}

func readNativePoll(revision string, native *NativePollDefinition) (pollDefinition, error) {
	var d pollDefinition
	if native == nil {
		return d, PollFileRevision(revision)
	}
	if native.Revision != revision {
		return d, ErrVersionConflict
	}
	if json.Unmarshal(native.Definition, &d) != nil {
		return d, ErrNotFound
	}
	return d, nil
}

func ValidDocumentPollID(key string) bool { return pollIDPattern.MatchString(key) }
func (d pollDefinition) closed() bool {
	return d.Closed || d.Deadline != nil && !time.Now().Before(*d.Deadline)
}
func (d pollDefinition) validate(vote *DocumentPollVote) error {
	if len(d.Options) < 2 || len(d.Options) > 30 {
		return ErrNotFound
	}
	ids := make(map[string]bool, len(d.Options))
	for _, o := range d.Options {
		if !ValidDocumentPollID(o.ID) || ids[o.ID] {
			return ErrNotFound
		}
		ids[o.ID] = true
	}
	if vote == nil {
		return nil
	}
	if d.closed() {
		return ErrPollClosed
	}
	expected := vote.Expected
	if expected == nil || expected.Anonymous != d.Anonymous || expected.Multiple != d.Multiple || len(expected.Options) != len(d.Options) || d.Title != "" && expected.Title != d.Title {
		return ErrVersionConflict
	}
	for i, option := range d.Options {
		shown := expected.Options[i]
		if shown.ID != option.ID || option.Label != "" && shown.Label != option.Label {
			return ErrVersionConflict
		}
	}
	if len(vote.Choices) < 1 || len(vote.Choices) > len(d.Options) || !d.Multiple && len(vote.Choices) != 1 {
		return ErrInvalidPollChoice
	}
	for _, id := range vote.Choices {
		if !ids[id] {
			return ErrInvalidPollChoice
		}
		delete(ids, id)
	}
	return nil
}

func (d pollDefinition) result() DocumentPollResult {
	out := DocumentPollResult{Counts: map[string]int{}, Mine: []string{}, Closed: d.closed()}
	for _, option := range d.Options {
		out.Counts[option.ID] = 0
	}
	return out
}
func (r *DocumentPollResult) count(d pollDefinition, ballot pollBallot, name string, mine bool) {
	choices := make([]string, 0, len(ballot.Choices))
	for _, id := range ballot.Choices {
		for _, option := range d.Options {
			if option.ID == id && (ballot.Labels[id] == "" || option.Label == "" || ballot.Labels[id] == option.Label) {
				choices = append(choices, id)
				break
			}
		}
	}
	if len(choices) == 0 || !d.Multiple && len(choices) > 1 {
		return
	}
	r.Total++
	for _, id := range choices {
		r.Counts[id]++
	}
	if mine {
		r.Mine = choices
	}
	if !d.Anonymous && !ballot.Anonymous {
		r.Voters = append(r.Voters, namedPollBallot{Name: name, Choices: choices})
	}
}

func (d pollDefinition) ballot(vote *DocumentPollVote) pollBallot {
	b := pollBallot{Choices: slices.Clone(vote.Choices), Labels: map[string]string{}, Anonymous: d.Anonymous}
	for _, option := range d.Options {
		if option.Label != "" && slices.Contains(b.Choices, option.ID) {
			b.Labels[option.ID] = option.Label
		}
	}
	return b
}

func (s *MemoryStore) DocumentPoll(projectID, id int64, pollID string, userID int64, vote *DocumentPollVote, native *NativePollDefinition) (DocumentPollResult, error) {
	var empty DocumentPollResult
	s.mu.Lock()
	defer s.mu.Unlock()
	item, found := s.attachments[id]
	if !found || item.ProjectID != projectID || item.TargetType != "document" || !ValidDocumentPollID(pollID) {
		return empty, ErrNotFound
	}
	if !s.canReadDocumentLocked(userID, item) {
		return empty, ErrUnauthorized
	}
	var content struct {
		Polls map[string]pollDefinition `json:"polls"`
	}
	var def pollDefinition
	raw := s.documentEditorContent[documentContentKey{projectID, id, item.StorageKey}]
	if len(raw) == 0 {
		if !strings.HasSuffix(strings.ToLower(item.FileName), ".docx") {
			return empty, ErrNotFound
		}
		var err error
		if def, err = readNativePoll(item.StorageKey, native); err != nil {
			return empty, err
		}
	} else {
		if native != nil {
			return empty, ErrVersionConflict
		}
		if json.Unmarshal(raw, &content) != nil {
			return empty, ErrNotFound
		}
		def = content.Polls[pollID]
	}
	if err := def.validate(vote); err != nil {
		return empty, err
	}
	key := documentPollKey{id, pollID}
	ballots := s.documentPollBallots[key]
	if vote != nil {
		if ballots == nil {
			ballots = make(map[int64]pollBallot)
			s.documentPollBallots[key] = ballots
		}
		b := def.ballot(vote)
		b.Anonymous = b.Anonymous || ballots[userID].Anonymous
		ballots[userID] = b
	}
	result := def.result()
	for voter, b := range ballots {
		result.count(def, b, s.users[voter].User.DisplayName, userID == voter)
	}
	return result, nil
}

func (s *MySQLCLIStore) DocumentPoll(projectID, id int64, pollID string, userID int64, vote *DocumentPollVote, native *NativePollDefinition) (DocumentPollResult, error) {
	var empty DocumentPollResult
	if !ValidDocumentPollID(pollID) {
		return empty, ErrNotFound
	}
	from := fmt.Sprintf(`FROM attachments a JOIN projects p ON p.id=a.project_id JOIN users u ON u.id=%d
 LEFT JOIN project_members m ON m.project_id=p.id AND m.user_id=u.id`, userID)
	where := fmt.Sprintf("a.id=%d AND a.project_id=%d AND %s", id, projectID, documentReaderSQL())
	// Read just the published definition, rather than transporting the entire document for every vote.
	query := fmt.Sprintf(`SELECT a.storage_key AS revision,(c.content IS NULL AND LOWER(a.file_name) LIKE '%%.docx') AS native,REPLACE(TO_BASE64(JSON_EXTRACT(CONVERT(c.content USING utf8mb4),%s)),CHAR(10),'') AS definition %s
 LEFT JOIN document_editor_content c ON c.project_id=a.project_id AND c.attachment_id=a.id AND c.storage_key=a.storage_key WHERE %s`, sqlString("$.\"polls\".\""+pollID+"\""), from, where)
	rows, err := s.queryRows(query)
	if err != nil {
		return empty, err
	}
	if len(rows) != 1 {
		return empty, ErrNotFound
	}
	var def pollDefinition
	revision := rows[0]["revision"]
	if rows[0]["native"] == "1" {
		if def, err = readNativePoll(revision, native); err != nil {
			return empty, err
		}
	} else {
		if native != nil {
			return empty, ErrVersionConflict
		}
		raw, err := base64.StdEncoding.DecodeString(rows[0]["definition"])
		if err != nil || json.Unmarshal(raw, &def) != nil {
			return empty, ErrNotFound
		}
	}
	if err := def.validate(vote); err != nil {
		return empty, err
	}
	closed := "FALSE"
	if def.Closed {
		closed = "TRUE"
	} else if def.Deadline != nil {
		closed = "UTC_TIMESTAMP(6)>=" + sqlString(def.Deadline.UTC().Format("2006-01-02 15:04:05.000000"))
	}
	write := ""
	lock := ""
	if vote != nil {
		lock = " FOR UPDATE"
		encoded, _ := json.Marshal(def.ballot(vote))
		write = fmt.Sprintf(`INSERT INTO document_poll_ballots(attachment_id,poll_id,user_id,choices,anonymous)
 SELECT %d,%s,%d,%s,%t WHERE @allowed AND NOT @closed
 ON DUPLICATE KEY UPDATE choices=%s,anonymous=(anonymous OR %t);`, id, sqlString(pollID), userID, sqlString(string(encoded)), def.Anonymous, sqlString(string(encoded)), def.Anonymous)
	}
	// A document revision change between validation and committing a ballot must force a retry.
	query = fmt.Sprintf(`START TRANSACTION;
 SET @allowed=0;
 SELECT 1 INTO @allowed %s WHERE %s AND BINARY a.storage_key=BINARY %s%s;
 SET @closed=(%s);
 %s
 SELECT @allowed AS allowed,@closed AS closed,b.user_id,b.choices,b.anonymous,v.display_name
 FROM (SELECT 1) seed LEFT JOIN document_poll_ballots b ON @allowed AND b.attachment_id=%d AND b.poll_id=%s
 LEFT JOIN users v ON v.id=b.user_id ORDER BY b.user_id;
 COMMIT;`, from, where, sqlString(revision), lock, closed, write, id, sqlString(pollID))
	rows, err = s.queryRows(query)
	if err != nil {
		return empty, err
	}
	if len(rows) == 0 || rows[0]["allowed"] == "" {
		return empty, errors.New("incomplete poll response")
	}
	if rows[0]["allowed"] != "1" {
		return empty, ErrVersionConflict
	}
	if vote != nil && rows[0]["closed"] == "1" {
		return empty, ErrPollClosed
	}
	result := def.result()
	result.Closed = rows[0]["closed"] == "1"
	for _, row := range rows {
		voter := toInt64(row["user_id"])
		if voter <= 0 {
			continue
		}
		b := pollBallot{Anonymous: row["anonymous"] == "1"}
		raw := []byte(row["choices"])
		var target any = &b
		if len(raw) > 0 && raw[0] == '[' {
			target = &b.Choices
		}
		if err := json.Unmarshal(raw, target); err != nil {
			return empty, err
		}
		result.count(def, b, row["display_name"], userID == voter)
	}
	return result, nil
}
