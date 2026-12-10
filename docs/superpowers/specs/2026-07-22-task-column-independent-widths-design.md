# Task Center Independent Column Widths Design

## Requirement

In Task Center, changing one resizable field's width must not change the width of Task Title or any other field. Task Title remains fixed and has no resize control.

## Root cause

The table is 100% wide with fixed layout. Giving one header a larger width makes the browser redistribute the remaining container width among the other headers.

## Design

- Keep Task Title fixed at 118px.
- When a resize starts, snapshot the rendered widths of every visible dynamic field into `taskFieldColumnWidths` if it has no saved width.
- Render every dynamic header with its saved width, not only the field that was most recently dragged.
- After a drag, set the task table's width to the sum of the fixed title width and all visible dynamic field widths. The existing `.table-wrap` horizontal overflow carries any excess width.
- Place each resizable field's drag control on its right edge. This makes the control resize the field it belongs to; subsequent columns move horizontally but retain their widths.

## Acceptance criteria

- Dragging Assignee from 118px to 158px leaves Task Title and every other visible field at 118px.
- Each visible non-title field can be changed independently.
- When the sum of widths exceeds the viewport, the table scrolls horizontally rather than compressing a column.
- Field visibility and ordering rerenders preserve saved widths for visible fields.
