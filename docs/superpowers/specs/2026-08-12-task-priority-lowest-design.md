# Task Priority Lowest Design

## Goal

Add a fifth task priority, `P4`, displayed as `最低`, after the existing `P3` (`低`) option.

## Scope

- Extend task priority only. Bug and test-case priority options remain `P0` through `P3`.
- Show `P4 / 最低` in every task priority surface that reuses the shared task priority option list:
  - Task Center table and inline editor.
  - Task creation controls.
  - Task detail display and picker.
  - Task priority activity descriptions.
- Accept and preserve `P4` through both memory and MySQL task storage paths.
- Add `P4` to the task priority API schema without changing bug or test-case schemas.

## Visual Design

- Label: `最低`.
- Tone class: `priority-p4`.
- Background: `#DDF7E7` (light green).
- Text: existing dark task-priority text color, preserving readable contrast.
- Size, padding, radius, hover, selection check, and menu layout remain identical to the existing priorities.

## Ordering and Defaults

- Order: `紧急`, `高`, `中`, `低`, `最低`.
- Existing default remains `P2 / 中`.
- Existing stored values remain unchanged.

## Verification

- Executable frontend tests must verify the five-option ordering, `P4` rendering in table/detail pickers, and the light-green style in every task priority badge variant.
- Backend tests must create and update a task with `P4`, then confirm it is returned unchanged.
- OpenAPI tests or source assertions must distinguish the task enum (`P0`–`P4`) from unchanged bug/test-case enums (`P0`–`P3`).
- Real UI verification must open the priority menu, confirm `最低` is last with the light-green background, select it, verify persistence, and restore the original priority afterward.
