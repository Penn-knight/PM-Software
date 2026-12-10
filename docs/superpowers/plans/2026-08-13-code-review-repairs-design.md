# Code review repairs design

## Scope

Repair the four reviewed regressions without refactoring unrelated application code:

1. Stop notification-settings rendering from referencing work-log state.
2. Put the work-log reminder locator on real work-log rows.
3. Carry the owning project through reminder delivery and switch project context before navigation.
4. Open the task detail drawer for task reminders and fail navigation when a target is unavailable.
5. Ignore generated caches, logs, and binaries without staging or committing the current workspace.

## Design

The backend reminder claim projection exposes `project_id` for tasks, project versions, and work logs. The HTTP card passes that value through unchanged. The frontend requires a valid project and entity ID, switches to that project, verifies the resulting request context, and only then navigates to the entity. A task reminder loads the exact task and opens the existing detail drawer; version and work-log reminders select the owning view and focus the rendered row.

Regression tests execute the existing renderer and navigation function bodies, assert the memory and MySQL reminder projections, and assert the HTTP contract. Browser verification covers initialization and console errors. Repository cleanup is limited to `.gitignore`; existing untracked source remains untouched.

