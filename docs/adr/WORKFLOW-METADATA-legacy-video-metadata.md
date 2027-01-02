# ADR-WORKFLOW-METADATA-legacy-video-metadata: Legacy Video Metadata

Date: 2026-12-05

## Status

Accepted

## Context

Workflow extraction from video files supports older VideoHelperSuite output. These records were moved out of code comments when the repository adopted a no-comments policy.

## Decision

Files without a `keys` box can still carry classic `ilst` items such as `©cmt`. VideoHelperSuite before January 2026 stored the whole metadata dict as one JSON `comment`, with `prompt` itself a JSON string; it is used only when the file has no own workflow/prompt keys.

## Consequences

Older videos keep loading their workflows.
