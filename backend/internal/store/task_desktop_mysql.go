package store

import (
	"fmt"
	"strconv"
	"strings"
	"time"

	"project-management-system/backend/internal/domain"
)

// Take the before-image under the task lock, then persist changes and reminders
// in the same transaction. This needs only ordinary application database grants.
const desktopCreationSQL = `INSERT INTO task_desktop_reminders (task_id,receiver_id,kind,actor_id,event_at)
 SELECT id,assignee_id,'assigned',created_by,UTC_TIMESTAMP() FROM tasks WHERE id=@created_task_id AND assignee_id>0`

func desktopSnapshotSQL(taskID int64) string {
	return fmt.Sprintf(`SELECT assignee_id,status INTO @desktop_previous_assignee,@desktop_previous_status
 FROM tasks WHERE id=%d AND deleted_at IS NULL FOR UPDATE`, taskID)
}

func desktopDoneSQL(status string) string {
	return fmt.Sprintf(`(%[1]s IN ('done','closed') OR EXISTS (SELECT 1 FROM project_field_configurations fc
 JOIN JSON_TABLE(fc.options,'$[*]' COLUMNS(id VARCHAR(128) PATH '$.id',semantic VARCHAR(32) PATH '$.semantic')) opt
 WHERE fc.project_id=t.project_id AND fc.target='task' AND fc.field_key='status' AND BINARY opt.id=BINARY %[1]s AND opt.semantic='done'))`, status)
}

func desktopEventsSQL(taskID int64) string {
	return fmt.Sprintf(`INSERT INTO task_desktop_reminders (task_id,receiver_id,kind,actor_id,event_at)
 SELECT id,assignee_id,'assigned',updated_by,UTC_TIMESTAMP() FROM tasks
 WHERE id=%d AND deleted_at IS NULL AND assignee_id>0 AND assignee_id<>@desktop_previous_assignee;
 INSERT INTO task_desktop_reminders (task_id,receiver_id,kind,actor_id,event_at)
 SELECT t.id,t.assignee_id,'completed',t.updated_by,UTC_TIMESTAMP() FROM tasks t
 JOIN users u ON u.id=t.updated_by LEFT JOIN project_members pm ON pm.project_id=t.project_id AND pm.user_id=u.id
 WHERE t.id=%d AND t.deleted_at IS NULL AND t.assignee_id>0 AND t.assignee_id<>u.id
 AND BINARY t.status<>BINARY @desktop_previous_status AND t.status<>'cancelled' AND %s AND NOT %s
 AND (u.company_role IN ('admin','super_admin') OR pm.role='owner' OR (u.company_role='project_admin' AND pm.user_id IS NOT NULL))`,
		taskID, taskID, desktopDoneSQL("t.status"), desktopDoneSQL("@desktop_previous_status"))
}

func taskDesktopUpdateSQL(taskID int64, mutation, grant string) string {
	return strings.Join([]string{"START TRANSACTION", desktopSnapshotSQL(taskID), "SET @assignment_allowed = " + grant,
		mutation + " AND @assignment_allowed = 1", "SET @desktop_affected=ROW_COUNT()", desktopEventsSQL(taskID), "COMMIT",
		"SELECT @desktop_affected AS affected,@desktop_previous_assignee AS old_assignee,@assignment_allowed AS assignment_allowed"}, "; ")
}

func auditOldColumns(columns string) string {
	return "@audit_old_" + strings.ReplaceAll(columns, ", ", ", @audit_old_")
}

func taskAuditSnapshotSQL(taskID int64) string {
	return fmt.Sprintf("SELECT %s INTO %s FROM tasks WHERE id=%d AND deleted_at IS NULL FOR UPDATE", taskSelectColumns, auditOldColumns(taskSelectColumns), taskID)
}

func taskAuditResultSQL(taskID int64, affected string) string {
	return fmt.Sprintf("SELECT %s,0 AS audit_stage,@assignment_allowed AS assignment_allowed FROM tasks WHERE id=%d AND (%s=1 OR @assignment_allowed=0) UNION ALL SELECT %s,0,1,@assignment_allowed WHERE %s=1 ORDER BY audit_stage", taskReadColumns, taskID, affected, auditOldColumns(taskSelectColumns), affected)
}

