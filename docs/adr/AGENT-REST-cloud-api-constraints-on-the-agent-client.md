# ADR-AGENT-REST-cloud-api-constraints-on-the-agent-client: Cloud API Constraints on the Agent Client

Date: 2026-12-05

## Status

Accepted

## Context

Several agent REST client behaviors follow from how the Cloud and ComfyUI servers work. They were comments in `agentRestClient.test.ts`. They were moved here when the repository adopted a no-comments policy.

## Decision

**Workflow listings are complete only when proven.** Cloud has no snapshot and no stable sort, so a workflow created or deleted during a paged walk shifts later rows. A listing claims `complete` only when the walk reached a page that said so and could not have skipped a row. Callers treat `complete` as proof that a workflow is gone or a name is unique. Auth or parse failures on any page fail the whole listing.

**`getCloudWorkflow` tells drafts from deletions.** Cloud's `GetByID` excludes soft-deleted rows but, unlike `List`, keeps version-less drafts, which read `latest_version: 0`.

**Agent runs are submitted as this tab's socket.** ComfyUI sends a prompt's execution events only to the socket that submitted it. The turn POST carries `api.clientId`, so progress and outputs reach this canvas.

## Consequences

Code that infers absence from a listing must check `complete`. Any new agent-started run must carry the tab's socket id.
