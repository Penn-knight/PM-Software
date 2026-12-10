# Task Center Custom Field Modal Design

## Goal

When a user selects a basic field from Task Center's existing `添加自定义字段` library, open the referenced `添加自定义字段` modal instead of changing the task table immediately.

## Scope

- Keep the existing two-panel field configuration menu and its viewport positioning.
- Make each Basic Field library row interactive. Selecting a row opens a centered modal with the chosen field type preselected.
- The modal has `新建字段` and `已创建字段` tabs. `新建字段` contains the title input, type selector, selectable-field options, cancel action, and disabled-until-valid create action shown in the reference.
- Selecting a single-select or multi-select type shows two editable options, add/remove controls, and the same compact drag-handle visual treatment as the reference.
- The modal closes through its close icon, Cancel, Escape, or the backdrop. Closing restores focus to the visible field-configuration trigger and does not change the task table or existing field configuration order.
- This request does not create backend fields or add table columns. The Create button remains a local form interaction until field persistence is separately specified.

## Interaction Design

1. The user opens `字段配置`, then opens `添加自定义字段`.
2. The two-panel library remains visible. Basic Field rows are buttons with a `data-task-custom-field-type` value.
3. Selecting a basic type closes the popover panels and opens the modal with that type selected. The default title is empty, so `创建字段` is disabled.
4. The title enables creation only after non-whitespace text is entered. Type changes update whether option editing is visible.
5. `已创建字段` is an accessible tab placeholder for the next persistence feature; it does not alter the table in this change.

## Accessibility and Responsive Behavior

- Use `role="dialog"`, `aria-modal="true"`, a labelled heading, real tab buttons with `aria-selected`, labelled form controls, and `aria-live` feedback for the option editor.
- Focus moves into the title input on open and returns to the visible field-configuration trigger on close.
- At narrow widths the modal preserves page gutters, switches its title/type fields to one column, and keeps footer actions visible.

## Verification

- Add a focused static/UI contract test before implementation and observe it fail.
- Verify the new modal structure, basic-field trigger, dialog-close behavior, type-dependent options, and styles.
- Run the focused test, the full frontend test suite, JavaScript syntax validation, and a scoped `git diff --check`.
