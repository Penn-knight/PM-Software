CREATE TABLE IF NOT EXISTS users (
  id BIGINT PRIMARY KEY AUTO_INCREMENT,
  username VARCHAR(64) NOT NULL,
  display_name VARCHAR(128) NOT NULL,
  email VARCHAR(255) NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  avatar_url LONGTEXT NULL,
  status VARCHAR(32) NOT NULL,
  company_role VARCHAR(32) NOT NULL,
  last_login_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  deleted_at DATETIME NULL,
  active_username VARCHAR(64) GENERATED ALWAYS AS (IF(deleted_at IS NULL, username, NULL)) VIRTUAL,
  UNIQUE KEY uq_users_active_username (active_username)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

SET @avatar_column_sql = IF(
  EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'users' AND COLUMN_NAME = 'avatar_url' AND DATA_TYPE <> 'longtext'),
  'ALTER TABLE users MODIFY COLUMN avatar_url LONGTEXT NULL',
  'SELECT 1'
);
PREPARE avatar_column_statement FROM @avatar_column_sql;
EXECUTE avatar_column_statement;
DEALLOCATE PREPARE avatar_column_statement;

CREATE TABLE IF NOT EXISTS projects (
  id BIGINT PRIMARY KEY AUTO_INCREMENT,
  name VARCHAR(128) NOT NULL,
  code VARCHAR(64) NOT NULL UNIQUE,
  description TEXT NULL,
  image_data LONGTEXT NULL,
  status VARCHAR(32) NOT NULL,
  owner_id BIGINT NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  deleted_at DATETIME NULL,
  INDEX idx_projects_owner (owner_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS project_api_settings (
  project_id BIGINT NOT NULL,
  setting_name VARCHAR(32) NOT NULL,
  setting_value TEXT NOT NULL,
  PRIMARY KEY (project_id, setting_name),
  FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS group_bot_records (
  project_id BIGINT NOT NULL,
  record_key CHAR(64) CHARACTER SET ascii NOT NULL,
  payload TEXT NOT NULL,
  expires_at BIGINT NOT NULL,
  PRIMARY KEY (project_id, record_key),
  KEY ix_group_bot_expiry (expires_at),
  FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS project_dashboard_layouts (
  project_id BIGINT PRIMARY KEY,
  version BIGINT NOT NULL,
  cards JSON NOT NULL,
  FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS project_calendar_events (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  project_id BIGINT NOT NULL,
  title VARCHAR(255) NOT NULL,
  icon VARCHAR(16) NOT NULL DEFAULT '📅',
  category VARCHAR(24) NOT NULL DEFAULT 'event',
  all_day TINYINT(1) NOT NULL DEFAULT 0,
  event_date VARCHAR(16) NOT NULL DEFAULT '',
  start_minute INT NOT NULL DEFAULT 0,
  end_minute INT NOT NULL DEFAULT 0,
  bucket VARCHAR(24) NOT NULL DEFAULT '',
  completed TINYINT(1) NOT NULL DEFAULT 0,
  participant_ids JSON NOT NULL,
  action_label VARCHAR(80) NOT NULL DEFAULT '',
  action_url VARCHAR(512) NOT NULL DEFAULT '',
  action_tone VARCHAR(16) NOT NULL DEFAULT 'blue',
  linked_type VARCHAR(24) NOT NULL DEFAULT '',
  linked_id BIGINT NOT NULL DEFAULT 0,
  reminder_min INT NOT NULL DEFAULT 0,
  notes TEXT NOT NULL,
  created_by BIGINT NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY ix_project_calendar_date (project_id, event_date),
  FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS user_task_disclosures (
  user_id BIGINT NOT NULL,
  project_id BIGINT NOT NULL,
  kind VARCHAR(8) NOT NULL,
  list_id BIGINT NOT NULL,
  item_id BIGINT NOT NULL,
  PRIMARY KEY (user_id, project_id, kind, list_id, item_id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

SET @project_image_column_type = (
  SELECT DATA_TYPE
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'projects'
    AND COLUMN_NAME = 'image_data'
);
SET @project_image_column_sql = CASE
  WHEN @project_image_column_type IS NULL THEN 'ALTER TABLE projects ADD COLUMN image_data LONGTEXT NULL AFTER description'
  WHEN @project_image_column_type <> 'longtext' THEN 'ALTER TABLE projects MODIFY COLUMN image_data LONGTEXT NULL'
  ELSE 'SELECT 1'
END;
PREPARE project_image_column_statement FROM @project_image_column_sql;
EXECUTE project_image_column_statement;
DEALLOCATE PREPARE project_image_column_statement;

CREATE TABLE IF NOT EXISTS project_groups (
  id BIGINT PRIMARY KEY AUTO_INCREMENT,
  name VARCHAR(128) NOT NULL,
  code VARCHAR(64) NOT NULL UNIQUE,
  description TEXT NULL,
  status VARCHAR(32) NOT NULL,
  owner_id BIGINT NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  deleted_at DATETIME NULL,
  INDEX idx_project_groups_owner (owner_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS project_group_projects (
  id BIGINT PRIMARY KEY AUTO_INCREMENT,
  project_group_id BIGINT NOT NULL,
  project_id BIGINT NOT NULL,
  added_by BIGINT NOT NULL,
  added_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uniq_project_group_project (project_group_id, project_id),
  INDEX idx_project_group_projects_group (project_group_id),
  INDEX idx_project_group_projects_project (project_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS project_approvals (
  id BIGINT PRIMARY KEY AUTO_INCREMENT,
  name VARCHAR(128) NOT NULL,
  code VARCHAR(64) NOT NULL,
  description TEXT NULL,
  applicant_id BIGINT NOT NULL,
  status VARCHAR(32) NOT NULL,
  reviewer_id BIGINT NOT NULL DEFAULT 0,
  review_comment TEXT NULL,
  project_id BIGINT NOT NULL DEFAULT 0,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  reviewed_at DATETIME NULL,
  INDEX idx_project_approvals_applicant (applicant_id),
  INDEX idx_project_approvals_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS project_members (
  id BIGINT PRIMARY KEY AUTO_INCREMENT,
  project_id BIGINT NOT NULL,
  user_id BIGINT NOT NULL,
  role VARCHAR(32) NOT NULL,
  joined_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uniq_project_user (project_id, user_id),
  INDEX idx_project_members_user (user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS project_field_configurations (
  id BIGINT PRIMARY KEY AUTO_INCREMENT,
  project_id BIGINT NOT NULL,
  target VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  field_key VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  field_type VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  options JSON NOT NULL,
  version BIGINT NOT NULL DEFAULT 1,
  updated_by BIGINT NOT NULL DEFAULT 0,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY uniq_project_field_configuration (project_id, target, field_key),
  INDEX idx_project_field_configurations_project (project_id),
  CONSTRAINT chk_project_field_configuration_target CHECK (target IN ('task', 'bug'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS project_group_workflows (
  project_id BIGINT NOT NULL,
  target VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  blocked JSON NOT NULL,
  version BIGINT NOT NULL DEFAULT 1,
  updated_by BIGINT NOT NULL,
  updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (project_id, target),
  CONSTRAINT chk_group_workflow_target CHECK (target IN ('task', 'bug'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS project_modules (
  id BIGINT PRIMARY KEY AUTO_INCREMENT,
  project_id BIGINT NOT NULL,
  name VARCHAR(128) NOT NULL,
  parent_id BIGINT NOT NULL DEFAULT 0,
  sort_order INT NOT NULL DEFAULT 0,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  deleted_at DATETIME NULL,
  UNIQUE KEY uniq_project_module_name (project_id, name),
  INDEX idx_project_modules_project (project_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS project_versions (
  id BIGINT PRIMARY KEY AUTO_INCREMENT,
  project_id BIGINT NOT NULL,
  name VARCHAR(128) NOT NULL,
  description TEXT NULL,
  status VARCHAR(32) NOT NULL,
  release_date DATE NULL,
  created_by BIGINT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  deleted_at DATETIME NULL,
  UNIQUE KEY uniq_project_version_name (project_id, name),
  INDEX idx_project_versions_project (project_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS task_custom_field_definitions (
  id BIGINT PRIMARY KEY AUTO_INCREMENT,
  project_id BIGINT NOT NULL,
  field_id VARCHAR(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  title VARCHAR(255) NOT NULL,
  description TEXT NULL,
  field_type VARCHAR(32) NOT NULL,
  options JSON NOT NULL,
  created_by BIGINT NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  deleted_at DATETIME NULL,
  UNIQUE KEY uniq_task_custom_fields_project_field (project_id, field_id),
  INDEX idx_task_custom_fields_project (project_id),
  CONSTRAINT chk_task_custom_fields_type CHECK (field_type IN ('single-select', 'multi-select', 'person', 'number', 'date', 'text'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS tasks (
  id BIGINT PRIMARY KEY AUTO_INCREMENT,
  project_id BIGINT NOT NULL,
  module_id BIGINT NOT NULL DEFAULT 0,
  version_id BIGINT NOT NULL DEFAULT 0,
  title VARCHAR(255) NOT NULL,
  description TEXT NULL,
  type VARCHAR(32) NOT NULL,
  status VARCHAR(32) NOT NULL,
  priority VARCHAR(16) NOT NULL,
  assignee_id BIGINT NOT NULL DEFAULT 0,
  start_date DATE NULL,
  due_date DATE NULL,
  parent_task_id BIGINT NOT NULL DEFAULT 0,
  custom_fields JSON NULL,
  created_by BIGINT NOT NULL,
  updated_by BIGINT NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  deleted_at DATETIME NULL,
  INDEX idx_tasks_project (project_id),
  INDEX idx_tasks_assignee (assignee_id),
  INDEX idx_tasks_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS task_lists (
  id BIGINT PRIMARY KEY AUTO_INCREMENT,
  project_id BIGINT NOT NULL,
  parent_id BIGINT NOT NULL DEFAULT 0,
  name VARCHAR(128) NOT NULL,
  created_by BIGINT NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uniq_task_lists_project_name (project_id, name),
  INDEX idx_task_lists_project (project_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS task_list_collaborators (
  task_list_id BIGINT NOT NULL,
  user_id BIGINT NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (task_list_id, user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS task_list_migration_markers (
  migration_key VARCHAR(128) NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (migration_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS date_settings (
  id BIGINT PRIMARY KEY AUTO_INCREMENT,
  entity_type VARCHAR(32) NOT NULL,
  entity_id BIGINT NOT NULL,
  field_key VARCHAR(128) NOT NULL,
  start_at DATETIME NULL,
  end_at DATETIME NULL,
  remind_at DATETIME NULL,
	reminder_attempt_count INT NOT NULL DEFAULT 0,
	reminder_processed_at DATETIME NULL,
  set_by BIGINT NOT NULL DEFAULT 0,
  timezone VARCHAR(64) NOT NULL DEFAULT 'Asia/Shanghai',
  version BIGINT NOT NULL DEFAULT 1,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uniq_date_settings_entity_field (entity_type, entity_id, field_key),
  INDEX idx_date_settings_entity (entity_type, entity_id),
  INDEX idx_date_settings_remind_at (remind_at),
  INDEX idx_date_settings_reminder_schedule (reminder_processed_at, reminder_attempt_count, remind_at, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS date_reminder_deliveries (
  id BIGINT PRIMARY KEY AUTO_INCREMENT,
  date_setting_id BIGINT NOT NULL,
  receiver_id BIGINT NOT NULL,
  due_at DATETIME NOT NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'pending',
  claim_token VARCHAR(128) NULL,
  claimed_at DATETIME NULL,
	claim_expires_at DATETIME NULL,
  displayed_at DATETIME NULL,
  cleanup_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uniq_date_reminder_delivery (date_setting_id, receiver_id),
  INDEX idx_date_reminder_receiver_status_due (receiver_id, status, due_at),
  INDEX idx_date_reminder_status_due (status, due_at),
  CONSTRAINT fk_date_reminder_setting FOREIGN KEY (date_setting_id) REFERENCES date_settings(id) ON DELETE CASCADE,
  CONSTRAINT fk_date_reminder_receiver FOREIGN KEY (receiver_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT chk_date_reminder_status CHECK (status IN ('pending', 'claimed', 'displayed'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS china_work_calendar_days (
  date DATE PRIMARY KEY,
  official_kind VARCHAR(16) NULL,
  official_source VARCHAR(32) NULL,
  official_source_ref VARCHAR(512) NULL,
  year INT NOT NULL,
  override_kind VARCHAR(16) NULL,
  override_by BIGINT NULL,
  override_at DATETIME NULL,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_work_calendar_source_year (official_source, year),
  INDEX idx_work_calendar_year_date (year, date),
  CONSTRAINT fk_work_calendar_override_by FOREIGN KEY (override_by) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT chk_work_calendar_official_kind CHECK (official_kind IS NULL OR official_kind IN ('holiday', 'workday')),
  CONSTRAINT chk_work_calendar_override_kind CHECK (override_kind IS NULL OR override_kind IN ('holiday', 'workday'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS task_followers (
  task_id BIGINT NOT NULL,
  user_id BIGINT NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (task_id, user_id),
  INDEX idx_task_followers_user (user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS task_work_logs (
  id BIGINT PRIMARY KEY AUTO_INCREMENT,
  project_id BIGINT NOT NULL,
  task_id BIGINT NOT NULL,
  user_id BIGINT NOT NULL,
  minutes INT NOT NULL,
  work_date DATE NOT NULL,
  description TEXT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_task_work_logs_project (project_id),
  INDEX idx_task_work_logs_task (task_id),
  INDEX idx_task_work_logs_user (user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS bugs (
  id BIGINT PRIMARY KEY AUTO_INCREMENT,
  project_id BIGINT NOT NULL,
  module_id BIGINT NOT NULL DEFAULT 0,
  found_version_id BIGINT NOT NULL DEFAULT 0,
  fixed_version_id BIGINT NOT NULL DEFAULT 0,
  related_task_id BIGINT NOT NULL DEFAULT 0,
  related_test_case_id BIGINT NOT NULL DEFAULT 0,
  title VARCHAR(255) NOT NULL,
  description TEXT NULL,
  bug_type VARCHAR(32) NOT NULL DEFAULT '',
  is_reproducible TINYINT(1) NOT NULL DEFAULT 0,
  platforms_json VARCHAR(255) NOT NULL DEFAULT '[]',
  severity VARCHAR(32) NOT NULL,
  priority VARCHAR(16) NOT NULL,
  status VARCHAR(32) NOT NULL,
  assignee_id BIGINT NOT NULL DEFAULT 0,
  start_date DATE NULL,
  due_date DATE NULL,
  reproduce_steps TEXT NULL,
  expected_result TEXT NULL,
  actual_result TEXT NULL,
  created_by BIGINT NOT NULL,
  updated_by BIGINT NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  deleted_at DATETIME NULL,
  INDEX idx_bugs_project (project_id),
  INDEX idx_bugs_assignee (assignee_id),
  INDEX idx_bugs_status (status),
  INDEX idx_bugs_severity (severity)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS test_cases (
  id BIGINT PRIMARY KEY AUTO_INCREMENT,
  project_id BIGINT NOT NULL,
  module_id BIGINT NOT NULL DEFAULT 0,
  version_id BIGINT NOT NULL DEFAULT 0,
  source_task_id BIGINT NOT NULL DEFAULT 0,
  title VARCHAR(255) NOT NULL,
  precondition TEXT NULL,
  priority VARCHAR(16) NOT NULL,
  case_type VARCHAR(32) NOT NULL,
  status VARCHAR(32) NOT NULL,
  source VARCHAR(32) NOT NULL,
  ai_job_id BIGINT NOT NULL DEFAULT 0,
  assignee_id BIGINT NOT NULL DEFAULT 0,
  created_by BIGINT NOT NULL,
  updated_by BIGINT NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  deleted_at DATETIME NULL,
  INDEX idx_test_cases_project (project_id),
  INDEX idx_test_cases_status (status),
  INDEX idx_test_cases_assignee (assignee_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS test_case_steps (
  id BIGINT PRIMARY KEY AUTO_INCREMENT,
  test_case_id BIGINT NOT NULL,
  step_order INT NOT NULL,
  action TEXT NOT NULL,
  expected_result TEXT NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_test_case_steps_case (test_case_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS ai_generation_jobs (
  id BIGINT PRIMARY KEY AUTO_INCREMENT,
  project_id BIGINT NOT NULL,
  module_id BIGINT NOT NULL DEFAULT 0,
  version_id BIGINT NOT NULL DEFAULT 0,
  source_type VARCHAR(64) NOT NULL,
  source_id BIGINT NOT NULL DEFAULT 0,
  prompt_input MEDIUMTEXT NULL,
  status VARCHAR(32) NOT NULL,
  result_summary TEXT NULL,
  error_message TEXT NULL,
  created_by BIGINT NOT NULL,
  started_at DATETIME NULL,
  finished_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_ai_generation_jobs_project (project_id),
  INDEX idx_ai_generation_jobs_status (status),
  INDEX idx_ai_generation_jobs_creator (created_by)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS test_runs (
  id BIGINT PRIMARY KEY AUTO_INCREMENT,
  project_id BIGINT NOT NULL,
  version_id BIGINT NOT NULL DEFAULT 0,
  name VARCHAR(255) NOT NULL,
  status VARCHAR(32) NOT NULL,
  created_by BIGINT NOT NULL,
  started_at DATETIME NULL,
  finished_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  deleted_at DATETIME NULL,
  INDEX idx_test_runs_project (project_id),
  INDEX idx_test_runs_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS test_run_results (
  id BIGINT PRIMARY KEY AUTO_INCREMENT,
  test_run_id BIGINT NOT NULL,
  test_case_id BIGINT NOT NULL,
  executor_id BIGINT NOT NULL DEFAULT 0,
  result VARCHAR(32) NOT NULL,
  actual_result TEXT NULL,
  bug_id BIGINT NOT NULL DEFAULT 0,
  executed_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_test_run_results_run (test_run_id),
  INDEX idx_test_run_results_case (test_case_id),
  INDEX idx_test_run_results_executor (executor_id),
  INDEX idx_test_run_results_result (result)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS activity_logs (
  id BIGINT PRIMARY KEY AUTO_INCREMENT,
  project_id BIGINT NOT NULL,
  actor_id BIGINT NOT NULL,
  target_type VARCHAR(64) NOT NULL,
  target_id BIGINT NOT NULL,
  action VARCHAR(64) NOT NULL,
  old_value TEXT NULL,
  new_value TEXT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_activity_project (project_id),
  INDEX idx_activity_project_created (project_id, created_at),
  INDEX idx_activity_target (target_type, target_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS comments (
  id BIGINT PRIMARY KEY AUTO_INCREMENT,
  project_id BIGINT NOT NULL,
  target_type VARCHAR(64) NOT NULL,
  target_id BIGINT NOT NULL,
  author_id BIGINT NOT NULL,
  content TEXT NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  deleted_at DATETIME NULL,
  INDEX idx_comments_target (target_type, target_id, id),
  INDEX idx_comments_project (project_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS attachments (
  id BIGINT PRIMARY KEY AUTO_INCREMENT,
  project_id BIGINT NOT NULL,
  target_type VARCHAR(64) NOT NULL,
  target_id BIGINT NOT NULL,
  file_name VARCHAR(255) NOT NULL,
  file_size BIGINT NOT NULL,
  content_type VARCHAR(128) NOT NULL DEFAULT '',
  storage_key VARCHAR(255) NOT NULL,
  uploaded_by BIGINT NOT NULL,
  comment_id BIGINT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  deleted_at DATETIME NULL,
  INDEX idx_attachments_target (target_type, target_id, id),
  INDEX idx_attachments_project (project_id),
  INDEX idx_attachments_comment (comment_id, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Native edit state belongs to an immutable attachment version, including after restoration.
CREATE TABLE IF NOT EXISTS document_editor_content (
  project_id BIGINT NOT NULL,
  attachment_id BIGINT NOT NULL,
  storage_key VARCHAR(255) NOT NULL COLLATE utf8mb4_bin,
  content MEDIUMBLOB NOT NULL,
  PRIMARY KEY (project_id, attachment_id, storage_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- A target of zero records a fully indexed revision, including one with no links.
CREATE TABLE IF NOT EXISTS document_reference_edges (
  project_id BIGINT NOT NULL,
  attachment_id BIGINT NOT NULL,
  storage_key VARCHAR(255) NOT NULL COLLATE utf8mb4_bin,
  target_id BIGINT NOT NULL,
  link_host VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NOT NULL DEFAULT '',
  PRIMARY KEY (project_id, attachment_id, storage_key, target_id, link_host),
  INDEX idx_document_backlinks (project_id, target_id, attachment_id),
  FOREIGN KEY (attachment_id) REFERENCES attachments(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Small per-revision summaries let history list changes without opening workbooks.
CREATE TABLE IF NOT EXISTS document_sheet_version_changes (
  project_id BIGINT NOT NULL,
  attachment_id BIGINT NOT NULL,
  storage_key VARCHAR(255) NOT NULL COLLATE utf8mb4_bin,
  changes_json MEDIUMTEXT NOT NULL,
  PRIMARY KEY (project_id, attachment_id, storage_key),
  FOREIGN KEY (attachment_id) REFERENCES attachments(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- A grant belongs to a membership, so removing and re-adding a user expires it.
CREATE TABLE IF NOT EXISTS document_collaborators (
  attachment_id BIGINT NOT NULL,
  member_id BIGINT NOT NULL,
  can_edit TINYINT(1) NOT NULL DEFAULT 1,
  can_manage BOOLEAN NOT NULL DEFAULT FALSE,
  can_delete BOOLEAN NOT NULL DEFAULT FALSE,
  PRIMARY KEY (attachment_id, member_id),
  INDEX idx_document_collaborator_member (member_id),
  CONSTRAINT fk_document_collaborator_attachment FOREIGN KEY (attachment_id) REFERENCES attachments(id) ON DELETE CASCADE,
  CONSTRAINT fk_document_collaborator_member FOREIGN KEY (member_id) REFERENCES project_members(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS document_folders (
  id BIGINT PRIMARY KEY AUTO_INCREMENT,
  project_id BIGINT NOT NULL,
  path VARCHAR(532) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin NOT NULL,
  created_by BIGINT NOT NULL,
  description VARCHAR(512) NOT NULL DEFAULT '',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_doc_folder_path(project_id,path),
  FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS document_folder_collaborators (
  folder_id BIGINT NOT NULL,
  member_id BIGINT NOT NULL,
  can_edit BOOLEAN NOT NULL DEFAULT FALSE,
  can_manage BOOLEAN NOT NULL DEFAULT FALSE,
  can_delete BOOLEAN NOT NULL DEFAULT FALSE,
  PRIMARY KEY(folder_id,member_id),
  FOREIGN KEY(folder_id) REFERENCES document_folders(id) ON DELETE CASCADE,
  FOREIGN KEY(member_id) REFERENCES project_members(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS document_share_links (
  attachment_id BIGINT NOT NULL PRIMARY KEY,
  token CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
  access_role ENUM('reader','editor') NOT NULL,
  public_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  password_hash VARCHAR(255) NOT NULL DEFAULT '',
  password_ciphertext VARCHAR(255) NOT NULL DEFAULT '',
  CONSTRAINT fk_document_share_link_attachment FOREIGN KEY (attachment_id) REFERENCES attachments(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS document_visit_privacy (
  user_id BIGINT PRIMARY KEY,
  record_visits BOOLEAN NOT NULL DEFAULT TRUE,
  show_avatar BOOLEAN NOT NULL DEFAULT TRUE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS document_visits (
  document_id BIGINT NOT NULL,
  open_id CHAR(36) CHARACTER SET ascii NOT NULL,
  viewer_key VARCHAR(40) CHARACTER SET ascii NOT NULL,
  visited_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY(document_id,open_id),
  INDEX idx_document_visitor(document_id,viewer_key,visited_at),
  FOREIGN KEY (document_id) REFERENCES attachments(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS document_visit_presence (
  document_id BIGINT NOT NULL,
  user_id BIGINT NOT NULL,
  open_id CHAR(36) CHARACTER SET ascii NOT NULL,
  last_seen DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (document_id,user_id,open_id),
  INDEX idx_document_presence_expiry(last_seen),
  INDEX idx_document_presence_user(user_id),
  FOREIGN KEY (document_id) REFERENCES attachments(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS document_reports (
  id BIGINT PRIMARY KEY AUTO_INCREMENT,
  project_id BIGINT NOT NULL,
  document_id BIGINT NOT NULL,
  reporter_id BIGINT NOT NULL,
  detail JSON NOT NULL,
  INDEX idx_document_reports_document(document_id),
  FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS document_library_marks (
  attachment_id BIGINT NOT NULL,
  user_id BIGINT NOT NULL,
  kind VARCHAR(12) NOT NULL,
  folder VARCHAR(532) NOT NULL DEFAULT '',
  PRIMARY KEY (attachment_id,user_id,kind,folder),
  INDEX idx_library_user(user_id),
  FOREIGN KEY (attachment_id) REFERENCES attachments(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS document_library_templates (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  project_id BIGINT NOT NULL,
  user_id BIGINT NOT NULL,
  file_name VARCHAR(255) NOT NULL,
  storage_key VARCHAR(512) NOT NULL,
  content_type VARCHAR(255) NOT NULL,
  file_size BIGINT NOT NULL,
  INDEX idx_document_template_owner(project_id,user_id),
  FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS document_subscriptions (
  attachment_id BIGINT NOT NULL,
  user_id BIGINT NOT NULL,
  PRIMARY KEY (attachment_id, user_id),
  CONSTRAINT fk_document_subscription_attachment FOREIGN KEY (attachment_id) REFERENCES attachments(id) ON DELETE CASCADE,
  CONSTRAINT fk_document_subscription_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS document_notification_options (
  attachment_id BIGINT NOT NULL,
  user_id BIGINT NOT NULL,
  topic VARCHAR(24) NOT NULL,
  PRIMARY KEY (attachment_id, user_id, topic),
  FOREIGN KEY (attachment_id) REFERENCES attachments(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS document_reminders (
  attachment_id BIGINT NOT NULL,
  block_key CHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  user_id BIGINT NOT NULL,
  due_unix BIGINT NOT NULL,
  handled BOOLEAN NOT NULL DEFAULT FALSE,
  PRIMARY KEY (attachment_id,block_key,user_id),
  INDEX idx_document_reminders_due (handled,due_unix),
  CONSTRAINT fk_document_reminder_attachment FOREIGN KEY (attachment_id) REFERENCES attachments(id) ON DELETE CASCADE,
  CONSTRAINT fk_document_reminder_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS document_read_receipts (
  attachment_id BIGINT NOT NULL,
  receipt_id VARCHAR(80) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  user_id BIGINT NOT NULL,
  PRIMARY KEY (attachment_id, receipt_id, user_id),
  CONSTRAINT fk_read_receipt_attachment FOREIGN KEY (attachment_id) REFERENCES attachments(id) ON DELETE CASCADE,
  CONSTRAINT fk_read_receipt_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS document_poll_ballots (
  attachment_id BIGINT NOT NULL,
  poll_id VARCHAR(80) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  user_id BIGINT NOT NULL,
  choices JSON NOT NULL,
  anonymous BOOLEAN NOT NULL DEFAULT FALSE,
  PRIMARY KEY (attachment_id,poll_id,user_id),
  CONSTRAINT fk_document_poll_attachment FOREIGN KEY (attachment_id) REFERENCES attachments(id) ON DELETE CASCADE,
  CONSTRAINT fk_document_poll_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS document_versions (
  id BIGINT PRIMARY KEY AUTO_INCREMENT,
  project_id BIGINT NOT NULL,
  document_id BIGINT NOT NULL,
  file_name VARCHAR(255) NOT NULL,
  file_size BIGINT NOT NULL,
  content_type VARCHAR(128) NOT NULL,
  storage_key VARCHAR(255) NOT NULL,
  archived_by BIGINT NOT NULL,
  archived_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_document_versions (project_id, document_id, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS document_version_labels (
  version_id BIGINT PRIMARY KEY,
  label VARCHAR(1000) NOT NULL,
  FOREIGN KEY (version_id) REFERENCES document_versions(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS notifications (
  id BIGINT PRIMARY KEY AUTO_INCREMENT,
  receiver_id BIGINT NOT NULL,
  title VARCHAR(255) NOT NULL,
  content TEXT NULL,
  target_type VARCHAR(64) NOT NULL,
  target_id BIGINT NOT NULL,
  read_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_notifications_receiver (receiver_id, id),
  INDEX idx_notifications_target (target_type, target_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Keep this legacy column repair before the repeatable project-version seed:
-- older databases created project_versions without created_by.
CREATE TABLE IF NOT EXISTS task_groups (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  project_id BIGINT NOT NULL,
  task_list_id BIGINT NOT NULL DEFAULT 0,
  scope_owner BIGINT NOT NULL DEFAULT 0,
  name VARCHAR(80) NOT NULL,
  sort_order BIGINT NOT NULL DEFAULT 0,
  created_by BIGINT NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY task_group_scope_name (project_id,task_list_id,scope_owner,name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS bug_lists (
 id BIGINT AUTO_INCREMENT PRIMARY KEY, project_id BIGINT NOT NULL, parent_id BIGINT NOT NULL DEFAULT 0,
 name VARCHAR(128) NOT NULL, created_by BIGINT NOT NULL, owner_id BIGINT NOT NULL DEFAULT 0,
 created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
 UNIQUE KEY uk_bug_list_name(project_id,name), KEY idx_bug_list_parent(project_id,parent_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS bug_groups (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  project_id BIGINT NOT NULL,
  bug_list_id BIGINT NOT NULL DEFAULT 0,
  scope_owner BIGINT NOT NULL DEFAULT 0,
  name VARCHAR(80) NOT NULL,
  sort_order BIGINT NOT NULL DEFAULT 0,
  created_by BIGINT NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY bug_group_scope_name (project_id,bug_list_id,scope_owner,name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

DROP PROCEDURE IF EXISTS add_column_if_missing;
DELIMITER $$
CREATE PROCEDURE add_column_if_missing(
  IN target_table VARCHAR(64),
  IN target_column VARCHAR(64),
  IN column_definition TEXT
)
BEGIN
  SET @column_exists = (
    SELECT COUNT(*)
    FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = target_table
      AND COLUMN_NAME = target_column
  );
  SET @column_sql = IF(
    @column_exists = 0,
    CONCAT('ALTER TABLE `', target_table, '` ADD COLUMN ', column_definition),
    'SELECT 1'
  );
  PREPARE add_column_statement FROM @column_sql;
  EXECUTE add_column_statement;
  DEALLOCATE PREPARE add_column_statement;
END$$
DELIMITER ;

-- Retain archived account identities while allowing their former login names to be reused.
CALL add_column_if_missing('users', 'active_username', 'active_username VARCHAR(64) GENERATED ALWAYS AS (IF(deleted_at IS NULL, username, NULL)) VIRTUAL');
SET @add_active_username_key = IF(EXISTS (
  SELECT 1 FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND NON_UNIQUE = 0
  GROUP BY INDEX_NAME HAVING COUNT(*) = 1 AND MAX(COLUMN_NAME) = 'active_username' AND MAX(SUB_PART) IS NULL
), NULL, 'ADD UNIQUE INDEX uq_users_active_username (active_username)');
SET @drop_legacy_username_keys = (
  SELECT GROUP_CONCAT(CONCAT('DROP INDEX `', REPLACE(INDEX_NAME, '`', '``'), '`'))
  FROM (
    SELECT INDEX_NAME FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND NON_UNIQUE = 0 AND INDEX_NAME <> 'PRIMARY'
    GROUP BY INDEX_NAME HAVING COUNT(*) = 1 AND MAX(COLUMN_NAME) = 'username'
  ) AS legacy_keys
);
SET @username_keys = CONCAT_WS(', ', @add_active_username_key, @drop_legacy_username_keys);
SET @username_ddl = IF(@username_keys = '', 'SELECT 1', CONCAT('ALTER TABLE users ', @username_keys));
PREPARE username_statement FROM @username_ddl;
EXECUTE username_statement;
DEALLOCATE PREPARE username_statement;

CALL add_column_if_missing('task_custom_field_definitions', 'description', 'description TEXT NULL AFTER title');
CALL add_column_if_missing('task_groups','sort_order','sort_order BIGINT NOT NULL DEFAULT 0');
CALL add_column_if_missing('bug_groups','sort_order','sort_order BIGINT NOT NULL DEFAULT 0');
CALL add_column_if_missing('bugs','bug_list_id','bug_list_id BIGINT NOT NULL DEFAULT 0');
CALL add_column_if_missing('bugs','bug_group_id','bug_group_id BIGINT NOT NULL DEFAULT 0');
CALL add_column_if_missing('project_versions', 'created_by', 'created_by BIGINT NULL AFTER release_date');
CALL add_column_if_missing('attachments', 'document_path', 'document_path VARCHAR(532) NOT NULL DEFAULT ''''');
CALL add_column_if_missing('attachments', 'owner_project_root', 'owner_project_root BOOLEAN NOT NULL DEFAULT FALSE');
CALL add_column_if_missing('document_folders', 'owner_project_root', 'owner_project_root BOOLEAN NOT NULL DEFAULT FALSE');
CALL add_column_if_missing('task_lists', 'parent_id', 'parent_id BIGINT NOT NULL DEFAULT 0 AFTER project_id');
CALL add_column_if_missing('tasks', 'task_list_id', 'task_list_id BIGINT NOT NULL DEFAULT 0 AFTER due_date');
CALL add_column_if_missing('tasks', 'task_group_id', 'task_group_id BIGINT NOT NULL DEFAULT 0 AFTER task_list_id');
CALL add_column_if_missing('task_lists', 'owner_id', 'owner_id BIGINT NOT NULL DEFAULT 0 AFTER created_by');
CALL add_column_if_missing('task_list_collaborators', 'role', 'role VARCHAR(16) NOT NULL DEFAULT ''edit''');
CALL add_column_if_missing('document_collaborators', 'can_edit', 'can_edit TINYINT(1) NOT NULL DEFAULT 1');
CALL add_column_if_missing('document_collaborators', 'can_manage', 'can_manage BOOLEAN NOT NULL DEFAULT FALSE');
CALL add_column_if_missing('document_collaborators', 'can_delete', 'can_delete BOOLEAN NOT NULL DEFAULT FALSE');
CALL add_column_if_missing('document_share_links', 'public_enabled', 'public_enabled BOOLEAN NOT NULL DEFAULT FALSE');
CALL add_column_if_missing('document_share_links', 'password_hash', 'password_hash VARCHAR(255) NOT NULL DEFAULT ''''');
CALL add_column_if_missing('document_share_links', 'password_ciphertext', 'password_ciphertext VARCHAR(255) NOT NULL DEFAULT ''''');

-- Allow a 512-character user path plus ":" and a signed BIGINT owner's 19 digits.
DROP PROCEDURE IF EXISTS widen_document_path;
DELIMITER $$
CREATE PROCEDURE widen_document_path(IN target_table VARCHAR(64), IN target_column VARCHAR(64))
BEGIN
  SELECT CHARACTER_MAXIMUM_LENGTH, CHARACTER_SET_NAME, COLLATION_NAME, COLUMN_DEFAULT
    INTO @path_length, @path_charset, @path_collation, @path_default
    FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = target_table AND COLUMN_NAME = target_column;
  IF @path_length < 532 THEN
    SET @path_sql = CONCAT('ALTER TABLE `', target_table, '` MODIFY COLUMN `', target_column,
      '` VARCHAR(532) CHARACTER SET ', @path_charset, ' COLLATE ', @path_collation, ' NOT NULL',
      IF(@path_default IS NULL, '', CONCAT(' DEFAULT ', QUOTE(@path_default))));
    PREPARE widen_path FROM @path_sql;
    EXECUTE widen_path;
    DEALLOCATE PREPARE widen_path;
  END IF;
END$$
DELIMITER ;
CALL widen_document_path('attachments', 'document_path');
CALL widen_document_path('document_folders', 'path');
CALL widen_document_path('document_library_marks', 'folder');
DROP PROCEDURE widen_document_path;

-- Before server-backed folders, only uploaders and paths were recorded. Mixed
-- ownership leaves a reserved, unowned path instead of granting the first uploader
-- access to other people's files. Explicit invitations remain attached to each file.
INSERT IGNORE INTO document_folders(project_id,path,created_by,created_at)
WITH RECURSIVE paths(project_id,path,uploaded_by,created_at) AS (
  SELECT a.project_id, CONVERT(a.document_path USING utf8mb4) COLLATE utf8mb4_0900_bin, a.uploaded_by, a.created_at
  FROM attachments a WHERE a.target_type='document' AND a.deleted_at IS NULL AND a.document_path REGEXP '^(project|shared)/.+'
  AND NOT EXISTS (SELECT 1 FROM document_folders f WHERE f.project_id=a.project_id AND BINARY f.path=BINARY a.document_path)
  UNION ALL
  SELECT project_id, LEFT(path,CHAR_LENGTH(path)-LOCATE('/',REVERSE(path))),uploaded_by,created_at FROM paths
  WHERE CHAR_LENGTH(path)-CHAR_LENGTH(REPLACE(path,'/',''))>1
)
SELECT project_id,path,IF(MIN(uploaded_by)=MAX(uploaded_by),MIN(uploaded_by),0),MIN(created_at)
FROM paths GROUP BY project_id,path;

INSERT INTO users (id, username, display_name, email, password_hash, status, company_role)
SELECT 1, 'admin', '系统管理员', 'admin@example.local', 'pbkdf2_sha256$120000$YWRtaW4tc2VlZC0yMDI2IQ$LI1DwlU8cB0e0C9uMozNt7vnJ6DbKDSBL7+1ZseFXes', 'active', 'admin'
WHERE COALESCE(@pm_seed_demo_data, 0) = 1 AND NOT EXISTS (SELECT 1 FROM users WHERE id = 1);

INSERT INTO users (id, username, display_name, email, password_hash, status, company_role)
SELECT 2, 'alice', '项目负责人 Alice', 'alice@example.local', 'pbkdf2_sha256$120000$YWxpY2Utc2VlZC0yMDI2IQ$/U7Z/ic7cOuk+X20i3iKXXrJgSas9HoquKND/jfAZVw', 'active', 'member'
WHERE COALESCE(@pm_seed_demo_data, 0) = 1 AND NOT EXISTS (SELECT 1 FROM users WHERE id = 2);

INSERT INTO users (id, username, display_name, email, password_hash, status, company_role)
SELECT 3, 'bob', '开发人员 Bob', 'bob@example.local', 'pbkdf2_sha256$120000$Ym9iLXNlZWQtMjAyNiEhIQ$WlT0Myai3+r7bVHas5jXvb/ElfrIK1E+W52/y2668Ac', 'active', 'member'
WHERE COALESCE(@pm_seed_demo_data, 0) = 1 AND NOT EXISTS (SELECT 1 FROM users WHERE id = 3);

INSERT INTO projects (id, name, code, description, status, owner_id)
SELECT 1, '内部项目管理系统', 'IPMS', '本地研发管理平台', 'active', 2
WHERE COALESCE(@pm_seed_demo_data, 0) = 1 AND NOT EXISTS (SELECT 1 FROM projects WHERE id = 1);

INSERT INTO project_members (id, project_id, user_id, role)
SELECT 1, 1, 2, 'owner'
WHERE COALESCE(@pm_seed_demo_data, 0) = 1 AND NOT EXISTS (SELECT 1 FROM project_members WHERE project_id = 1 AND user_id = 2);

INSERT INTO project_modules (id, project_id, name, sort_order)
SELECT 1, 1, '核心流程', 1
WHERE COALESCE(@pm_seed_demo_data, 0) = 1 AND NOT EXISTS (SELECT 1 FROM project_modules WHERE id = 1);

INSERT INTO project_versions (id, project_id, name, description, status, created_by)
SELECT 1, 1, 'v0.1', '本地阶段 1', 'active', 2
WHERE COALESCE(@pm_seed_demo_data, 0) = 1 AND NOT EXISTS (SELECT 1 FROM project_versions WHERE id = 1);

-- Phase 2: Flow logs, review logs, and case version tracking (per 2026-07-06 spec)

CREATE TABLE IF NOT EXISTS task_flow_logs (
  id BIGINT PRIMARY KEY AUTO_INCREMENT,
  task_id BIGINT NOT NULL,
  from_status VARCHAR(32) NULL,
  to_status VARCHAR(32) NOT NULL,
  operator_id BIGINT NOT NULL,
  comment TEXT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_task_flow_task (task_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS bug_flow_logs (
  id BIGINT PRIMARY KEY AUTO_INCREMENT,
  bug_id BIGINT NOT NULL,
  from_status VARCHAR(32) NULL,
  to_status VARCHAR(32) NOT NULL,
  operator_id BIGINT NOT NULL,
  comment TEXT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_bug_flow_bug (bug_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS test_case_review_logs (
  id BIGINT PRIMARY KEY AUTO_INCREMENT,
  test_case_id BIGINT NOT NULL,
  action VARCHAR(32) NOT NULL,
  reviewer_id BIGINT NOT NULL,
  comment TEXT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_case_review_case (test_case_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS test_case_versions (
  id BIGINT PRIMARY KEY AUTO_INCREMENT,
  test_case_id BIGINT NOT NULL,
  version_no INT NOT NULL,
  snapshot_json JSON NOT NULL,
  created_by BIGINT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uk_case_version (test_case_id, version_no)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Keep these column additions repeatable because the backend applies this
-- migration at every startup.
DROP PROCEDURE IF EXISTS add_column_if_missing;
DELIMITER $$
CREATE PROCEDURE add_column_if_missing(
  IN target_table VARCHAR(64),
  IN target_column VARCHAR(64),
  IN column_definition TEXT
)
BEGIN
  SET @column_exists = (
    SELECT COUNT(*)
    FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = target_table
      AND COLUMN_NAME = target_column
  );
  SET @column_sql = IF(
    @column_exists = 0,
    CONCAT('ALTER TABLE `', target_table, '` ADD COLUMN ', column_definition),
    'SELECT 1'
  );
  PREPARE add_column_statement FROM @column_sql;
  EXECUTE add_column_statement;
  DEALLOCATE PREPARE add_column_statement;
END$$
DELIMITER ;

DROP PROCEDURE IF EXISTS add_index_if_missing;
DELIMITER $$
CREATE PROCEDURE add_index_if_missing(
  IN target_table VARCHAR(64),
  IN target_index VARCHAR(64),
  IN index_definition TEXT
)
BEGIN
  SET @index_exists = (
    SELECT COUNT(*) FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = target_table AND INDEX_NAME = target_index
  );
  SET @index_sql = IF(
    @index_exists = 0,
    CONCAT('ALTER TABLE `', target_table, '` ADD INDEX `', target_index, '` ', index_definition),
    'SELECT 1'
  );
  PREPARE add_index_statement FROM @index_sql;
  EXECUTE add_index_statement;
  DEALLOCATE PREPARE add_index_statement;
END$$
DELIMITER ;

CALL add_column_if_missing('attachments', 'comment_id', 'comment_id BIGINT NULL AFTER uploaded_by');
CALL add_index_if_missing('attachments', 'idx_attachments_comment', '(comment_id, id)');
CALL add_index_if_missing('activity_logs', 'idx_activity_project_created', '(project_id, created_at)');

SET @attachments_comment_fk_named_fk_count = (
  SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS
  WHERE CONSTRAINT_SCHEMA = DATABASE()
    AND TABLE_NAME = 'attachments'
    AND CONSTRAINT_NAME = 'fk_attachments_comment_id'
    AND CONSTRAINT_TYPE = 'FOREIGN KEY'
);
SET @attachments_comment_fk_named_non_fk_count = (
  SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS
  WHERE CONSTRAINT_SCHEMA = DATABASE()
    AND TABLE_NAME = 'attachments'
    AND CONSTRAINT_NAME = 'fk_attachments_comment_id'
    AND CONSTRAINT_TYPE <> 'FOREIGN KEY'
);
SET @attachments_comment_fk_column_count = (
  SELECT COUNT(*) FROM information_schema.KEY_COLUMN_USAGE
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'attachments'
    AND CONSTRAINT_NAME = 'fk_attachments_comment_id'
);
SET @attachments_comment_fk_correct_column_count = (
  SELECT COUNT(*) FROM information_schema.KEY_COLUMN_USAGE
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'attachments'
    AND CONSTRAINT_NAME = 'fk_attachments_comment_id'
    AND COLUMN_NAME = 'comment_id'
    AND REFERENCED_TABLE_SCHEMA = DATABASE()
    AND REFERENCED_TABLE_NAME = 'comments'
    AND REFERENCED_COLUMN_NAME = 'id'
);
SET @attachments_comment_fk_is_correct = IF(
  @attachments_comment_fk_named_fk_count = 1
  AND @attachments_comment_fk_column_count = 1
  AND @attachments_comment_fk_correct_column_count = 1,
  1,
  0
);
SET @attachments_comment_fk_sql = CASE
  WHEN @attachments_comment_fk_is_correct = 1 THEN 'SELECT 1'
  WHEN @attachments_comment_fk_named_non_fk_count > 0 THEN 'SIGNAL SQLSTATE ''45000'' SET MESSAGE_TEXT = ''fk_attachments_comment_id exists but is not a foreign key'''
  WHEN @attachments_comment_fk_named_fk_count > 0 THEN 'ALTER TABLE attachments DROP FOREIGN KEY fk_attachments_comment_id, ADD CONSTRAINT fk_attachments_comment_id FOREIGN KEY (comment_id) REFERENCES comments(id)'
  ELSE 'ALTER TABLE attachments ADD CONSTRAINT fk_attachments_comment_id FOREIGN KEY (comment_id) REFERENCES comments(id)'
END;
PREPARE attachments_comment_fk_statement FROM @attachments_comment_fk_sql;
EXECUTE attachments_comment_fk_statement;
DEALLOCATE PREPARE attachments_comment_fk_statement;

CALL add_column_if_missing('tasks', 'reporter_id', 'reporter_id BIGINT NOT NULL DEFAULT 0 AFTER assignee_id');
CALL add_column_if_missing('date_settings', 'reminder_attempt_count', 'reminder_attempt_count INT NOT NULL DEFAULT 0 AFTER remind_at');
CALL add_column_if_missing('date_settings', 'reminder_processed_at', 'reminder_processed_at DATETIME NULL AFTER reminder_attempt_count');
CALL add_column_if_missing('date_reminder_deliveries', 'claim_expires_at', 'claim_expires_at DATETIME NULL AFTER claimed_at');
CALL add_index_if_missing('date_settings', 'idx_date_settings_reminder_schedule', '(reminder_processed_at, reminder_attempt_count, remind_at, id)');
CALL add_column_if_missing('tasks', 'parent_task_id', 'parent_task_id BIGINT NOT NULL DEFAULT 0 AFTER assignee_id');
CALL add_column_if_missing('tasks', 'start_date', 'start_date DATE NULL AFTER reporter_id');
CALL add_column_if_missing('tasks', 'due_date', 'due_date DATE NULL AFTER reporter_id');
CALL add_column_if_missing('tasks', 'custom_fields', 'custom_fields JSON NULL AFTER task_list_id');
CALL add_column_if_missing('tasks', 'estimate_hours', 'estimate_hours DECIMAL(8,2) NULL AFTER due_date');
CALL add_column_if_missing('tasks', 'actual_hours', 'actual_hours DECIMAL(8,2) NULL AFTER estimate_hours');
CALL add_column_if_missing('tasks', 'progress', 'progress TINYINT NOT NULL DEFAULT 0 AFTER actual_hours');
CALL add_column_if_missing('tasks', 'close_reason', 'close_reason TEXT NULL AFTER progress');
CALL add_column_if_missing('tasks', 'block_reason', 'block_reason TEXT NULL AFTER close_reason');
CALL add_column_if_missing('tasks', 'cancel_reason', 'cancel_reason TEXT NULL AFTER block_reason');
CALL add_column_if_missing('tasks', 'started_at', 'started_at DATETIME NULL AFTER cancel_reason');
CALL add_column_if_missing('tasks', 'completed_at', 'completed_at DATETIME NULL AFTER started_at');
CALL add_column_if_missing('tasks', 'closed_at', 'closed_at DATETIME NULL AFTER completed_at');
UPDATE project_versions pv
INNER JOIN projects p ON p.id = pv.project_id
SET pv.created_by = p.owner_id
WHERE pv.created_by IS NULL;

SET @project_version_creator_fk_exists = (
  SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS
  WHERE CONSTRAINT_SCHEMA = DATABASE()
    AND TABLE_NAME = 'project_versions'
    AND CONSTRAINT_NAME = 'fk_project_versions_created_by'
);
SET @project_version_creator_fk_sql = IF(
  @project_version_creator_fk_exists = 0,
  'ALTER TABLE project_versions ADD CONSTRAINT fk_project_versions_created_by FOREIGN KEY (created_by) REFERENCES users(id)',
  'SELECT 1'
);
PREPARE project_version_creator_fk_statement FROM @project_version_creator_fk_sql;
EXECUTE project_version_creator_fk_statement;
DEALLOCATE PREPARE project_version_creator_fk_statement;

UPDATE tasks
INNER JOIN task_lists ON tasks.task_list_id = task_lists.id
SET tasks.task_list_id = 0
WHERE task_lists.name = '默认分组'
  AND NOT EXISTS (
    SELECT 1 FROM task_list_migration_markers
    WHERE migration_key = 'remove_default_task_list_20260727'
  );

DELETE FROM task_lists
WHERE name = '默认分组'
  AND NOT EXISTS (
    SELECT 1 FROM task_list_migration_markers
    WHERE migration_key = 'remove_default_task_list_20260727'
  );

INSERT IGNORE INTO task_list_migration_markers (migration_key)
VALUES ('remove_default_task_list_20260727');

-- Give every task a stable, user-facing identifier beginning at 10000. This
-- migration runs with the schema at each startup, so its marker makes the
-- legacy-ID conversion a one-time operation.
SELECT GET_LOCK('task_id_resequence_10000', 30) INTO @task_id_resequence_lock;
START TRANSACTION;

CREATE TEMPORARY TABLE task_id_resequence_map (
  old_id BIGINT NOT NULL PRIMARY KEY,
  new_id BIGINT NOT NULL UNIQUE
);

INSERT INTO task_id_resequence_map (old_id, new_id)
SELECT id, 9999 + ROW_NUMBER() OVER (ORDER BY created_at, id)
FROM tasks
WHERE @task_id_resequence_lock = 1
  AND NOT EXISTS (
    SELECT 1 FROM task_list_migration_markers
    WHERE migration_key = 'task_id_resequence_10000'
  );

UPDATE task_followers tf
INNER JOIN task_id_resequence_map mapping ON tf.task_id = mapping.old_id
SET tf.task_id = mapping.new_id
WHERE @task_id_resequence_lock = 1
  AND NOT EXISTS (SELECT 1 FROM task_list_migration_markers WHERE migration_key = 'task_id_resequence_10000');

UPDATE task_work_logs twl
INNER JOIN task_id_resequence_map mapping ON twl.task_id = mapping.old_id
SET twl.task_id = mapping.new_id
WHERE @task_id_resequence_lock = 1
  AND NOT EXISTS (SELECT 1 FROM task_list_migration_markers WHERE migration_key = 'task_id_resequence_10000');

UPDATE task_flow_logs tfl
INNER JOIN task_id_resequence_map mapping ON tfl.task_id = mapping.old_id
SET tfl.task_id = mapping.new_id
WHERE @task_id_resequence_lock = 1
  AND NOT EXISTS (SELECT 1 FROM task_list_migration_markers WHERE migration_key = 'task_id_resequence_10000');

UPDATE bugs b
INNER JOIN task_id_resequence_map mapping ON b.related_task_id = mapping.old_id
SET b.related_task_id = mapping.new_id
WHERE @task_id_resequence_lock = 1
  AND NOT EXISTS (SELECT 1 FROM task_list_migration_markers WHERE migration_key = 'task_id_resequence_10000');

UPDATE test_cases tc
INNER JOIN task_id_resequence_map mapping ON tc.source_task_id = mapping.old_id
SET tc.source_task_id = mapping.new_id
WHERE @task_id_resequence_lock = 1
  AND NOT EXISTS (SELECT 1 FROM task_list_migration_markers WHERE migration_key = 'task_id_resequence_10000');

UPDATE ai_generation_jobs aj
INNER JOIN task_id_resequence_map mapping ON aj.source_id = mapping.old_id
SET aj.source_id = mapping.new_id
WHERE aj.source_type = 'task'
  AND @task_id_resequence_lock = 1
  AND NOT EXISTS (SELECT 1 FROM task_list_migration_markers WHERE migration_key = 'task_id_resequence_10000');

UPDATE activity_logs al
INNER JOIN task_id_resequence_map mapping ON al.target_id = mapping.old_id
SET al.target_id = mapping.new_id
WHERE al.target_type = 'task'
  AND @task_id_resequence_lock = 1
  AND NOT EXISTS (SELECT 1 FROM task_list_migration_markers WHERE migration_key = 'task_id_resequence_10000');

UPDATE comments c
INNER JOIN task_id_resequence_map mapping ON c.target_id = mapping.old_id
SET c.target_id = mapping.new_id
WHERE c.target_type = 'task'
  AND @task_id_resequence_lock = 1
  AND NOT EXISTS (SELECT 1 FROM task_list_migration_markers WHERE migration_key = 'task_id_resequence_10000');

UPDATE attachments a
INNER JOIN task_id_resequence_map mapping ON a.target_id = mapping.old_id
SET a.target_id = mapping.new_id
WHERE a.target_type = 'task'
  AND @task_id_resequence_lock = 1
  AND NOT EXISTS (SELECT 1 FROM task_list_migration_markers WHERE migration_key = 'task_id_resequence_10000');

UPDATE notifications n
INNER JOIN task_id_resequence_map mapping ON n.target_id = mapping.old_id
SET n.target_id = mapping.new_id
WHERE n.target_type = 'task'
  AND @task_id_resequence_lock = 1
  AND NOT EXISTS (SELECT 1 FROM task_list_migration_markers WHERE migration_key = 'task_id_resequence_10000');

UPDATE tasks t
INNER JOIN task_id_resequence_map mapping ON t.id = mapping.old_id
SET t.id = -mapping.old_id
WHERE @task_id_resequence_lock = 1
  AND NOT EXISTS (SELECT 1 FROM task_list_migration_markers WHERE migration_key = 'task_id_resequence_10000');

UPDATE tasks t
INNER JOIN task_id_resequence_map mapping ON t.id = -mapping.old_id
SET t.id = mapping.new_id
WHERE @task_id_resequence_lock = 1
  AND NOT EXISTS (SELECT 1 FROM task_list_migration_markers WHERE migration_key = 'task_id_resequence_10000');

INSERT IGNORE INTO task_list_migration_markers (migration_key)
SELECT 'task_id_resequence_10000'
WHERE @task_id_resequence_lock = 1;

COMMIT;
SELECT RELEASE_LOCK('task_id_resequence_10000');
ALTER TABLE tasks AUTO_INCREMENT = 10000;

-- Preserve legacy dates in the global date-setting model exactly once, after
-- legacy task IDs have reached their stable values. INSERT IGNORE keeps a
-- newer date_settings value when one already exists.
SELECT GET_LOCK('date_settings_v1_backfill_lock', 30) INTO @date_settings_v1_backfill_lock;
START TRANSACTION;
INSERT IGNORE INTO date_settings (
  entity_type, entity_id, field_key, start_at, end_at, remind_at, set_by, timezone, version
)
SELECT 'task', id, 'start_date', CONCAT(start_date, ' 00:00:00'), NULL, NULL, updated_by, 'Asia/Shanghai', 1
FROM tasks
WHERE start_date IS NOT NULL
  AND @date_settings_v1_backfill_lock = 1
  AND EXISTS (
    SELECT 1 FROM task_list_migration_markers
    WHERE migration_key = 'task_id_resequence_10000'
  )
  AND NOT EXISTS (
    SELECT 1 FROM task_list_migration_markers
    WHERE migration_key = 'date_settings_v1_backfill'
  );

INSERT IGNORE INTO date_settings (
  entity_type, entity_id, field_key, start_at, end_at, remind_at, set_by, timezone, version
)
SELECT 'task', id, 'due_date', NULL, CONCAT(due_date, ' 00:00:00'), NULL, updated_by, 'Asia/Shanghai', 1
FROM tasks
WHERE due_date IS NOT NULL
  AND @date_settings_v1_backfill_lock = 1
  AND EXISTS (
    SELECT 1 FROM task_list_migration_markers
    WHERE migration_key = 'task_id_resequence_10000'
  )
  AND NOT EXISTS (
    SELECT 1 FROM task_list_migration_markers
    WHERE migration_key = 'date_settings_v1_backfill'
  );

INSERT IGNORE INTO date_settings (
  entity_type, entity_id, field_key, start_at, end_at, remind_at, set_by, timezone, version
)
SELECT 'project_version', id, 'release_date', NULL, CONCAT(release_date, ' 00:00:00'), NULL, 0, 'Asia/Shanghai', 1
FROM project_versions
WHERE release_date IS NOT NULL
  AND @date_settings_v1_backfill_lock = 1
  AND EXISTS (
    SELECT 1 FROM task_list_migration_markers
    WHERE migration_key = 'task_id_resequence_10000'
  )
  AND NOT EXISTS (
    SELECT 1 FROM task_list_migration_markers
    WHERE migration_key = 'date_settings_v1_backfill'
  );

INSERT IGNORE INTO date_settings (
  entity_type, entity_id, field_key, start_at, end_at, remind_at, set_by, timezone, version
)
SELECT 'worklog', id, 'work_date', CONCAT(work_date, ' 00:00:00'), CONCAT(work_date, ' 00:00:00'), NULL, user_id, 'Asia/Shanghai', 1
FROM task_work_logs
WHERE work_date IS NOT NULL
  AND @date_settings_v1_backfill_lock = 1
  AND EXISTS (
    SELECT 1 FROM task_list_migration_markers
    WHERE migration_key = 'task_id_resequence_10000'
  )
  AND NOT EXISTS (
    SELECT 1 FROM task_list_migration_markers
    WHERE migration_key = 'date_settings_v1_backfill'
  );

INSERT IGNORE INTO task_list_migration_markers (migration_key)
SELECT 'date_settings_v1_backfill'
WHERE @date_settings_v1_backfill_lock = 1
  AND EXISTS (
  SELECT 1 FROM task_list_migration_markers
  WHERE migration_key = 'task_id_resequence_10000'
);
COMMIT;
SELECT RELEASE_LOCK('date_settings_v1_backfill_lock');

CALL add_column_if_missing('bugs', 'bug_code', 'bug_code VARCHAR(64) NULL AFTER id');
UPDATE bugs SET bug_code = CAST(99999 + id AS CHAR) WHERE bug_code IS NULL OR bug_code = '';
CALL add_column_if_missing('bugs', 'bug_type', 'bug_type VARCHAR(32) NOT NULL DEFAULT '''' AFTER description');
CALL add_column_if_missing('bugs', 'is_reproducible', 'is_reproducible TINYINT(1) NOT NULL DEFAULT 0 AFTER bug_type');
CALL add_column_if_missing('bugs', 'platforms_json', 'platforms_json VARCHAR(255) NOT NULL DEFAULT ''[]'' AFTER is_reproducible');
CALL add_column_if_missing('bugs', 'reporter_id', 'reporter_id BIGINT NOT NULL DEFAULT 0 AFTER assignee_id');
CALL add_column_if_missing('bugs', 'related_test_run_result_id', 'related_test_run_result_id BIGINT NOT NULL DEFAULT 0 AFTER related_test_case_id');
CALL add_column_if_missing('bugs', 'environment', 'environment VARCHAR(255) NULL AFTER actual_result');
CALL add_column_if_missing('bugs', 'fix_note', 'fix_note TEXT NULL AFTER environment');
CALL add_column_if_missing('bugs', 'verify_note', 'verify_note TEXT NULL AFTER fix_note');
CALL add_column_if_missing('bugs', 'reject_reason', 'reject_reason TEXT NULL AFTER verify_note');
CALL add_column_if_missing('bugs', 'reopen_reason', 'reopen_reason TEXT NULL AFTER reject_reason');
CALL add_column_if_missing('bugs', 'close_reason', 'close_reason TEXT NULL AFTER reopen_reason');
CALL add_column_if_missing('bugs', 'defer_reason', 'defer_reason TEXT NULL AFTER close_reason');
CALL add_column_if_missing('bugs', 'reopen_count', 'reopen_count INT NOT NULL DEFAULT 0 AFTER defer_reason');
CALL add_column_if_missing('bugs', 'fixed_at', 'fixed_at DATETIME NULL AFTER reopen_count');
CALL add_column_if_missing('bugs', 'verified_at', 'verified_at DATETIME NULL AFTER fixed_at');
CALL add_column_if_missing('bugs', 'closed_at', 'closed_at DATETIME NULL AFTER verified_at');
CALL add_column_if_missing('bugs', 'start_date', 'start_date DATE NULL AFTER assignee_id');
CALL add_column_if_missing('bugs', 'due_date', 'due_date DATE NULL AFTER start_date');

CALL add_column_if_missing('test_cases', 'import_feature', 'import_feature VARCHAR(255) NOT NULL DEFAULT ''''');
CALL add_column_if_missing('test_cases', 'remark', 'remark TEXT NULL');
CALL add_column_if_missing('test_cases', 'import_module', 'import_module VARCHAR(255) NOT NULL DEFAULT ''''');
CALL add_column_if_missing('test_cases', 'case_code', 'case_code VARCHAR(64) NULL AFTER id');
CALL add_column_if_missing('test_cases', 'reviewed_by', 'reviewed_by BIGINT NULL AFTER ai_job_id');
CALL add_column_if_missing('test_cases', 'reviewed_at', 'reviewed_at DATETIME NULL AFTER reviewed_by');
CALL add_column_if_missing('test_cases', 'reject_reason', 'reject_reason TEXT NULL AFTER reviewed_at');
CALL add_column_if_missing('test_cases', 'library_at', 'library_at DATETIME NULL AFTER reject_reason');
CALL add_column_if_missing('test_cases', 'version_no', 'version_no INT NOT NULL DEFAULT 1 AFTER library_at');
CALL add_column_if_missing('test_cases', 'source_case_id', 'source_case_id BIGINT NOT NULL DEFAULT 0');
CALL add_column_if_missing('test_cases', 'assigned_by', 'assigned_by BIGINT NOT NULL DEFAULT 0');
CALL add_column_if_missing('test_cases', 'execution_result', 'execution_result VARCHAR(32) NOT NULL DEFAULT ''''');
CALL add_column_if_missing('test_cases', 'actual_result', 'actual_result TEXT NULL');
CALL add_column_if_missing('test_cases', 'completed_at', 'completed_at DATETIME NULL');

CALL add_column_if_missing('ai_generation_jobs', 'raw_response', 'raw_response LONGTEXT NULL AFTER prompt_input');
CALL add_column_if_missing('ai_generation_jobs', 'parsed_response', 'parsed_response JSON NULL AFTER raw_response');

CALL add_column_if_missing('comments', 'parent_id', 'parent_id BIGINT NOT NULL DEFAULT 0');
CALL add_column_if_missing('notifications', 'actor_id', 'actor_id BIGINT NOT NULL DEFAULT 0');
DROP PROCEDURE IF EXISTS add_column_if_missing;
CALL add_index_if_missing('tasks', 'idx_tasks_project_parent', '(project_id, parent_task_id, deleted_at, id)');
CALL add_index_if_missing('bugs', 'idx_bugs_project_task', '(project_id, related_task_id, deleted_at, id)');
CALL add_index_if_missing('test_cases', 'idx_cases_project_source_task', '(project_id, source_task_id, deleted_at, id)');
DROP PROCEDURE IF EXISTS add_index_if_missing;

INSERT INTO users (username, display_name, email, password_hash, status, company_role)
SELECT 'superadmin', '超级管理员', 'superadmin@example.local', 'pbkdf2_sha256$120000$4988PwjU4T9B/7JZdGasUWpm$hp5c4rp3NOqk/paoP8c0LjXBs3UsG5d35qJM4/ODApo', 'active', 'super_admin'
WHERE COALESCE(@pm_seed_demo_data, 0) = 1 AND NOT EXISTS (SELECT 1 FROM users WHERE company_role = 'super_admin' OR username = 'superadmin');

-- One-time task ID migration, preserving references and original timestamps.
CREATE TABLE IF NOT EXISTS task_id_map_100000 (old_id BIGINT PRIMARY KEY, new_id BIGINT NOT NULL UNIQUE);
DROP PROCEDURE IF EXISTS resequence_tasks_100000;
DELIMITER $$
CREATE PROCEDURE resequence_tasks_100000()
BEGIN
 DECLARE acquired INT DEFAULT 0;
 DECLARE EXIT HANDLER FOR SQLEXCEPTION
 BEGIN
  ROLLBACK;
  DO RELEASE_LOCK('task_id_resequence_100000');
  RESIGNAL;
 END;
 SELECT GET_LOCK('task_id_resequence_100000',30) INTO acquired;
 IF acquired IS NULL OR acquired <> 1 THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Task resequence lock unavailable'; END IF;
 START TRANSACTION;
 IF NOT EXISTS (SELECT 1 FROM task_list_migration_markers WHERE migration_key='task_id_resequence_100000') THEN
 INSERT INTO task_id_map_100000 SELECT id,99999+ROW_NUMBER() OVER(ORDER BY id) FROM tasks;
 UPDATE task_followers t JOIN task_id_map_100000 m ON t.task_id=m.old_id SET t.task_id=-m.old_id;
 UPDATE task_work_logs t JOIN task_id_map_100000 m ON t.task_id=m.old_id SET t.task_id=-m.old_id;
 UPDATE task_flow_logs t JOIN task_id_map_100000 m ON t.task_id=m.old_id SET t.task_id=-m.old_id;
 UPDATE bugs t JOIN task_id_map_100000 m ON t.related_task_id=m.old_id SET t.related_task_id=-m.old_id, t.updated_at=t.updated_at;
 UPDATE test_cases t JOIN task_id_map_100000 m ON t.source_task_id=m.old_id SET t.source_task_id=-m.old_id, t.updated_at=t.updated_at;
 UPDATE tasks t JOIN task_id_map_100000 m ON t.parent_task_id=m.old_id SET t.parent_task_id=-m.old_id, t.updated_at=t.updated_at;
 UPDATE ai_generation_jobs t JOIN task_id_map_100000 m ON t.source_id=m.old_id SET t.source_id=-m.old_id, t.updated_at=t.updated_at WHERE t.source_type = 'task';
 UPDATE activity_logs t JOIN task_id_map_100000 m ON t.target_id=m.old_id SET t.target_id=-m.old_id WHERE t.target_type = 'task';
 UPDATE comments t JOIN task_id_map_100000 m ON t.target_id=m.old_id SET t.target_id=-m.old_id, t.updated_at=t.updated_at WHERE t.target_type = 'task';
 UPDATE attachments t JOIN task_id_map_100000 m ON t.target_id=m.old_id SET t.target_id=-m.old_id WHERE t.target_type = 'task';
 UPDATE notifications t JOIN task_id_map_100000 m ON t.target_id=m.old_id SET t.target_id=-m.old_id WHERE t.target_type = 'task';
 UPDATE date_settings t JOIN task_id_map_100000 m ON t.entity_id=m.old_id SET t.entity_id=-m.old_id, t.updated_at=t.updated_at WHERE t.entity_type = 'task';
 UPDATE tasks t JOIN task_id_map_100000 m ON t.id=m.old_id SET t.id=-m.old_id, t.updated_at=t.updated_at;
 UPDATE task_followers t JOIN task_id_map_100000 m ON t.task_id=-m.old_id SET t.task_id=m.new_id;
 UPDATE task_work_logs t JOIN task_id_map_100000 m ON t.task_id=-m.old_id SET t.task_id=m.new_id;
 UPDATE task_flow_logs t JOIN task_id_map_100000 m ON t.task_id=-m.old_id SET t.task_id=m.new_id;
 UPDATE bugs t JOIN task_id_map_100000 m ON t.related_task_id=-m.old_id SET t.related_task_id=m.new_id, t.updated_at=t.updated_at;
 UPDATE test_cases t JOIN task_id_map_100000 m ON t.source_task_id=-m.old_id SET t.source_task_id=m.new_id, t.updated_at=t.updated_at;
 UPDATE tasks t JOIN task_id_map_100000 m ON t.parent_task_id=-m.old_id SET t.parent_task_id=m.new_id, t.updated_at=t.updated_at;
 UPDATE ai_generation_jobs t JOIN task_id_map_100000 m ON t.source_id=-m.old_id SET t.source_id=m.new_id, t.updated_at=t.updated_at WHERE t.source_type = 'task';
 UPDATE activity_logs t JOIN task_id_map_100000 m ON t.target_id=-m.old_id SET t.target_id=m.new_id WHERE t.target_type = 'task';
 UPDATE comments t JOIN task_id_map_100000 m ON t.target_id=-m.old_id SET t.target_id=m.new_id, t.updated_at=t.updated_at WHERE t.target_type = 'task';
 UPDATE attachments t JOIN task_id_map_100000 m ON t.target_id=-m.old_id SET t.target_id=m.new_id WHERE t.target_type = 'task';
 UPDATE notifications t JOIN task_id_map_100000 m ON t.target_id=-m.old_id SET t.target_id=m.new_id WHERE t.target_type = 'task';
 UPDATE date_settings t JOIN task_id_map_100000 m ON t.entity_id=-m.old_id SET t.entity_id=m.new_id, t.updated_at=t.updated_at WHERE t.entity_type = 'task';
 UPDATE tasks t JOIN task_id_map_100000 m ON t.id=-m.old_id SET t.id=m.new_id, t.updated_at=t.updated_at;
 UPDATE test_case_versions t JOIN task_id_map_100000 m ON JSON_UNQUOTE(JSON_EXTRACT(t.snapshot_json,'$.source_task_id'))=CAST(m.old_id AS CHAR) SET t.snapshot_json=JSON_SET(t.snapshot_json,'$.source_task_id',m.new_id);
 INSERT INTO task_list_migration_markers(migration_key) VALUES('task_id_resequence_100000');
 END IF;
 COMMIT;
 DO RELEASE_LOCK('task_id_resequence_100000');
END$$
DELIMITER ;
CALL resequence_tasks_100000();
DROP PROCEDURE resequence_tasks_100000;
ALTER TABLE tasks AUTO_INCREMENT = 100000;

CREATE TABLE IF NOT EXISTS project_permission_matrices (
 project_id BIGINT NOT NULL PRIMARY KEY,
 version BIGINT NOT NULL DEFAULT 1,
 grants_json JSON NOT NULL,
 updated_by BIGINT NULL,
 updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6)
);

-- Preserve account ownership while reserving ID 1 for the enterprise administrator.
DELIMITER $$
DROP PROCEDURE IF EXISTS normalize_admin_user_ids$$
CREATE PROCEDURE normalize_admin_user_ids()
BEGIN
  DECLARE finished INT DEFAULT 0;
  DECLARE table_name_value VARCHAR(128);
  DECLARE column_name_value VARCHAR(128);
  DECLARE phase_value INT DEFAULT 0;
  DECLARE old_value BIGINT;
  DECLARE new_value BIGINT;
  DECLARE refs CURSOR FOR
    SELECT TABLE_NAME, COLUMN_NAME FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA=DATABASE() AND DATA_TYPE='bigint'
      AND (COLUMN_NAME IN ('user_id','owner_id','assignee_id','reporter_id','created_by','updated_by','uploaded_by','actor_id','author_id','receiver_id','reviewer_id','reviewed_by','executor_id','operator_id','set_by') OR (TABLE_NAME='users' AND COLUMN_NAME='id'));
  DECLARE CONTINUE HANDLER FOR NOT FOUND SET finished=1;
  DECLARE EXIT HANDLER FOR SQLEXCEPTION
  BEGIN
    ROLLBACK;
    SET FOREIGN_KEY_CHECKS=1;
    RESIGNAL;
  END;
  IF EXISTS(SELECT 1 FROM users WHERE id=1 AND username='admin')
     AND EXISTS(SELECT 1 FROM users WHERE id=4 AND username='superadmin' AND company_role='super_admin') THEN
    IF EXISTS(SELECT 1 FROM users WHERE id=-900000001) THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Reserved user migration ID is occupied';
    END IF;
    SET FOREIGN_KEY_CHECKS=0;
    START TRANSACTION;
    WHILE phase_value < 3 DO
      SET old_value=CASE phase_value WHEN 0 THEN 1 WHEN 1 THEN 4 ELSE -900000001 END;
      SET new_value=CASE phase_value WHEN 0 THEN -900000001 WHEN 1 THEN 1 ELSE 4 END;
      SET finished=0;
      OPEN refs;
      update_loop: LOOP
        FETCH refs INTO table_name_value,column_name_value;
        IF finished=1 THEN LEAVE update_loop; END IF;
        SET @admin_swap_sql=CONCAT('UPDATE `',table_name_value,'` SET `',column_name_value,'`=',new_value,' WHERE `',column_name_value,'`=',old_value);
        PREPARE admin_swap_statement FROM @admin_swap_sql;
        EXECUTE admin_swap_statement;
        DEALLOCATE PREPARE admin_swap_statement;
      END LOOP;
      CLOSE refs;
      SET phase_value=phase_value+1;
    END WHILE;
    COMMIT;
    SET FOREIGN_KEY_CHECKS=1;
  END IF;
END$$
CALL normalize_admin_user_ids()$$
DROP PROCEDURE normalize_admin_user_ids$$
DELIMITER ;

CREATE TABLE IF NOT EXISTS bug_followers (
  bug_id BIGINT NOT NULL,
  user_id BIGINT NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (bug_id, user_id),
  INDEX idx_bug_followers_user (user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS task_desktop_reminders (
  id BIGINT PRIMARY KEY AUTO_INCREMENT,
  receiver_id BIGINT NOT NULL,
  task_id BIGINT NOT NULL,
  kind VARCHAR(16) NOT NULL,
  actor_id BIGINT NOT NULL DEFAULT 0,
  event_at DATETIME NOT NULL,
  occurrence_at DATETIME NULL,
  lease_token VARCHAR(64) NULL,
  lease_until DATETIME NULL,
  displayed_at DATETIME NULL,
  UNIQUE KEY uq_task_desktop_date (task_id, receiver_id, kind, occurrence_at),
  INDEX idx_task_desktop_queue (receiver_id, displayed_at, event_at, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
