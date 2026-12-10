# 任务 ID 从 10000 起重编 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 将现有和后续任务的真实数据库 ID 统一为从 10000 起的连续编号，并保留全部系统内任务关联。

**Architecture:** 在现有、每次服务启动均会执行的 `001_initial_schema.sql` 中加入一次性、带迁移标记的 MySQL 数据迁移。迁移先在临时映射表中生成旧 ID 到新 ID 的顺序映射，再在事务中更新所有引用，最后将任务主键从临时负数切换为目标 ID 并重置自增值。

**Tech Stack:** Go 1.22、MySQL 8、SQL migration、Go 标准库测试。

---

### Task 1: 为任务 ID 重编 SQL 编写失败测试

**Files:**
- Modify: `backend/internal/database/mysql_cli_test.go`
- Test: `backend/internal/database/mysql_cli_test.go`

- [ ] **Step 1: 添加迁移结构测试**

```go
func TestInitialSchemaResequencesTaskIDsFrom10000Once(t *testing.T) {
	migrationPath := filepath.Join("..", "..", "migrations", "001_initial_schema.sql")
	raw, err := os.ReadFile(migrationPath)
	if err != nil {
		t.Fatalf("read migration: %v", err)
	}

	sql := normalizedSQLWithoutComments(string(raw))
	for _, required := range []string{
		"CREATE TEMPORARY TABLE task_id_resequence_map",
		"ROW_NUMBER() OVER (ORDER BY created_at, id)",
		"task_id_resequence_10000",
		"ALTER TABLE tasks AUTO_INCREMENT = 10000",
	} {
		if !strings.Contains(sql, required) {
			t.Fatalf("migration must contain %q", required)
		}
	}
}
```

- [ ] **Step 2: 添加关联更新覆盖测试**

```go
func TestInitialSchemaResequencesEveryTaskReference(t *testing.T) {
	// Read normalized schema as above.
	for _, required := range []string{
		"UPDATE task_followers", "UPDATE task_work_logs", "UPDATE task_flow_logs",
		"UPDATE bugs", "UPDATE test_cases", "UPDATE ai_generation_jobs",
		"UPDATE activity_logs", "UPDATE comments", "UPDATE attachments", "UPDATE notifications",
	} {
		if !strings.Contains(sql, required) {
			t.Fatalf("migration must update %s task references", required)
		}
	}
}
```

- [ ] **Step 3: 运行测试确认失败**

Run: `go test ./internal/database -run 'TestInitialSchemaResequences' -count=1`

Expected: FAIL，因为当前 SQL 尚未创建任务 ID 映射或更新任务关联。

### Task 2: 实现一次性且可恢复的任务 ID 重编迁移

**Files:**
- Modify: `backend/migrations/001_initial_schema.sql`
- Test: `backend/internal/database/mysql_cli_test.go`

- [ ] **Step 1: 添加会话锁与临时旧新 ID 映射**

在默认任务清单清理之后添加 SQL。使用现有 `task_list_migration_markers` 的 `migration_key = 'task_id_resequence_10000'` 作为一次性标记。添加如下结构：

```sql
SELECT GET_LOCK('task_id_resequence_10000', 30) INTO @task_id_resequence_lock;
START TRANSACTION;
CREATE TEMPORARY TABLE IF NOT EXISTS task_id_resequence_map (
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
```

- [ ] **Step 2: 先同步所有任务引用**

每个语句都加入 `@task_id_resequence_lock = 1` 和未存在迁移标记的条件。执行以下完整更新：

```sql
UPDATE task_followers tf JOIN task_id_resequence_map m ON tf.task_id = m.old_id SET tf.task_id = m.new_id;
UPDATE task_work_logs twl JOIN task_id_resequence_map m ON twl.task_id = m.old_id SET twl.task_id = m.new_id;
UPDATE task_flow_logs tfl JOIN task_id_resequence_map m ON tfl.task_id = m.old_id SET tfl.task_id = m.new_id;
UPDATE bugs b JOIN task_id_resequence_map m ON b.related_task_id = m.old_id SET b.related_task_id = m.new_id;
UPDATE test_cases tc JOIN task_id_resequence_map m ON tc.source_task_id = m.old_id SET tc.source_task_id = m.new_id;
UPDATE ai_generation_jobs aj JOIN task_id_resequence_map m ON aj.source_id = m.old_id SET aj.source_id = m.new_id WHERE aj.source_type = 'task';
UPDATE activity_logs al JOIN task_id_resequence_map m ON al.target_id = m.old_id SET al.target_id = m.new_id WHERE al.target_type = 'task';
UPDATE comments c JOIN task_id_resequence_map m ON c.target_id = m.old_id SET c.target_id = m.new_id WHERE c.target_type = 'task';
UPDATE attachments a JOIN task_id_resequence_map m ON a.target_id = m.old_id SET a.target_id = m.new_id WHERE a.target_type = 'task';
UPDATE notifications n JOIN task_id_resequence_map m ON n.target_id = m.old_id SET n.target_id = m.new_id WHERE n.target_type = 'task';
```

- [ ] **Step 3: 避免主键碰撞后更新任务主键**

```sql
UPDATE tasks
INNER JOIN task_id_resequence_map mapping ON tasks.id = mapping.old_id
SET tasks.id = -mapping.old_id
WHERE @task_id_resequence_lock = 1;

UPDATE tasks
INNER JOIN task_id_resequence_map mapping ON tasks.id = -mapping.old_id
SET tasks.id = mapping.new_id
WHERE @task_id_resequence_lock = 1;
```

执行后仅在获得命名锁时插入迁移标记、提交事务、释放命名锁，并设置后续起点：

```sql
INSERT IGNORE INTO task_list_migration_markers (migration_key)
SELECT 'task_id_resequence_10000'
WHERE @task_id_resequence_lock = 1;
COMMIT;
SELECT RELEASE_LOCK('task_id_resequence_10000');
ALTER TABLE tasks AUTO_INCREMENT = 10000;
```

- [ ] **Step 4: 运行目标测试确认通过**

Run: `go test ./internal/database -run 'TestInitialSchemaResequences' -count=1`

Expected: PASS.

### Task 3: 执行回归验证

**Files:**
- Test: `backend/internal/database/mysql_cli_test.go`
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: 运行全部后端测试**

Run: `go test ./...`

Working directory: `backend`

Expected: PASS.

- [ ] **Step 2: 运行前端任务中心回归测试**

Run: `node --test frontend/tests/*.test.mjs`

Expected: PASS，前端继续渲染后端返回的真实任务 ID。

- [ ] **Step 3: 检查改动格式**

Run: `git diff --check`

Expected: exit code 0。
