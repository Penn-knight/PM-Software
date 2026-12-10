# Task Title Hover and Inline Edit Design

## Goal

Make task-title interaction match the supplied references: hovering the title shows a quiet grey framed preview; clicking the title turns the full title cell into a blue-framed text input; Enter or clicking blank space in that cell saves the title.

## Behaviour

- In the normal state, only the title text is the edit trigger. The remaining title-cell area still opens the task detail drawer.
- Hovering or keyboard-focusing the title shows the compact light-grey preview border shown in reference image 1. It does not edit or open detail.
- Clicking title text enters edit mode, focuses the full-width input, and selects its current value. The green confirmation button is removed.
- During edit mode, Enter saves unless an IME composition is in progress; Escape cancels. Clicking the title cell outside the input saves. An empty title stays focused and is not submitted.
- Saving calls the existing title-only PATCH endpoint, so no non-title task fields are overwritten.

## Verification

- Regression assertions cover hover styling, no green confirmation control, full-width editor, Enter/IME handling, and blank-cell save routing.
- Run the complete frontend regression suite and inspect syntax after the change.