func taskAuditMutationSQL(id int64, mutation, assignmentGrant string) []string {
	if assignmentGrant == "" {
		assignmentGrant = "TRUE"
	}
	return []string{desktopSnapshotSQL(id), taskAuditSnapshotSQL(id),
		"SET @assignment_allowed = " + assignmentGrant, mutation + " AND @assignment_allowed = 1",
		"SET @desktop_affected=ROW_COUNT()", desktopEventsSQL(id)}
}

func (s *MySQLCLIStore) taskUpdateSnapshots(before *domain.Task, statements []string) (domain.Task, error) {
	rows, err := s.queryRows(strings.Join(statements, "; ") + ";")
	if err != nil {
		return domain.Task{}, normalizeMySQLError(err)
	}
	return readTaskUpdateSnapshots(before, rows)
}

func readTaskUpdateSnapshots(before *domain.Task, rows []map[string]string) (domain.Task, error) {
	if len(rows) == 1 && rows[0]["assignment_allowed"] == "0" {
		return domain.Task{}, ErrUnauthorized
	}
	if len(rows) != 2 {
		return domain.Task{}, ErrInvalidState
	}
	if rows[0]["assignment_allowed"] != "1" {
		return domain.Task{}, ErrUnauthorized
	}
	*before = taskFromRow(rows[1])
	return taskFromRow(rows[0]), nil
}

func (s *MySQLCLIStore) updateTaskWithDesktopEvents(before *domain.Task, mutation string, changes []string, assignmentGrant string) (domain.Task, error) {
	id := before.ID
	statements := append([]string{"START TRANSACTION"}, taskAuditMutationSQL(id, mutation, assignmentGrant)...)
	statements = append(statements, changes...)
	return s.taskUpdateSnapshots(before, append(statements, taskAuditResultSQL(id, "@desktop_affected"), "COMMIT"))
}

func (s *MySQLCLIStore) MaterializeTaskDesktopDates(now time.Time) error {
	for _, kind := range []string{"start", "due"} {
		field, instant := "start_date", "IF(ds.id IS NULL,TIMESTAMP(t.start_date),ds.start_at)"
		if kind == "due" {
			field, instant = "due_date", "IF(ds.id IS NULL,TIMESTAMP(t.due_date,'23:59:59'),ds.end_at)"
		}
		utc := "DATE_SUB(" + instant + ", INTERVAL 8 HOUR)"
		query := fmt.Sprintf(`INSERT INTO task_desktop_reminders (task_id,receiver_id,kind,event_at,occurrence_at)
        SELECT t.id,t.assignee_id,%[1]s,%[2]s,%[2]s FROM tasks t
        LEFT JOIN date_settings ds ON ds.entity_type='task' AND ds.entity_id=t.id AND ds.field_key=%[3]s
        LEFT JOIN task_desktop_reminders prior ON prior.task_id=t.id AND prior.receiver_id=t.assignee_id AND prior.kind=%[1]s AND prior.occurrence_at=%[2]s
        WHERE prior.id IS NULL AND t.assignee_id>0 AND t.deleted_at IS NULL AND t.completed_at IS NULL
          AND t.status NOT IN ('closed','done','cancelled') AND %[4]s <= %[5]s
        ON DUPLICATE KEY UPDATE id=task_desktop_reminders.id`, sqlString(kind), utc, sqlString(field), instant, mysqlTime(now))
		if err := s.execOnly(query); err != nil {
			return err
		}
	}
	return nil
}

