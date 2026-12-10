# Project field names and version linkage

User-authorized outcome: link the existing custom version options to the defect system version, preserve existing data, and prevent duplicate field names within a project.

1. Add server validation for custom-field create/rename against active project custom fields and reserved system names. Normalize surrounding whitespace and case. Enforce checks within the existing project mutation lock/transaction. Permit an unchanged legacy reserved name so existing linked options remain editable. Test duplicate create, rename, separate projects, and legacy updates.
2. Present existing legacy custom `版本` options through the system defect version entry, sharing the same editor and hiding its duplicate bug column/menu entry. Do not delete the underlying custom definition or its saved values. Use project versions as the persisted IDs for subsequent system-version selections.
3. Validate field creation and rename in the UI against both system and custom names; retain entered values with a visible error. Allow the unchanged name of the legacy version definition.
4. Add regression coverage for option linkage, single visible field entry, project isolation, editor routing, and name validation; run related frontend and backend checks. Verify the running local service receives the change where available.

Preserve unrelated working-tree changes. No bulk deletion, no overwriting existing version selections, no auto-assignment of an option to a defect that has none.
