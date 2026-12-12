# ADR-WORKFLOW-PERSISTENCE-0179: Draft payloads live in IndexedDB

Date: 2026-12-12

## Status

Proposed

## Context

Workflow drafts (crash recovery for unsaved edits) were stored entirely in
localStorage, which browsers cap at about 5M UTF-16 characters per origin.
Users with dozens of open, unsaved workflow tabs fill that with drafts alone
(about 10.3 of 10.5 MB, 34 to 58 drafts, 37 to 57 open tabs), so new edits
stop being saved. The retention rules shipped earlier only reclaim closed
drafts that equal their saved file; evicting open or unsaved drafts would lose
work, so the store correctly refuses and the user loses crash recovery for new
edits instead.

The draft store's eviction and save compare-and-swap read payloads
synchronously, and the unload check (ADR-WORKFLOW-PERSISTENCE-0056) must decide
synchronously whether recovery is certain.

## Decision

- Draft payloads move to IndexedDB (`comfy-workflow-drafts`, store
  `payloads`, key `<scope>:<draftKey>`). The draft index and tab pointers stay
  in localStorage.
- An in-memory mirror, hydrated from IndexedDB before workflow restore, serves
  all payload reads synchronously; writes go to the mirror and through to
  IndexedDB. Until hydration and migration finish, draft reads and writes are
  refused (nothing may prune or persist an index against an incomplete mirror).
- The IndexedDB-backed index uses a new key, `Comfy.Workflow.DraftIndex.v3:`.
  A tab still running an older build reads the v2 index against localStorage
  payloads and prunes entries whose payload is missing, so sharing the v2 key
  would let it delete moved drafts.
- Every hydration moves localStorage drafts (v2 payloads and v2 index entries,
  including ones an older tab wrote later) into IndexedDB and the v3 index,
  newest `updatedAt` winning. localStorage keys are removed only after
  IndexedDB committed the payload and the v3 index was written, so each draft
  is always in at least one durable store; a key whose value changed while
  migrating is kept for the next load. If the first migration fails (no v3
  index yet), the session uses the v2 localStorage layout instead.
- Cross-tab: writes and deletes are broadcast on a `BroadcastChannel`; a tab
  applies a received payload unless its own copy is newer.
- A write IndexedDB has not committed yet, or one it refused, is copied to a
  localStorage rescue key (`Comfy.Workflow.Draft.v3:`) on page hide, at the
  unload checkpoint and on failure; the next hydration moves it back. If that
  copy does not fit, the unload checkpoint reports recovery as uncertain.
- The mirror is capped at 64 MiB of payload. Past it a write fails like a
  full localStorage did, so the existing eviction policy and the
  `storage_quota_exhausted` report (now tagged with `draftStorage`) still apply.
- When IndexedDB is missing or fails to open, the v2 localStorage layout is used
  unchanged.

## Alternatives considered

- Compress payloads in localStorage. Rejected: about 2x headroom, and native
  `CompressionStream` is asynchronous, so it costs the same async refactor for a
  smaller gain.
- Evict open or unsaved drafts by age. Rejected: loses user work, the invariant
  the earlier fixes protected.
- Make the draft store asynchronous end to end. Rejected for now: eviction,
  save compare-and-swap and the unload check rely on synchronous reads.
- Store only overflow drafts in IndexedDB under the v2 index. Rejected: older
  tabs would prune those entries (see above).

## Consequences

- Each tab holds the mirrored payloads in memory. The cap bounds this tab's own
  writes; payloads from IndexedDB or other tabs are never dropped (that would
  orphan index entries), so concurrent tabs can overshoot it.
- Cross-tab updates arrive asynchronously instead of through the shared
  localStorage view, so eviction compare-and-swap can briefly see a stale
  payload from another tab. Eviction in IndexedDB mode only runs past the cap.
- An IndexedDB-only session that later falls back to localStorage (IndexedDB
  blocked) does not see the IndexedDB drafts until IndexedDB works again; it
  never deletes them.
- Browser tests read drafts through `browser_tests/fixtures/helpers/draftStorage.ts`,
  which covers both stores.
