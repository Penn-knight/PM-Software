# Task Center Column Resize Guide Amendment

## Goal

Align the Task Center column-resize feedback with the supplied reference.

## Approved visual contract

- During an active drag, show one uninterrupted 2px brand-blue vertical guide from the table header to the bottom of the table area.
- Keep the existing gray double-line resize handle at the header edge.
- Do not show a horizontal cap, endpoint marker, or crossbar at the bottom of the guide.
- Keep the resize interaction, minimum width, scope, and cleanup behavior unchanged.

## Acceptance criteria

- The visible guide is blue and vertical only.
- The guide has no `::after` or other decorative horizontal segment.
- Releasing, cancelling, losing pointer capture, or blurring the window still hides the guide.
