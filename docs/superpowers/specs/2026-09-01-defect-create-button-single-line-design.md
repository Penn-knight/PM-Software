# Defect Create Button Single-Line Design

## Goal

Keep the Defect Management “+ 新建缺陷” split action on one line while preserving its approved 132px total width and 28px height.

## Root Cause

The split wrapper is 132px wide and the menu toggle occupies 30px, leaving 102px for the primary action. Its existing 16px horizontal padding leaves too little content width for the label under the current Chinese font metrics, and the button does not explicitly prevent wrapping.

## Design

Apply a defect-list-scoped override to the primary half only:

- keep the split wrapper at 132px × 28px;
- keep the menu toggle at 30px × 28px;
- reduce the primary action's horizontal padding from 16px to 12px;
- set `white-space: nowrap` on the primary action;
- preserve its flex behavior, colors, typography, radii, divider, hover state, menu behavior, and accessibility markup.

The override must remain under `.defect-list-actions > .defect-create-actions` so Task Center and global buttons are unaffected.

## Testing

Extend the existing `bug list exposes the requested new-defect split control` regression test to require `padding: 0 12px` and `white-space: nowrap` on the scoped primary selector. Verify the test fails before the CSS change and passes afterward. Re-run the paired Task Center toolbar test and compare the complete UI suite against the existing 600-test baseline.
