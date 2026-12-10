package store

import (
	"encoding/hex"
	"fmt"
	"time"
)

// A record is either a delivery receipt or a pending confirmation. Claim is
// insert-if-absent; Take consumes a confirmation exactly once across workers.
type GroupBotStore interface {
	GroupBotProjectIDs(channel string) ([]int64, error)
	ClaimGroupBotRecord(projectID int64, key, payload string, expires time.Time) (acquired bool, previous string, err error)
	FinishGroupBotRecord(projectID int64, key, reply string) error
	ReadGroupBotRecord(projectID int64, key string) (string, error)
	ReplaceGroupBotRecord(projectID int64, key, expectedPayload, nextPayload string, expires time.Time) (bool, error)
	ConsumeGroupBotRecord(projectID int64, key, expectedPayload string) (bool, error)
	TakeGroupBotRecord(projectID int64, key string) (string, error)
}

type groupBotRecordKey struct {
	project int64
	key     string
}
type groupBotRecord struct {
	payload string
	expires time.Time
}

func (s *MemoryStore) GroupBotProjectIDs(channel string) ([]int64, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	var ids []int64
	for id, settings := range s.projectAPISettings {
		if _, exists := s.projects[id]; !exists {
			continue
		}
		matches := settings["intake_channel"] == channel
		if channel == "feishu" {
			matches = settings["fs_enabled"] == "1" && settings["fs_transport"] == "long_connection"
		}
		if matches {
			ids = append(ids, id)
		}
	}
	return ids, nil
}

func (s *MemoryStore) ClaimGroupBotRecord(id int64, key, payload string, expires time.Time) (bool, string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	now := time.Now()
	for k, r := range s.groupBotRecords {
		if !now.Before(r.expires) {
			delete(s.groupBotRecords, k)
		}
	}
	if s.groupBotRecords == nil {
		s.groupBotRecords = make(map[groupBotRecordKey]groupBotRecord)
	}
	k := groupBotRecordKey{id, key}
	if previous, ok := s.groupBotRecords[k]; ok {
		return false, previous.payload, nil
	}
	s.groupBotRecords[k] = groupBotRecord{payload, expires}
	return true, "", nil
}

func (s *MemoryStore) FinishGroupBotRecord(id int64, key, reply string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	k := groupBotRecordKey{id, key}
	record, ok := s.groupBotRecords[k]
	if !ok {
		return ErrNotFound
	}
	record.payload = reply
	s.groupBotRecords[k] = record
	return nil
}

func (s *MemoryStore) ReadGroupBotRecord(id int64, key string) (string, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	record := s.groupBotRecords[groupBotRecordKey{id, key}]
	if !time.Now().Before(record.expires) {
		return "", nil
	}
	return record.payload, nil
}

func (s *MemoryStore) ReplaceGroupBotRecord(id int64, key, expectedPayload, nextPayload string, expires time.Time) (bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	k := groupBotRecordKey{id, key}
	record := s.groupBotRecords[k]
	if !time.Now().Before(record.expires) || record.payload != expectedPayload {
		return false, nil
	}
	s.groupBotRecords[k] = groupBotRecord{payload: nextPayload, expires: expires}
	return true, nil
}

func (s *MemoryStore) ConsumeGroupBotRecord(id int64, key, expectedPayload string) (bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	k := groupBotRecordKey{id, key}
	record := s.groupBotRecords[k]
	if !time.Now().Before(record.expires) || record.payload != expectedPayload {
		return false, nil
	}
	delete(s.groupBotRecords, k)
	return true, nil
}

func (s *MemoryStore) TakeGroupBotRecord(id int64, key string) (string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	k := groupBotRecordKey{id, key}
	r := s.groupBotRecords[k]
	delete(s.groupBotRecords, k)
	if !time.Now().Before(r.expires) {
		return "", nil
	}
	return r.payload, nil
}

func (s *MySQLCLIStore) GroupBotProjectIDs(channel string) ([]int64, error) {
	filter := "s.setting_name='intake_channel' AND s.setting_value=" + sqlString(channel)
	if channel == "feishu" {
		filter = `s.setting_name='fs_transport' AND s.setting_value='long_connection'
			AND EXISTS (SELECT 1 FROM project_api_settings enabled WHERE enabled.project_id=s.project_id
				AND enabled.setting_name='fs_enabled' AND enabled.setting_value='1')`
	}
	rows, err := s.queryRows("SELECT s.project_id FROM project_api_settings s JOIN projects p ON p.id=s.project_id AND p.deleted_at IS NULL WHERE " + filter)
	if err != nil {
		return nil, err
	}
	ids := make([]int64, 0, len(rows))
	for _, row := range rows {
		ids = append(ids, toInt64(row["project_id"]))
	}
	return ids, nil
}

