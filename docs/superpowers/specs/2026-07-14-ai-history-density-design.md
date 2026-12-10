# AI History Density Design

## Goal

Center the sidebar generate action and reduce the AI task-history top spacing by at least one third without affecting other pages.

## Design

The sidebar button is currently shifted by a fixed left margin. It will keep its existing width but use automatic inline margins plus explicit flex centering, so both the button and its label are centered in the available work-child area.

The AI content frame and history heading currently contribute 12px and 16px above the history title. The AI-only content top padding will be 8px, and the AI-only history heading will use 8px vertical padding with a 40px minimum height. The title start therefore drops from 28px to 16px, a 43% reduction. Horizontal padding, data, and other views remain unchanged.

## Verification

Static UI tests will require the centered button declarations and the AI-only 8px/40px density rules before the stylesheet is changed.
