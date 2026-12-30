package store

import (
	"errors"
	"fmt"
	"sort"
	"strings"
	"unicode/utf8"

	"project-management-system/backend/internal/domain"
)

// ImportTestCases is deliberately limited to the CSV import contract. It does
// not accept assignment or cross-project metadata from the uploaded document.
func validateCaseImport(projectID int64, inputs []CreateTestCaseInput) error {
	if projectID <= 0 || len(inputs) == 0 || len(inputs) > 10000 {
		return errors.New("import requires 1 to 10000 test cases")
	}
	for _, input := range inputs {
		if input.ProjectID != projectID || strings.TrimSpace(input.Title) == "" || len(input.Steps) == 0 {
			return errors.New("title and test steps are required")
		}
		if utf8.RuneCountInString(input.ImportModule) > 255 || utf8.RuneCountInString(input.ImportFeature) > 255 {
			return errors.New("模块名和功能名最多支持 255 个字符")
		}
		if input.AssigneeID != 0 || input.ModuleID != 0 || input.VersionID != 0 || input.SourceTaskID != 0 || input.AIJobID != 0 {
			return ErrInvalidState
		}
		for _, step := range input.Steps {
			if strings.TrimSpace(step.Action) == "" || strings.TrimSpace(step.ExpectedResult) == "" {
				return errors.New("step action and expected_result are required")
			}
		}
	}
	return nil
}

func (store *MemoryStore) ImportTestCases(projectID int64, inputs []CreateTestCaseInput, review bool, actor domain.User) ([]domain.TestCase, [][]domain.TestCaseStep, error) {
	if err := validateCaseImport(projectID, inputs); err != nil {
		return nil, nil, err
	}
	store.mu.Lock()
	defer store.mu.Unlock()
	if !store.canManageTestCasesLocked(actor, projectID) {
		return nil, nil, ErrUnauthorized
	}
	if _, exists := store.projects[projectID]; !exists {
		return nil, nil, ErrNotFound
	}
	cases := make([]domain.TestCase, 0, len(inputs))
	steps := make([][]domain.TestCaseStep, 0, len(inputs))
	for _, input := range inputs {
		item, itemSteps, err := store.createTestCaseLocked(input, actor)
		if err != nil {
			return nil, nil, err
		}
		if review {
			item, err = store.reviewTestCaseLocked(item.ID, domain.TestCaseStatusPendingReview, actor)
			if err != nil {
				return nil, nil, err
			}
		}
		cases = append(cases, item)
		steps = append(steps, itemSteps)
	}
	return cases, steps, nil
}

func buildCaseImportSQL(projectID int64, inputs []CreateTestCaseInput, review bool, actor domain.User) string {
	var sql strings.Builder
	sql.WriteString("CREATE TEMPORARY TABLE case_import_ids (seq INT PRIMARY KEY, id BIGINT NOT NULL); START TRANSACTION;\n")
	status := domain.TestCaseStatusDraft
	if review {
		status = domain.TestCaseStatusPendingReview
	}
	for index, input := range inputs {
		priority, caseType := input.Priority, input.CaseType
		if priority == "" {
			priority = "P2"
		}
		if caseType == "" {
			caseType = "functional"
		}
		fmt.Fprintf(&sql, "INSERT INTO test_cases (project_id,import_module,import_feature,title,precondition,priority,case_type,status,source,created_by,updated_by) VALUES (%d,%s,%s,%s,%s,%s,%s,%s,'manual',%d,%d); SET @case_import_id=LAST_INSERT_ID(); INSERT INTO case_import_ids VALUES (%d,@case_import_id);\n", projectID, sqlString(input.ImportModule), sqlString(input.ImportFeature), sqlString(strings.TrimSpace(input.Title)), sqlString(input.Precondition), sqlString(priority), sqlString(caseType), sqlString(status), actor.ID, actor.ID, index)
		sql.WriteString("INSERT INTO test_case_steps (test_case_id,step_order,action,expected_result) VALUES ")
		for i, step := range input.Steps {
			if i > 0 {
				sql.WriteString(",")
			}
			order := step.StepOrder
			if order <= 0 {
				order = i + 1
			}
			fmt.Fprintf(&sql, "(@case_import_id,%d,%s,%s)", order, sqlString(strings.TrimSpace(step.Action)), sqlString(strings.TrimSpace(step.ExpectedResult)))
		}
		fmt.Fprintf(&sql, "; INSERT INTO activity_logs (project_id,actor_id,target_type,target_id,action,old_value,new_value) VALUES (%d,%d,'test_case',@case_import_id,'created','',%s)", projectID, actor.ID, sqlString(strings.TrimSpace(input.Title)))
		if review {
			fmt.Fprintf(&sql, ",(%d,%d,'test_case',@case_import_id,'reviewed','draft','pending_review')", projectID, actor.ID)
		}
		sql.WriteString(";\n")
	}
	// One result set includes the committed cases and steps, avoiding per-row reads.
	sql.WriteString("SELECT " + testCaseProjection("t.") + ", s.id AS step_id,s.step_order,s.action,s.expected_result,s.created_at AS step_created_at,s.updated_at AS step_updated_at FROM case_import_ids i JOIN test_cases t ON t.id=i.id JOIN test_case_steps s ON s.test_case_id=t.id ORDER BY i.seq,s.step_order,s.id; COMMIT;")
	return sql.String()
}

