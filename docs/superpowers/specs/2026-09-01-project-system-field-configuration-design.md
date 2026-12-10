# Project System Field Configuration Design

## Summary

Task Center and Defect Management will share a project-scoped system-field configuration capability. Every row in both field-configuration menus will place the visibility control immediately before a new settings control. Authorized users can open an adjacent editor, change selectable-field options, and publish those changes to every relevant task or defect surface.

The feature must preserve stable stored values and existing records while allowing option labels, colors, order, availability, and project-specific additions to evolve. Configuration is shared by all project members and persisted by the backend rather than by one browser.

## Goals

- Move each visibility eye left into a two-control action group and place the settings icon at the far right.
- Show the settings icon on every task and defect field row.
- Open a compact secondary editor matching the supplied reference when an authorized user activates the settings icon.
- Let system administrators, project owners, and project administrators configure system fields.
- Rename the existing `product` project role label to “项目管理员” while retaining the stored role code for compatibility.
- Allow selectable system fields to add, rename, recolor, reorder, deactivate, and remove options.
- Apply saved configuration consistently to create/edit forms, tables, detail panels, filters, grouping, tags, and reports.
- Preserve historical values and safe workflow behavior.

## Non-goals

- Replacing stable task or defect record identifiers with display labels.
- Making scalar system fields such as number, title, date, or person fields dynamically change data type.
- Redesigning the complete field-configuration menu, custom-field library, or table drag-order behavior.
- Granting configuration permission to developer, tester, observer, or guest roles.
- Physically deleting an option while existing task or defect records still reference it.

## Roles and Authorization

The existing project role code `product` remains unchanged in persisted data and API payloads. Its user-facing label changes from “产品人员” or “产品/需求” to “项目管理员” wherever the role is presented.

The backend is authoritative for mutation permission. A user may modify project system-field configuration when any of the following is true:

- `user.company_role == "admin"`;
- the user is an active project member with role `owner`;
- the user is an active project member with role `product`, displayed as “项目管理员”.

All project members who can view the project may read its field configuration. The frontend derives a `canManageProjectFieldConfiguration` flag for presentation only; the backend repeats the complete permission check for every mutation.

Unauthorized users still see the settings control in a disabled state so the row geometry remains stable. The control exposes the tooltip and accessible description “仅系统管理员、项目负责人或项目管理员可配置”.

## Field Row Interaction

Each rendered task or defect field row uses this order:

1. drag handle;
2. field label;
3. visibility button;
4. settings button.

The label consumes remaining space. The visibility and settings controls form a trailing action group with two 24 by 24 pixel hit targets and a small fixed gap. This moves the current eye approximately one control-width to the left and keeps the settings icon aligned at the far right.

The settings icon follows the supplied hexagonal-outline reference and has an accessible label such as “配置字段：优先级”. Activating it must not toggle visibility or start a drag operation.

## Editor Placement and Behavior

On desktop, activating settings opens a secondary panel approximately 360 pixels wide adjacent to the field-configuration menu. Because the toolbar is normally close to the right viewport edge, the panel prefers the left side of the menu and flips or clamps when necessary. On narrow screens, it becomes a fixed safe-area panel within 8 pixels of the viewport edges.

Opening the editor closes any custom-field library submenu but keeps enough field-menu context to restore focus. Escape, the close control, a successful save, or an outside click closes the editor and returns focus to the settings button that opened it. Unsaved changes require confirmation before an outside close.

The editor contains:

- field name;
- field type;
- an explanatory note for selectable fields;
- an ordered option list;
- add-option action;
- cancel and save actions;
- inline validation or request errors.

For system fields, name and type are read-only. For scalar fields, the option section and add action are absent. For selectable fields, each option row exposes a drag handle, color swatch, label, edit affordance, and delete/deactivate affordance. Custom fields reuse the same panel presentation while preserving their existing server-backed editing behavior and editable name/type rules.

## Project Field Configuration Model

The backend stores one versioned configuration document for each tuple of:

- `project_id`;
- `target`: `task` or `bug`;
- `field_key`.

A configuration document contains:

```text
project_id
target
field_key
field_type
version
options[]
updated_by
created_at
updated_at
```

Each option contains:

```text
id              stable stored value
label           mutable display label
color           validated presentation color token
position        integer ordering value
active          offered for new selections when true
semantic        workflow category when required
built_in        whether supplied by the system default registry
```

The MySQL schema adds a project field-configuration table through the repository’s migration mechanism. The memory store implements the same model and copy-on-read behavior so tests and production stores have matching semantics.

If a project has no saved configuration, the API materializes the existing application defaults. Default registries remain the compatibility fallback for loading errors and older deployments.

## Option Identity and Deletion

Display labels are never stored as record identity. Existing canonical values such as task priorities `P0` through `P4` and defect priorities `P0` through `P3` become stable option IDs. Newly added options receive server-generated, target-and-field-scoped stable IDs.

Changing a label, color, or position therefore does not rewrite task or defect records.

Deletion follows these rules:

