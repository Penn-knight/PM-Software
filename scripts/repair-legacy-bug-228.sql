-- User-confirmed repair: 传奇-M / 2026年 / 1.7.2.0版本.
-- Only the unassigned, reopened historical defect is eligible. Reruns are no-ops.
-- Capture its original list/group/status/updated_at before executing this file.
START TRANSACTION;
SET @repair_bug_id = NULL;
SELECT b.id INTO @repair_bug_id
FROM bugs b
JOIN projects p ON p.id = b.project_id AND p.name = '传奇-M'
JOIN bug_lists l ON l.id = 3 AND l.project_id = p.id AND l.name = '1.7.2.0版本'
JOIN bug_lists parent ON parent.id = l.parent_id AND parent.project_id = p.id AND parent.name = '2026年'
JOIN bug_groups g ON g.id = 2 AND g.project_id = p.id AND g.bug_list_id = l.id AND g.name = '进行中'
WHERE b.id = 228 AND b.project_id = 3 AND b.deleted_at IS NULL
  AND b.bug_list_id = 0 AND b.bug_group_id = 0 AND b.status = 'reopened'
  AND b.closed_at IS NULL AND b.verified_at IS NULL
FOR UPDATE;
UPDATE bugs SET bug_list_id = 3, bug_group_id = 2, status = 'in_progress', updated_at = NOW()
WHERE id = @repair_bug_id;
SET @repair_changed = ROW_COUNT();
-- Actor 0 denotes a maintenance operation; do not impersonate a project member.
INSERT INTO activity_logs (project_id, actor_id, target_type, target_id, action, old_value, new_value)
SELECT 3, 0, 'bug', @repair_bug_id, 'group_status_changed', 'reopened', '进行中'
WHERE @repair_changed = 1;
COMMIT;
SELECT @repair_changed AS repaired_count;