func (s *MySQLCLIStore) ClaimGroupBotRecord(id int64, key, payload string, expires time.Time) (bool, string, error) {
	// Keep the claim if a process dies mid-write. Re-executing an uncertain
	// creation on redelivery would create a second work item.
	rows, err := s.queryRows(fmt.Sprintf(`DELETE FROM group_bot_records WHERE expires_at<=UNIX_TIMESTAMP() LIMIT 64;
SET TRANSACTION ISOLATION LEVEL READ COMMITTED;
START TRANSACTION;
DELETE FROM group_bot_records WHERE project_id=%d AND record_key=%s AND expires_at<=UNIX_TIMESTAMP();
INSERT INTO group_bot_records(project_id,record_key,payload,expires_at) VALUES (%d,%s,%s,%d)
 ON DUPLICATE KEY UPDATE record_key=record_key;
SET @acquired=ROW_COUNT();
SELECT @acquired AS acquired, HEX(payload) AS encoded FROM group_bot_records WHERE project_id=%d AND record_key=%s;
COMMIT;`, id, sqlString(key), id, sqlString(key), sqlString(payload), expires.Unix(), id, sqlString(key)))
	if err != nil {
		return false, "", err
	}
	if len(rows) != 1 {
		return false, "", ErrInvalidState
	}
	previous, err := hex.DecodeString(rows[0]["encoded"])
	return rows[0]["acquired"] == "1", string(previous), err
}

func (s *MySQLCLIStore) FinishGroupBotRecord(id int64, key, reply string) error {
	return s.execOnly(fmt.Sprintf("UPDATE group_bot_records SET payload=%s WHERE project_id=%d AND record_key=%s", sqlString(reply), id, sqlString(key)))
}

func (s *MySQLCLIStore) ReadGroupBotRecord(id int64, key string) (string, error) {
	rows, err := s.queryRows(fmt.Sprintf(`SELECT (SELECT HEX(payload) FROM group_bot_records
 WHERE project_id=%d AND record_key=%s AND expires_at>UNIX_TIMESTAMP()) AS encoded`, id, sqlString(key)))
	if err != nil {
		return "", err
	}
	if len(rows) != 1 {
		return "", ErrInvalidState
	}
	b, err := hex.DecodeString(rows[0]["encoded"])
	return string(b), err
}

func (s *MySQLCLIStore) ReplaceGroupBotRecord(id int64, key, expectedPayload, nextPayload string, expires time.Time) (bool, error) {
	rows, err := s.queryRows(fmt.Sprintf(`UPDATE group_bot_records SET payload=%s, expires_at=%d
 WHERE project_id=%d AND record_key=%s AND expires_at>UNIX_TIMESTAMP() AND CAST(payload AS BINARY)=X'%x';
SELECT ROW_COUNT() AS updated`, sqlString(nextPayload), expires.Unix(), id, sqlString(key), expectedPayload))
	if err != nil {
		return false, err
	}
	if len(rows) != 1 || (rows[0]["updated"] != "0" && rows[0]["updated"] != "1") {
		return false, ErrInvalidState
	}
	return rows[0]["updated"] == "1", nil
}

func (s *MySQLCLIStore) ConsumeGroupBotRecord(id int64, key, expectedPayload string) (bool, error) {
	rows, err := s.queryRows(fmt.Sprintf(`DELETE FROM group_bot_records
 WHERE project_id=%d AND record_key=%s AND expires_at>UNIX_TIMESTAMP() AND CAST(payload AS BINARY)=X'%x';
SELECT ROW_COUNT() AS consumed`, id, sqlString(key), expectedPayload))
	if err != nil {
		return false, err
	}
	if len(rows) != 1 || (rows[0]["consumed"] != "0" && rows[0]["consumed"] != "1") {
		return false, ErrInvalidState
	}
	return rows[0]["consumed"] == "1", nil
}

func (s *MySQLCLIStore) TakeGroupBotRecord(id int64, key string) (string, error) {
	rows, err := s.queryRows(fmt.Sprintf(`SET TRANSACTION ISOLATION LEVEL READ COMMITTED;
START TRANSACTION;
SET @pending='';
SELECT HEX(payload) INTO @pending FROM group_bot_records WHERE project_id=%d AND record_key=%s AND expires_at>UNIX_TIMESTAMP() FOR UPDATE;
DELETE FROM group_bot_records WHERE project_id=%d AND record_key=%s;
COMMIT;
SELECT @pending AS encoded;`, id, sqlString(key), id, sqlString(key)))
	if err != nil {
		return "", err
	}
	if len(rows) != 1 {
		return "", ErrInvalidState
	}
	b, err := hex.DecodeString(rows[0]["encoded"])
	return string(b), err
}
