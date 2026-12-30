package app

import (
	"strconv"

	"project-management-system/backend/internal/domain"
)

// Filter before selecting steps or applying search and export filters.
func (app *App) visibleTestCases(projectID, userID int64) []domain.TestCase {
	if reader, ok := app.store.(interface {
		ListVisibleTestCases(int64, int64) []domain.TestCase
	}); ok {
		return reader.ListVisibleTestCases(projectID, userID)
	}
	return visibleCases(app.store.ListTestCases(projectID), userID)
}

func visibleCases(items []domain.TestCase, userID int64) []domain.TestCase {
	result := make([]domain.TestCase, 0, len(items))
	for _, item := range items {
		if item.VisibleTo(userID) {
			result = append(result, item)
		}
	}
	return result
}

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