func (store *MySQLCLIStore) ImportTestCases(projectID int64, inputs []CreateTestCaseInput, review bool, actor domain.User) ([]domain.TestCase, [][]domain.TestCaseStep, error) {
	if !store.CanManageTestCases(actor, projectID) {
		return nil, nil, ErrUnauthorized
	}
	if err := validateCaseImport(projectID, inputs); err != nil {
		return nil, nil, err
	}
	rows, err := store.queryRows(buildCaseImportSQL(projectID, inputs, review, actor))
	if err != nil {
		return nil, nil, normalizeMySQLError(err)
	}
	cases, steps := testCaseBatchFromRows(rows, len(inputs))
	return cases, steps, nil
}

func validateTestCaseBatchCreate(projectID int64, inputs []CreateTestCaseInput) error {
	if projectID <= 0 || len(inputs) == 0 || len(inputs) > 10000 {
		return errors.New("batch create requires 1 to 10000 test cases")
	}
	for _, input := range inputs {
		if input.ProjectID != projectID || strings.TrimSpace(input.Title) == "" || len(input.Steps) == 0 {
			return errors.New("title and test steps are required")
		}
		for _, step := range input.Steps {
			if strings.TrimSpace(step.Action) == "" || strings.TrimSpace(step.ExpectedResult) == "" {
				return errors.New("step action and expected_result are required")
			}
		}
	}
	return nil
}

func (store *MemoryStore) CreateTestCaseBatch(projectID int64, inputs []CreateTestCaseInput, actor domain.User) ([]domain.TestCase, error) {
	if err := validateTestCaseBatchCreate(projectID, inputs); err != nil {
		return nil, err
	}
	store.mu.Lock()
	defer store.mu.Unlock()
	if _, exists := store.projects[projectID]; !exists {
		return nil, ErrNotFound
	}
	for _, input := range inputs {
		if input.AssigneeID != 0 && !store.canAssignProjectUserLocked(projectID, input.AssigneeID) {
			return nil, ErrUnauthorized
		}
	}
	cases := make([]domain.TestCase, 0, len(inputs))
	for _, input := range inputs {
		item, _, err := store.createTestCaseLocked(input, actor)
		if err != nil {
			return nil, err
		}
		cases = append(cases, item)
	}
	return cases, nil
}

func buildCreateTestCaseBatchSQL(projectID int64, inputs []CreateTestCaseInput, actor domain.User) string {
	var sql strings.Builder
	sql.WriteString("CREATE TEMPORARY TABLE case_batch_ids (seq INT PRIMARY KEY, id BIGINT NOT NULL); START TRANSACTION;\n")
	for index, input := range inputs {
		title := strings.TrimSpace(input.Title)
		priority := strings.TrimSpace(input.Priority)
		if priority == "" {
			priority = "P2"
		}
		caseType := strings.TrimSpace(input.CaseType)
		if caseType == "" {
			caseType = "functional"
		}
		source := strings.TrimSpace(input.Source)
		if source == "" {
			source = domain.TestCaseSourceManual
		}
		fmt.Fprintf(&sql,
			"INSERT INTO test_cases (project_id,module_id,import_feature,import_module,version_id,source_task_id,title,precondition,priority,case_type,remark,status,source,ai_job_id,assignee_id,created_by,updated_by) VALUES (%d,%d,%s,%s,%d,%d,%s,%s,%s,%s,%s,'draft',%s,%d,%d,%d,%d); SET @case_batch_id=LAST_INSERT_ID(); INSERT INTO case_batch_ids VALUES (%d,@case_batch_id);\n",
			projectID, input.ModuleID, sqlString(input.ImportFeature), sqlString(input.ImportModule), input.VersionID, input.SourceTaskID, sqlString(title), sqlString(input.Precondition), sqlString(priority), sqlString(caseType), sqlStringPointer(input.Remark), sqlString(source), input.AIJobID, input.AssigneeID, actor.ID, actor.ID, index,
		)
		sql.WriteString("INSERT INTO test_case_steps (test_case_id,step_order,action,expected_result) VALUES ")
		for i, step := range input.Steps {
			if i > 0 {
				sql.WriteString(",")
			}
			order := step.StepOrder
			if order <= 0 {
				order = i + 1
			}
			fmt.Fprintf(&sql, "(@case_batch_id,%d,%s,%s)", order, sqlString(strings.TrimSpace(step.Action)), sqlString(strings.TrimSpace(step.ExpectedResult)))
		}
		fmt.Fprintf(&sql, "; INSERT INTO activity_logs (project_id,actor_id,target_type,target_id,action,old_value,new_value) VALUES (%d,%d,'test_case',@case_batch_id,'created','',%s);\n", projectID, actor.ID, sqlString(title))
	}
	sql.WriteString("SELECT " + testCaseProjection("t.") + " FROM case_batch_ids i JOIN test_cases t ON t.id=i.id ORDER BY i.seq; COMMIT;")
	return sql.String()
}

