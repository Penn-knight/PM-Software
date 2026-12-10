# Task Center Task-Title Column Lock Design

## Problem

Task Center uses a 100%-wide fixed-layout table. When a resizable field such as Assignee receives an explicit larger width, the browser redistributes the remaining width across columns without explicit widths. The Task Title column is one of those columns, so it becomes narrower even though it has no resize handle.

## Design

- Set the Task Title header to an explicit fixed width of 118px, its current default rendered width.
- Do not render a resize handle for Task Title.
- Keep every visible dynamic task field resizable with the existing pointer interaction and per-field width map.
- Keep the table width at 100%; increasing a dynamic field may redistribute width among the other resizable fields, but must not change Task Title.

## Acceptance criteria

- Task Title has no resize control and remains 118px after any dynamic field is resized.
- Assignee, Start Time, Due Time, Subtask Progress, Task List, and Creator retain their existing resize controls.
- The change applies only to Task Center.
