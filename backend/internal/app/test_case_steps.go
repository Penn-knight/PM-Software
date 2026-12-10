package app

import (
	"strconv"

	"project-management-system/backend/internal/domain"
)

// Older stores can keep their single-case reader; MySQL loads the displayed
// cases in one query after the handler has checked project access.
func (app *App) testCaseStepsForList(projectID int64, testCases []domain.TestCase) map[string][]domain.TestCaseStep {
	result := make(map[string][]domain.TestCaseStep, len(testCases))
	if len(testCases) == 0 {
		return result
	}
	if batch, ok := app.store.(interface {
		ListTestCaseStepsBatch(int64, []int64) map[int64][]domain.TestCaseStep
	}); ok {
		ids := make([]int64, 0, len(testCases))
		for _, testCase := range testCases {
			ids = append(ids, testCase.ID)
		}
		steps := batch.ListTestCaseStepsBatch(projectID, ids)
		for _, testCase := range testCases {
			result[strconv.FormatInt(testCase.ID, 10)] = steps[testCase.ID]
		}
		return result
	}
	for _, testCase := range testCases {
		result[strconv.FormatInt(testCase.ID, 10)] = app.store.ListTestCaseSteps(testCase.ID)
	}
	return result
}
