# AI Sidebar and History Alignment Design

## Goal

Make the AI use-case generation page follow the existing flat project-management layout without changing its data flow or controls.

## Requirements

1. The module input and version control in the AI sidebar must have identical rendered width and height whether the version control is an input or a select.
2. The task-history heading must connect directly to the table header, with no inherited panel gap.
3. The AI page content frame must use the same 12px top and side spacing as Project Management.

## Design

Only `styles-ui-system.css` needs runtime behavior changes. The AI sidebar child controls will use the same `border-box` sizing and 34px fixed height. The AI history panel will reuse the Project Management flat-panel rules: zero panel padding, a zero bottom margin on its heading, and a borderless table wrapper. The AI content area will use 12px padding on all sides.

`frontend/tests/ui-design-system.test.mjs` will lock in those selectors and declarations. No HTML structure, API call, task-history data, or other view styles will change.

## Scope Review

The three reported differences are all CSS inheritance issues in one view. No new component, data model, or interaction is required.
