# Bug Detail Media Attachments

## Goal

Turn the defect-detail attachment area into a compact media gallery that accepts images and videos, renders thumbnails only, and opens an accessible image/video preview when selected.

## Implementation

1. Detect media type from `content_type` with a filename-extension fallback.
2. Restrict the defect-detail chooser to `image/*,video/*` while preserving the existing multipart upload endpoint, retries, deletion permissions, and legacy file compatibility.
3. Render media attachments as fixed thumbnail buttons and hydrate them through the authenticated attachment download endpoint.
4. Add a persistent lightbox inside the defect drawer. Images use an `<img>` preview; videos use a controlled `<video>` player.
5. Reuse and revoke object URLs per drawer session, close the preview on its close button, backdrop click, Escape, or drawer close.
6. Add focused rendering, behavior, style, and cache-version tests, then run the existing frontend regression suite.

