# ADR-AGENT-ATTACHMENTS-composer-attachment-intake-rules: Composer Attachment Intake Rules

Date: 2026-12-05

## Status

Accepted

## Context

Files reach the agent composer by drag-and-drop, paste, the + menu, and asset-card drags. Browsers deliver these inconsistently. The rules below were comments in the agent panel and message tests. They were moved here when the repository adopted a no-comments policy.

## Decision

**Claim files by name, not MIME type.** Browsers often send glb, md, wav, and m4a drops with an empty or generic type, so `attachableFiles` must accept a file whose type is empty.

**Cancel `dragover` for file drags.** If the panel does not cancel `dragover`, the browser fires no `drop`.

**Asset-card drags carry a URI, not a File.** `MediaAssetCard` sets asset-info and `text/uri-list` on the transfer. The panel claims the drag and fetches the URI. For a non-first batch output, the attachment `ref` is the bare output filename (the content hash is left out on purpose), and the `previewUrl` captured at drop time is preferred over building a `/view?…&type=input` URL, which would not resolve to that output.

**Mixed clipboards keep both parts.** A spreadsheet or document copy puts a bitmap next to the text. The composer keeps the attachment and the text.

**Rejected files are the user's to fix.** A size or type rejection shows a toast with the configured server limit. It never raises the agent-failure overlay, which tells the user the agent broke.

**One input-asset refresh per dropped batch.** Overlapping refreshes coalesce into the in-flight query without a trailing run, so an asset committed mid-refresh would be dropped.

**Rehydrated assets are labelled by their persisted kind.** A library asset can be named by a bare content hash with no extension. Labels and previews use the media kind the server resolved, not the file name.

## Consequences

Intake code must not rely on `DataTransfer` MIME types or on `File` objects being present.
