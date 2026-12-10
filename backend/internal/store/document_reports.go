package store

import (
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"

	"project-management-system/backend/internal/domain"
)

type DocumentReport struct {
	ProjectID   int64
	ReporterID  int64
	FileName    string
	Reason      string
	Description string
	Evidence    []CreateCommentAttachmentInput
}

func (s *MemoryStore) ReportDocument(projectID, id int64, input DocumentReport, actor domain.User) (int64, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	item, ok := s.attachments[id]
	if !ok || item.ProjectID != projectID || item.TargetType != "document" {
		return 0, ErrNotFound
	}
	if !s.canReadDocumentLocked(actor.ID, item) {
		return 0, ErrUnauthorized
	}
	reportID := int64(len(s.documentReports) + 1)
	delivered := false
	for uid, user := range s.users {
		if user.User.Status == "active" && s.canManageProjectLocked(user.User, projectID) {
			s.appendNotificationLocked(uid, "文档举报", "有一份文档举报待查看", "document_report", reportID, actor.ID)
			delivered = true
		}
	}
	if !delivered {
		return 0, errors.New("没有可接收举报的管理员")
	}
	if !s.canManageProjectLocked(actor, projectID) {
		s.appendNotificationLocked(actor.ID, "举报已提交", "点击查看已提交的举报", "document_report", reportID, actor.ID)
	}
	if s.documentReports == nil {
		s.documentReports = make(map[int64]DocumentReport)
	}
	input.ProjectID, input.ReporterID, input.FileName = projectID, actor.ID, item.FileName
	s.documentReports[reportID] = input
	return reportID, nil
}

func (s *MemoryStore) DocumentReportByID(id int64, actor domain.User) (DocumentReport, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	item, ok := s.documentReports[id]
	if !ok || (item.ReporterID != actor.ID && !s.canManageProjectLocked(actor, item.ProjectID)) {
		return DocumentReport{}, ErrNotFound
	}
	return item, nil
}

const reportManagerSQL = "admin.status='active' AND admin.deleted_at IS NULL AND (admin.company_role IN ('admin','super_admin') OR EXISTS(SELECT 1 FROM project_members pm WHERE pm.user_id=admin.id AND pm.project_id=a.project_id AND pm.role='owner'))"

func (s *MySQLCLIStore) ReportDocument(projectID, id int64, input DocumentReport, actor domain.User) (int64, error) {
	data, err := json.Marshal(input)
	if err != nil {
		return 0, err
	}
	query := fmt.Sprintf(`START TRANSACTION;
INSERT INTO document_reports(project_id,document_id,reporter_id,detail)
SELECT a.project_id,a.id,u.id,JSON_SET(%s,'$.FileName',a.file_name)
 FROM attachments a JOIN projects p ON p.id=a.project_id JOIN users u ON u.id=%d
 LEFT JOIN project_members m ON m.project_id=p.id AND m.user_id=u.id
 WHERE a.project_id=%d AND a.id=%d AND %s AND EXISTS(SELECT 1 FROM users admin WHERE %s);
SET @report=IF(ROW_COUNT()=1,LAST_INSERT_ID(),0);
INSERT INTO notifications(receiver_id,title,content,target_type,target_id,actor_id)
SELECT admin.id,'文档举报','有一份文档举报待查看','document_report',@report,%d FROM document_reports a
 JOIN users admin ON %s WHERE a.id=@report;
SET @delivered=ROW_COUNT();
INSERT INTO notifications(receiver_id,title,content,target_type,target_id,actor_id)
SELECT a.reporter_id,'举报已提交','点击查看已提交的举报','document_report',a.id,a.reporter_id FROM document_reports a
WHERE a.id=@report AND @delivered>0 AND NOT EXISTS(SELECT 1 FROM notifications n WHERE n.target_type='document_report' AND n.target_id=a.id AND n.receiver_id=a.reporter_id);
DELETE FROM document_reports WHERE id=@report AND @delivered=0;
COMMIT;
SELECT IF(@delivered>0,@report,0) AS id;`, sqlString(string(data)), actor.ID, projectID, id, documentReaderSQL(), reportManagerSQL, actor.ID, reportManagerSQL)
	rows, err := s.queryRows(query)
	if err != nil {
		return 0, err
	}
	if len(rows) != 1 || toInt64(rows[0]["id"]) < 1 {
		return 0, errors.New("未能将举报提交给管理员")
	}
	return toInt64(rows[0]["id"]), nil
}

func (s *MySQLCLIStore) DocumentReportByID(id int64, actor domain.User) (DocumentReport, error) {
	rows, err := s.queryRows(fmt.Sprintf("SELECT a.project_id,a.reporter_id,HEX(a.detail) AS detail FROM document_reports a JOIN users admin ON admin.id=%d AND admin.status='active' AND admin.deleted_at IS NULL WHERE a.id=%d AND (a.reporter_id=admin.id OR (%s))", actor.ID, id, reportManagerSQL))
	if err != nil {
		return DocumentReport{}, err
	}
	if len(rows) != 1 {
		return DocumentReport{}, ErrNotFound
	}
	var detail DocumentReport
	value, err := hex.DecodeString(rows[0]["detail"])
	if err == nil {
		err = json.Unmarshal(value, &detail)
	}
	detail.ProjectID, detail.ReporterID = toInt64(rows[0]["project_id"]), toInt64(rows[0]["reporter_id"])
	return detail, err
}
