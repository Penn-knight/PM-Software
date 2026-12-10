# Task Detail Subtask Navigation Design

## Goal

Make the chevron at the right edge of each subtask row a vertically centered, keyboard-accessible navigation button. Activating it opens that subtask in the existing full task-detail drawer, and a parent-task breadcrumb returns to the previous detail view.

## Scope

- Convert the decorative subtask-row chevron into an interactive button.
- Vertically center the button with the subtask title, due date, and assignee.
- Reuse the complete task-detail experience for the selected subtask: status, title, assignee, dates, task list, priority, description, subtasks, attachments, comments, and followers.
- Show a parent-task breadcrumb only while viewing a task reached from a parent detail drawer.
- Restore the parent detail, scroll position, and focus when the breadcrumb is activated.

This change does not introduce a second drawer, change the task-detail API, or alter subtask editing semantics.

## Interaction Design

### Subtask row button

The existing `task-detail-subtask-chevron` becomes a native `button` with a task ID, an accessible label such as `查看子任务详情：123456`, and the existing chevron glyph. Its hit area remains compact while the row grid uses `align-items: center` so the control is vertically centered.

The button supports pointer activation and native Enter/Space activation. Its focus-visible treatment follows the current task-detail controls.

### Parent to child navigation

When the button is activated:

1. Commit the active task-detail edit session.
2. If the commit fails or becomes stale, remain on the parent detail.
3. Capture the current parent detail object, current body scroll position, and the activating button identity.
4. Load the selected subtask through the existing task-detail endpoint.
5. If the request is still current, push the captured parent entry onto a lightweight navigation stack and render the returned subtask with the existing detail renderer.

The drawer remains open throughout the transition. A failed request leaves the parent detail intact and uses the existing error-reporting path.

### Child detail and breadcrumb

The child detail reuses the full task-detail renderer. Before its title, the body shows a breadcrumb button containing the immediate parent task title and a chevron. Activating the breadcrumb:

1. Commits any active child-detail edit session.
2. Restores the most recent cached parent detail entry without a network round trip.
3. Restores the saved parent body scroll position.
4. Returns focus to the originating subtask-detail button when it is still connected; otherwise it focuses the matching button in the restored markup.

The stack model also supports a child that itself contains subtasks: each deeper navigation pushes another entry, and each breadcrumb returns exactly one level.

Closing the drawer clears the navigation stack and all associated focus/scroll state.

## State and Concurrency

Add a drawer-local navigation stack. Each entry contains only:

- the parent detail payload;
- the parent task ID and title;
- the drawer-body scroll position;
- the originating subtask ID and, when available, the original button reference.

Navigation uses the existing task-detail request token. A response may replace the drawer only when its token is current, the drawer is still open, and the displayed parent task still matches the navigation source. Rapid repeated clicks, closing the drawer, switching projects, or opening another task invalidate the pending transition.

Navigation state is reset when a top-level task is opened from the task table, when the drawer closes, and when project-scoped state is cleared.

## Rendering and Styling

- Render a breadcrumb container only when the navigation stack is non-empty.
- Keep the status control and drawer header actions unchanged.
- Position the breadcrumb above the task title to match the supplied reference.
- Give the subtask chevron button a centered 22 by 22 pixel box, transparent background, no default border, and an existing-theme hover/focus treatment.
- Preserve the current subtask drag handle, inline title editing, due-date editing, assignee editing, and row hover behavior.

## Error Handling

- Edit commit failure: do not navigate.
- Child detail request failure: keep the parent view and navigation stack unchanged; surface the existing request error.
- Breadcrumb commit failure: keep the child view.
- Stale response: ignore it without changing detail state or focus.
- Missing cached origin button: restore the parent view and locate the replacement button by task ID before focusing it.

## Testing

Automated tests will execute production helpers and event handlers to cover:

- semantic button markup, accessible label, task ID, and absence of the old decorative span;
- row/button vertical-centering and focus-visible CSS;
- successful parent-to-child navigation using the existing detail loader;
- complete child detail rendering and parent breadcrumb markup;
- breadcrumb restoration of cached parent detail, scroll position, and focus;
- active-edit commit failure, request failure, stale response, rapid navigation, drawer close, and project reset;
- nested navigation returning one level at a time;
- preservation of existing title, date, assignee, drag, attachment, comment, and close behavior.

Final verification includes the full frontend test suite, JavaScript syntax checking, diff checking, HTTP availability, and visible browser interaction for alignment, mouse/keyboard navigation, breadcrumb return, editing, focus restoration, and console errors.

## Acceptance Criteria

- The highlighted subtask chevron is vertically centered.
- Clicking or keyboard-activating it opens the subtask as a full task detail in the same drawer.
- The child detail displays an immediate-parent breadcrumb matching the reference style.
- Activating the breadcrumb returns to the parent detail and restores context.
- Failed or stale saves/requests never replace a newer detail view.
- Closing or reopening the drawer never leaks an earlier navigation stack.