func (store *MySQLCLIStore) CreateTestCaseBatch(projectID int64, inputs []CreateTestCaseInput, actor domain.User) ([]domain.TestCase, error) {
	if err := validateTestCaseBatchCreate(projectID, inputs); err != nil {
		return nil, err
	}
	for _, input := range inputs {
		if input.AssigneeID != 0 && !store.canAssignProjectUser(projectID, input.AssigneeID) {
			return nil, ErrUnauthorized
		}
	}
	rows, err := store.queryRows(buildCreateTestCaseBatchSQL(projectID, inputs, actor))
	if err != nil {
		return nil, normalizeMySQLError(err)
	}
	if len(rows) != len(inputs) {
		return nil, ErrInvalidState
	}
	cases := make([]domain.TestCase, 0, len(rows))
	for _, row := range rows {
		cases = append(cases, testCaseFromRow(row))
	}
	return cases, nil
}

func testCaseBatchFromRows(rows []map[string]string, capacity int) ([]domain.TestCase, [][]domain.TestCaseStep) {
	cases := make([]domain.TestCase, 0, capacity)
	steps := make([][]domain.TestCaseStep, 0, capacity)
	for _, row := range rows {
		id := toInt64(row["id"])
		if len(cases) == 0 || cases[len(cases)-1].ID != id {
			cases = append(cases, testCaseFromRow(row))
			steps = append(steps, []domain.TestCaseStep{})
		}
		if toInt64(row["step_id"]) == 0 {
			continue // A library snapshot can have no steps (LEFT JOIN).
		}
		step := domain.TestCaseStep{ID: toInt64(row["step_id"]), TestCaseID: id, StepOrder: int(toInt64(row["step_order"])), Action: row["action"], ExpectedResult: row["expected_result"], CreatedAt: parseTime(row["step_created_at"]), UpdatedAt: parseTime(row["step_updated_at"])}
		steps[len(steps)-1] = append(steps[len(steps)-1], step)
	}
	return cases, steps
}

func caseMovePath(from, destination string) ([]string, error) {
	if destination != "pending_review" && destination != "rejected" && destination != "in_library" {
		return nil, ErrInvalidState
	}
	if from == destination {
		return nil, nil
	}
	path := []string{destination}
	if destination == "in_library" && from != "approved" {
		path = []string{"approved", destination}
	}
	for _, next := range path {
		if err := validateTestCaseTransition(from, next); err != nil {
			return nil, err
		}
		from = next
	}
	return path, nil
}

func validateCaseMoveIDs(ids []int64) error {
	if len(ids) == 0 || len(ids) > 1000 {
		return errors.New("select 1 to 1000 test cases per batch")
	}
	seen := map[int64]bool{}
	for _, id := range ids {
		if id <= 0 || seen[id] {
			return errors.New("invalid or duplicate test case id")
		}
		seen[id] = true
	}
	return nil
}

func (store *MemoryStore) MoveTestCases(projectID int64, ids []int64, destination string, actor domain.User) ([]domain.TestCase, error) {
	if err := validateCaseMoveIDs(ids); err != nil {
		return nil, err
	}
	store.mu.Lock()
	defer store.mu.Unlock()
	if !store.canManageTestCasesLocked(actor, projectID) {
		return nil, ErrUnauthorized
	}
	for _, id := range ids {
		item, ok := store.testCases[id]
		if !ok || item.ProjectID != projectID || !item.VisibleTo(actor.ID) {
			return nil, ErrNotFound
		}
		if _, err := caseMovePath(item.Status, destination); err != nil {
			return nil, err
		}
		if destination == "pending_review" && len(store.listTestCaseStepsLocked(id)) == 0 {
			return nil, ErrInvalidState
		}
	}
	result := make([]domain.TestCase, 0, len(ids))
	for _, id := range ids {
		item := store.testCases[id]
		path, _ := caseMovePath(item.Status, destination)
		for _, next := range path {
			var err error
			item, err = store.reviewTestCaseLocked(id, next, actor)
			if err != nil {
				return nil, err
			}
		}
		result = append(result, item)
	}
	return result, nil
}