- an unused custom option may be physically removed;
- an option referenced by any current or historical record is changed to `active: false`;
- an inactive referenced option remains resolvable for display, filters that include historical values, exports, and audit logs;
- the last active option of a required selectable field cannot be removed or deactivated;
- protected built-in workflow anchors may be renamed, recolored, reordered, or deactivated when another valid semantic option remains, but are not physically deleted.

## Workflow Semantics

Fields without workflow behavior need no semantic metadata. Status-like fields do.

Existing built-in status options retain their current transition semantics. A newly added status option defaults to the `in_progress` semantic category. This keeps it non-terminal and avoids accidentally completing or cancelling records. Completion timestamps and terminal-state checks use the option semantic category rather than the display label.

The initial editor does not add a separate workflow designer. This keeps the requested panel aligned with the supplied reference while preserving safe defaults. A future workflow feature can expose semantic transitions without changing option identity.

## API Contract

The project endpoint exposes the resolved task and defect field documents needed by the current page:

```text
GET /api/v1/projects/{projectId}/field-configurations
```

The item endpoint atomically replaces the editable portion of one configuration:

```text
PATCH /api/v1/projects/{projectId}/field-configurations/{target}/{fieldKey}
```

The PATCH request contains the expected version and complete ordered option list. The server validates:

- project access and management permission;
- known target, field key, and field type;
- unique stable IDs and labels within the field;
- option count and label length limits;
- allowed color tokens;
- deletion/deactivation rules;
- required workflow semantics;
- optimistic concurrency version.

A stale version returns a conflict response with the current canonical document. Forbidden mutations return 403. Validation errors return a field-specific 400 response. Successful mutation returns the incremented canonical document.

## Frontend Data Flow

Project context loading fetches field configuration alongside existing custom-field definitions. Request ownership uses the active project ID and project-context revision so a late response from project A cannot overwrite project B.

The frontend normalizes server documents into one field-option registry. All selectable-field consumers resolve values through that registry:

- task and defect create forms;
- task and defect edit forms;
- table inline editors;
- task and defect detail editors;
- filter and grouping menus;
- badges, labels, and colors;
- export/report labels rendered by the frontend.

The registry always resolves inactive historical values but excludes them from new-choice lists unless the record already owns that value.

Saving keeps the draft panel open and disabled while the request is pending. Only a current successful response replaces the registry, rerenders affected surfaces, closes the editor, and restores focus. A failure leaves the draft intact and shows the returned error. A conflict offers the current server version for reload rather than silently overwriting it.

## Backward Compatibility

- Existing task, defect, filter, export, and audit values remain valid because stable IDs do not change.
- Existing projects require no eager data migration; default configuration is resolved when no record exists.
- The `product` role code remains valid and only its visible label and field-configuration permission change.
- Custom-field definitions continue using their current API and storage. The new editor delegates custom-field saves to that existing flow.
- If the new configuration API is unavailable, the page uses built-in defaults and disables configuration mutation instead of blocking task or defect access.

## Accessibility

- Both trailing controls are native buttons with unique accessible labels.
- The settings button exposes disabled state and its permission explanation.
- The editor is a labelled dialog or adjacent dialog panel with deterministic focus entry, Escape handling, focus trapping when modal at narrow widths, and focus restoration.
- Drag ordering has equivalent keyboard move controls or move-up/move-down commands.
- Color is never the only option identifier; every swatch is paired with a text label.
- Pending saves expose `aria-busy`, and validation/request errors use an announced alert region.

## Testing Strategy

Backend tests cover:

- read access and the administrator/owner/product mutation matrix;
- developer, tester, observer, guest, outsider, and stale-project rejection;
- default materialization, add, rename, recolor, reorder, deactivate, delete, and version conflicts;
- referenced-option soft deletion and historical resolution;
- task and defect isolation and cross-project isolation;
- workflow semantics and last-active-option protection;
- equivalent memory and MySQL store behavior;
- OpenAPI route and schema coverage.

Frontend tests cover:

- the row order `label → visibility → settings` for every task and defect field;
- disabled settings controls and permission messaging;
- panel placement, responsive containment, outside click, Escape, and focus restoration;
- editor rendering for scalar, selectable, system, and custom fields;
- stale project responses, pending saves, conflicts, and failed-save draft preservation;
- every option consumer reading from the shared registry;
- inactive historical values remaining visible but unavailable for new selections;
- the global role label change from “产品人员” to “项目管理员”.

Manual browser verification uses both an authorized and unauthorized account at desktop and narrow viewport widths, covering the exact eye/settings alignment shown in the references and a priority editor populated with colored options.

## Acceptance Criteria

- Every Task Center and Defect Management field row places the eye before a rightmost settings icon.
- Authorized roles can open, edit, and save project field settings; unauthorized roles cannot mutate them.
- The panel visually follows the supplied field-name, field-type, option-list, and add-option reference.
- Saved option changes appear everywhere the field is rendered or selected without a page refresh.
- Existing records keep their historical option meaning after rename, deactivation, or deletion attempts.
- Project switches, concurrent edits, failed requests, and unauthorized requests cannot corrupt visible or persisted configuration.
- Existing custom-field creation/editing, field visibility, drag ordering, and task/defect workflows continue to work.