func (s *MySQLCLIStore) enqueueDesktopNotification(receiverID, targetID, actorID int64, targetType, title string) {
	kind := desktopKindForNotification(targetType, title)
	if kind == "" || receiverID <= 0 || targetID <= 0 {
		return
	}
	if kind == "case_assigned" {
		_ = s.execOnly(fmt.Sprintf(`INSERT INTO task_desktop_reminders (task_id,receiver_id,kind,actor_id,event_at)
SELECT %d,%d,'case_assigned',%d,UTC_TIMESTAMP() FROM DUAL
WHERE NOT EXISTS (
  SELECT 1 FROM task_desktop_reminders r
  JOIN test_cases cur ON cur.id=%d
  JOIN test_cases prev ON prev.id=r.task_id AND %s
  WHERE r.receiver_id=%d AND r.actor_id=%d AND r.kind='case_assigned' AND r.displayed_at IS NULL AND prev.project_id=cur.project_id
)`, targetID, receiverID, actorID, targetID, testCaseVisibleSQL("prev.", receiverID), receiverID, actorID))
		return
	}
	_ = s.execOnly(fmt.Sprintf(
		"INSERT INTO task_desktop_reminders (task_id,receiver_id,kind,actor_id,event_at) VALUES (%d,%d,%s,%d,UTC_TIMESTAMP())",
		targetID, receiverID, sqlString(kind), actorID,
	))
}