func buildCaseMoveSQL(projectID int64, ids []int64, destination string, actor domain.User) string {
	values := make([]string, len(ids))
	for i, id := range ids {
		values[i] = fmt.Sprint(id)
	}
	allowed := []string{}
	for status := range testCaseTransitions {
		if _, err := caseMovePath(status, destination); err == nil {
			allowed = append(allowed, sqlString(status))
		}
	}
	sort.Strings(allowed)
	var sql strings.Builder
	sql.WriteString("CREATE TEMPORARY TABLE case_move_snapshot (id BIGINT PRIMARY KEY, status VARCHAR(32)); START TRANSACTION;\n")
	fmt.Fprintf(&sql, "INSERT INTO case_move_snapshot SELECT id,status FROM test_cases WHERE project_id=%d AND id IN (%s) AND deleted_at IS NULL AND %s ORDER BY id FOR UPDATE;\n", projectID, strings.Join(values, ","), testCaseVisibleSQL("", actor.ID))
	// MySQL temporary tables may only be referenced once per statement.
	fmt.Fprintf(&sql, "SELECT (COUNT(*)=%d AND COALESCE(SUM(status NOT IN (%s)),0)=0) INTO @case_move_ok FROM case_move_snapshot;\n", len(ids), strings.Join(allowed, ","))
	if destination == "pending_review" {
		sql.WriteString("SET @case_move_ok=(@case_move_ok AND NOT EXISTS(SELECT 1 FROM case_move_snapshot m WHERE NOT EXISTS(SELECT 1 FROM test_case_steps s WHERE s.test_case_id=m.id)));\n")
	}
	if destination == "in_library" {
		fmt.Fprintf(&sql, "INSERT INTO activity_logs (project_id,actor_id,target_type,target_id,action,old_value,new_value) SELECT %d,%d,'test_case',id,'reviewed',status,'approved' FROM case_move_snapshot WHERE @case_move_ok AND status NOT IN ('approved','in_library');\n", projectID, actor.ID)
	}
	old := "status"
	if destination == "in_library" {
		old = "'approved'"
	}
	fmt.Fprintf(&sql, "INSERT INTO activity_logs (project_id,actor_id,target_type,target_id,action,old_value,new_value) SELECT %d,%d,'test_case',id,'reviewed',%s,%s FROM case_move_snapshot WHERE @case_move_ok AND status<>%s;\n", projectID, actor.ID, old, sqlString(destination), sqlString(destination))
	fmt.Fprintf(&sql, "UPDATE test_cases t JOIN case_move_snapshot m ON m.id=t.id SET t.status=%s,t.updated_by=%d WHERE @case_move_ok AND t.status<>%s;\n", sqlString(destination), actor.ID, sqlString(destination))
	sql.WriteString("SELECT " + testCaseProjection("t.") + " FROM test_cases t JOIN case_move_snapshot m ON t.id=m.id WHERE @case_move_ok ORDER BY t.id; COMMIT;")
	return sql.String()
}

func (store *MySQLCLIStore) MoveTestCases(projectID int64, ids []int64, destination string, actor domain.User) ([]domain.TestCase, error) {
	if !store.CanManageTestCases(actor, projectID) {
		return nil, ErrUnauthorized
	}
	if err := validateCaseMoveIDs(ids); err != nil {
		return nil, err
	}
	if _, err := caseMovePath(destination, destination); err != nil {
		return nil, err
	}
	rows, err := store.queryRows(buildCaseMoveSQL(projectID, ids, destination, actor))
	if err != nil {
		return nil, normalizeMySQLError(err)
	}
	if len(rows) != len(ids) {
		if destination == "pending_review" && store.hasCasesMissingSteps(projectID, ids) {
			return nil, ErrInvalidState
		}
		return nil, ErrStateTransition
	}
	result := make([]domain.TestCase, 0, len(rows))
	for _, row := range rows {
		result = append(result, testCaseFromRow(row))
	}
	return result, nil
}

func (store *MySQLCLIStore) hasCasesMissingSteps(projectID int64, ids []int64) bool {
	values := make([]string, len(ids))
	for i, id := range ids {
		values[i] = fmt.Sprint(id)
	}
	rows, err := store.queryRows(fmt.Sprintf(
		"SELECT 1 AS missing FROM test_cases t WHERE t.project_id=%d AND t.id IN (%s) AND t.deleted_at IS NULL AND NOT EXISTS(SELECT 1 FROM test_case_steps s WHERE s.test_case_id=t.id) LIMIT 1",
		projectID, strings.Join(values, ","),
	))
	return err == nil && len(rows) > 0
}
