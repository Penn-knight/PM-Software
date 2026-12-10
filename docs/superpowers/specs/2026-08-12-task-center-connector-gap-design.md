# Task Center Connector Gap Design

## Scope

Only refine the Task Center child connector geometry. Do not change task hierarchy data, row markup, title editing, blank-space detail opening, colors, line width, or corner radius.

## Visual contract

- Remove the expanded-parent vertical segment inside the parent row.
- Keep the child trunk aligned with the parent title glyph column.
- Keep multi-child continuation inside child rows and stop after the last child.
- End the child elbow 13px before the child title's first visible glyph, matching the parent's arrow-glyph-to-title-glyph spacing.
- Apply option A: extend the child elbow and child-title column 4px to the right by increasing the connector slot from 36px to 40px.
- Preserve `#667085`, `1.6px`, the existing 6px radius, and the 4px layout gap; the visual connector gap is independently modeled as 13px.

## Verification

- The CSS contract must reject any expanded-parent connector pseudo-element.
- It must derive and assert an exact 13px elbow-to-title glyph gap.
- It must reject zero-gap and wrong-gap counterexamples.
- Real UI verification must measure the parent segment as absent and both parent and child visual gaps within 1px of 13px, then recheck title/blank-space click routing.