func (s *MySQLCLIStore) ClaimTaskDesktopReminder(userID int64, excluded []int64, token string, now time.Time) (*TaskDesktopReminder, error) {
	filter := ""
	if len(excluded) > 0 {
		ids := make([]string, len(excluded))
		for i, id := range excluded {
			ids[i] = strconv.FormatInt(id, 10)
		}
		filter = " AND p.id NOT IN (" + strings.Join(ids, ",") + ")"
	}
	// Serialize consumers of one account, including tabs with different project filters.
	grant := projectGrantSQL("p.id", "u.company_role", "pm.role", "policy:project-view", "TRUE")
	query := fmt.Sprintf(`START TRANSACTION;
      SET @desktop_user=NULL,@desktop_id=NULL;
      SELECT id INTO @desktop_user FROM users WHERE id=%d AND status='active' AND deleted_at IS NULL FOR UPDATE;
      SELECT r.id INTO @desktop_id FROM task_desktop_reminders r
      JOIN users u ON u.id=r.receiver_id
      LEFT JOIN tasks t ON r.kind IN ('assigned','completed','start','due','task_mention') AND t.id=r.task_id AND t.deleted_at IS NULL
      LEFT JOIN bugs b ON r.kind IN ('bug_assigned','bug_mention') AND b.id=r.task_id AND b.deleted_at IS NULL
      LEFT JOIN test_cases tc ON r.kind='case_assigned' AND tc.id=r.task_id AND tc.deleted_at IS NULL AND %s
      LEFT JOIN attachments a ON r.kind IN ('doc_invite','doc_mention') AND a.id=r.task_id AND a.target_type='document' AND a.deleted_at IS NULL
      LEFT JOIN document_folders f ON r.kind='folder_invite' AND f.id=r.task_id
      JOIN projects p ON p.id=COALESCE(t.project_id,b.project_id,tc.project_id,a.project_id,f.project_id) AND p.deleted_at IS NULL
      LEFT JOIN project_members pm ON pm.project_id=p.id AND pm.user_id=u.id
      WHERE r.receiver_id=@desktop_user AND r.displayed_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM task_desktop_reminders busy WHERE busy.receiver_id=@desktop_user AND busy.displayed_at IS NULL AND busy.lease_until>%s)
      AND (
        ((t.id IS NOT NULL OR b.id IS NOT NULL OR tc.id IS NOT NULL) AND (u.company_role IN ('admin','super_admin') OR pm.role='owner' OR %s))
        OR (a.id IS NOT NULL AND (%s & 1)<>0)
        OR (f.id IS NOT NULL AND (%s & 1)<>0)
      ) %s
      ORDER BY r.event_at,r.id LIMIT 1;
      UPDATE task_desktop_reminders SET lease_token=%s,lease_until=%s WHERE id=@desktop_id;
      SELECT r.id,
        COALESCE(t.id,b.id,tc.id,a.id,f.id) AS entity_id,
        COALESCE(t.project_id,b.project_id,tc.project_id,a.project_id,f.project_id) AS project_id,
        CASE
          WHEN r.kind IN ('doc_invite','doc_mention') THEN 'document'
          WHEN r.kind='folder_invite' THEN 'document_folder'
          WHEN r.kind IN ('bug_assigned','bug_mention') THEN 'bug'
          WHEN r.kind='case_assigned' THEN 'test_case'
          WHEN r.kind='task_mention' THEN 'task'
          ELSE ''
        END AS entity_type,
        COALESCE(t.title,b.title,tc.title,a.file_name,f.path,'') AS title,
        COALESCE(tc.import_feature,'') AS case_feature,
        COALESCE(tc.import_module,'') AS case_module,
        COALESCE(aj.prompt_input,'') AS case_job_prompt,
        r.kind,
        COALESCE(act.display_name,act.username,'') AS actor_name,
        CASE WHEN r.kind IN ('doc_invite','folder_invite','task_mention','bug_mention','doc_mention') THEN COALESCE((
          SELECT n.content FROM notifications n
          WHERE n.receiver_id=r.receiver_id
            AND n.target_type=CASE
              WHEN r.kind IN ('doc_invite','doc_mention') THEN 'document'
              WHEN r.kind='folder_invite' THEN 'document_folder'
              WHEN r.kind='bug_mention' THEN 'bug'
              ELSE 'task'
            END
            AND n.target_id=r.task_id
            AND n.actor_id=r.actor_id
            AND n.title=CASE
              WHEN r.kind='doc_invite' THEN %s
              WHEN r.kind='folder_invite' THEN %s
              ELSE %s
            END
          ORDER BY n.id DESC LIMIT 1
        ),'') ELSE '' END AS detail
      FROM task_desktop_reminders r
      LEFT JOIN tasks t ON r.kind IN ('assigned','completed','start','due','task_mention') AND t.id=r.task_id
      LEFT JOIN bugs b ON r.kind IN ('bug_assigned','bug_mention') AND b.id=r.task_id
      LEFT JOIN test_cases tc ON r.kind='case_assigned' AND tc.id=r.task_id
      LEFT JOIN ai_generation_jobs aj ON r.kind='case_assigned' AND aj.id=tc.ai_job_id
      LEFT JOIN attachments a ON r.kind IN ('doc_invite','doc_mention') AND a.id=r.task_id
      LEFT JOIN document_folders f ON r.kind='folder_invite' AND f.id=r.task_id
      LEFT JOIN users act ON act.id=r.actor_id
      WHERE r.id=@desktop_id;
      COMMIT;`, userID, testCaseVisibleSQL("tc.", userID), sqlString(now.UTC().Format(time.DateTime)), grant, fileBitsSQL("a", "r.receiver_id"), folderBitsSQL("f", "r.receiver_id"), filter, sqlString(token), sqlString(now.Add(taskDesktopLease).UTC().Format(time.DateTime)), sqlString(documentCollaboratorTitle), sqlString(folderCollaboratorTitle), sqlString(MentionTitle))
	rows, err := s.queryRows(query)
	if err != nil || len(rows) == 0 {
		return nil, err
	}
	r := rows[0]
	title := r["title"]
	if r["kind"] == "doc_invite" || r["kind"] == "doc_mention" {
		title = cleanCollaboratorResourceName(title, false)
	} else if r["kind"] == "folder_invite" {
		title = cleanCollaboratorResourceName(title, true)
	} else if r["kind"] == "case_assigned" {
		title = resolveTestCaseFeatureLabel(r["case_feature"], r["case_job_prompt"], r["case_module"], title)
	}
	return &TaskDesktopReminder{
		ID:         toInt64(r["id"]),
		ProjectID:  toInt64(r["project_id"]),
		TaskID:     toInt64(r["entity_id"]),
		EntityType: r["entity_type"],
		Kind:       r["kind"],
		Title:      title,
		Message:    r["detail"],
		ActorName:  r["actor_name"],
		ClaimToken: token,
	}, nil
}

func (s *MySQLCLIStore) AckTaskDesktopReminder(userID, id int64, token string) error {
	rows, err := s.queryRows(fmt.Sprintf(`UPDATE task_desktop_reminders SET displayed_at=COALESCE(displayed_at,UTC_TIMESTAMP())
        WHERE id=%d AND receiver_id=%d AND lease_token=%s;
        SELECT id FROM task_desktop_reminders WHERE id=%d AND receiver_id=%d AND lease_token=%s AND displayed_at IS NOT NULL`, id, userID, sqlString(token), id, userID, sqlString(token)))
	if err != nil {
		return err
	}
	if len(rows) == 0 {
		return ErrNotFound
	}
	return nil
}
