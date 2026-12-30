package domain

// PrivateGeneration also covers older AI rows without a job ID. A draft can
// be discarded directly, so deprecation must never publish its contents.
func (c TestCase) PrivateGeneration() bool {
	return (c.Source == TestCaseSourceAI || c.AIJobID > 0) &&
		(c.Status == TestCaseStatusDraft || c.Status == TestCaseStatusDeprecated)
}

// VisibleTo is an additional check within an already authorized project.
func (c TestCase) VisibleTo(userID int64) bool {
	return !c.PrivateGeneration() || (userID > 0 && c.CreatedBy == userID)
}
