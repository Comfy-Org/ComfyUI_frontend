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
  including ones an older tab wrote later) into IndexedDB and the v3 index.
  Each legacy entry takes the v3 slot that already holds its path, else a free
  slot, so a slot another path kept through a rename is never overwritten. The
  merged v3 index is written first, then each payload. localStorage keys are
  removed only after IndexedDB committed the payload, so each draft is always
  in at least one durable store; a key whose value changed while migrating
  (an older tab wrote it) is kept for the next load. If the first migration
  fails (no v3 index yet), nothing is removed, the v3 index and payloads it
  staged are undone (only where no other tab changed them since and the
  legacy source is still in localStorage, so a copy another tab's migration
  adopted is never deleted), and the
  session uses the v2 localStorage layout, so a draft deleted in that session
  does not come back on the next load. A later payload-write failure keeps
  the legacy keys and serves their content from the mirror after publishing
  its v3 index. If that index publication fails, legacy-only drafts remain
  unavailable in this session and are retried on the next load.
- IndexedDB writes are compare-and-set in one transaction: a put keeps the
  stored record when it is newer (`updatedAt`), and a delete carries the
  version it deletes and removes only that version or older. So a delayed
  migration import or an old delete never replaces a newer recreation.
- Cross-tab: puts, versioned deletes and clears are broadcast on a
  `BroadcastChannel`. A tab applies a put unless it knows a newer copy or a
  delete of that version, and a delete only to that version or older.
  Messages that arrive while hydrating are replayed after the snapshot under
  the same rules. Sign-out publishes a new opaque persistence generation in
  localStorage before removing recovery copies or awaiting IndexedDB. Payloads,
  copied payloads and broadcasts retain their originating generation. Pending
  writes, recovery replay and hydration discard work from an obsolete
  generation. IndexedDB cleanup removes obsolete-generation records rather than
  comparing workflow timestamps, which may be ahead of the browser clock.
  Genuine saves from the current generation survive delayed cleanup regardless
  of their timestamps. Sign-out waits for cleanup and warns when the browser
  refuses generation publication or durable deletion.
- Migrations run under a Web Lock (`comfy-workflow-drafts-migration`), so two
  tabs never migrate and undo at once. A browser without Web Locks keeps the
  localStorage layout instead of starting a first migration (an unlocked
  failed migration could undo a draft another tab had just adopted).
  Web Locks require a secure context. Self-hosted HTTP over a LAN therefore
  keeps the existing localStorage capacity limit until served over HTTPS.
  This capability fallback does not emit the IndexedDB-open failure warning:
  that warning measures refused or failed database access, not migration
  eligibility. An existing v3 index remains usable without Web Locks.
- A payload write reaches IndexedDB and other tabs only at the end of the
  current task. A save whose index write fails (same task) rolls back before
  that, so the refused content is never stored, broadcast or rescued.
- In IndexedDB mode the mirror is not an authoritative snapshot of other tabs'
  writes, so reads never prune: an index entry whose payload has not arrived,
  or a payload whose entry has not been written, is kept. Hydration removes
  payloads with no index entry once they are older than one hour. Index
  entries are never pruned: another tab can recover a payload (rescue replay)
  after this tab saw it absent, and nothing orders that recovery against an
  index write. An orphan entry costs a few hundred bytes and reads as no
  draft.
- A write IndexedDB has not committed yet, or one it refused, stays this tab's
  obligation until its own write settles (another tab's broadcast does not
  prove durability). Another tab's put stays rescue-eligible here too until
  that tab broadcasts that its write settled (matched by writer, since two
  tabs can save the same draft in the same millisecond). The newest of these
  is copied to localStorage on page hide, at the unload checkpoint, and on
  failure. Each changed copy gets its own immutable per-tab generation,
  including changes with equal timestamps. A tab replaying an older copy
  therefore cannot delete different content written in between. A committed
  write retires equal-time rescue copies only when their content matches.
  Recovery orders equal-time copies from the same tab by generation, so an
  interrupted replacement cannot restore its older copy. When local and remote
  obligations tie, the unload checkpoint secures the accepted mirror content.
  The next hydration moves the newest copy back; if that write fails, the
  newest copy is served and kept. If a
  copy does not fit, the unload checkpoint reports recovery as uncertain.
- The mirror is capped at 64 MiB of payload. Past it a write fails like a
  full localStorage did and is reported as `storage_quota_exhausted` (tagged
  with `draftStorage`). Ordinary persistence then attempts one asynchronous
  reclamation pass and retries the live workflow once. A candidate must be
  closed according to the available open-path state, unprotected, and identical
  to its loaded saved file. Its exact payload is checked and deleted in one
  IndexedDB transaction. Local and remote recovery obligations prevent
  reclamation. A committed deletion drops only the matching mirror payload
  and broadcasts an exact conditional deletion, so different peer content
  survives even when timestamps tie or clocks move backward. The shared index
  entry stays intact. A scope, auth, workflow, or index change cancels retry.
  The available open-path state is not a union of every browser tab's session
  pointers. This preserves the earlier policy's known-open protection; it does
  not establish a new global tab-membership protocol.
- When IndexedDB is missing or fails to open, payloads use localStorage. After
  a sign-out, their keys include the persistence generation so deleting an old
  copy cannot delete a concurrent new save at the same draft path. Hydration
  migrates that generation's fallback payloads when IndexedDB is available.
- (2026-12-16, after first production builds) A localStorage that is already
  full cannot take the new index. A scope whose index write hits quota then
  makes room, only under the migration lock, in this order:
  1. Copy each legacy payload into its planned IndexedDB slot, only where the
     slot is empty or already holds the same version; a slot holding anything
     else is left alone and its legacy key is never freed. Copies are not put
     in the mirror or broadcast yet.
  2. In one synchronous step with no await: stop if the legacy index changed
     or its v3 index changed; free only legacy keys whose value is unchanged
     and which localStorage accepts rewriting in place, largest first, retrying
     the index write after each; on success the scope continues as a normal
     migration (mirror, broadcast, legacy keys removed after commit).
  3. If the index still does not fit, put every freed key back in the same
     step and undo the copies.
     Between awaits a localStorage reader (this build's fallback or an older
     frontend) therefore always sees either every legacy payload or the published
     v3 index. A scope blocked by quota is retried once after a later scope
     freed room, so workspace order does not decide the outcome. If a scope
     fails the first migration, rollback runs in one synchronous step. A freed
     draft counts as still listed only when its legacy entry has the same
     workflow path (an older tab can reuse the key for a colliding path). A
     scope with a freed draft that is no longer listed (an older tab pruned or
     replaced it) keeps a v3 index that lists only those drafts, with their
     IndexedDB copies; its other drafts go back to the legacy layout, so a
     draft deleted in the fallback session stays deleted after reload. Every
     other scope returns to its previous index or removes the new index if
     it had none. Rollback then restores the remaining freed keys all-or-none.
     If localStorage refuses a write, rollback removes the keys it just restored.
     Each affected scope publishes a v3 index listing only the slots it already
     kept plus the slots it could not restore. A freed slot whose legacy payload
     is readable again (an older tab saved it back) is not listed, and its
     IndexedDB copy is undone. This keeps a pruned draft visible
     when its sibling cannot be restored, without bringing back drafts deleted
     during fallback. The listed drafts keep their IndexedDB copies. Copies are
     undone only for drafts that returned to the legacy layout, so every draft
     stays listed by a durable index. Any later page load can make room the same
     way, including for a scope whose narrowed v3 index rollback kept, so its
     other drafts migrate once their backend writes succeed. Local storage failures report as
     `workflow_draft_localstorage_write_failed`, with their own
     once-per-page-session budget: a session with both storage failure classes can
     emit one additional report.
- (2026-12-15) The browser can close a connection (another tab deleting the
  database, storage pressure, a backgrounded mobile page). The backend reopens
  it on the next operation instead of sending every later save to a
  localStorage rescue copy. A transaction error the browser reports as `null`
  is replaced by a named `DOMException`.

## Alternatives considered

- Compress payloads in localStorage. Rejected: about 2x headroom, and native
  `CompressionStream` is asynchronous, so it costs the same async refactor for a
  smaller gain.
- Evict open or unsaved drafts by age. Rejected: loses user work, the invariant
  the earlier fixes protected.
- Make the draft store asynchronous end to end. Rejected for now: eviction,
  save compare-and-swap and the unload check rely on synchronous reads.
- Keep eviction in IndexedDB mode with a mirror compare. Rejected: it can
  delete another tab's newer unsaved draft.
- Skip deletes buffered during hydration. Replaced by versioned deletes, which
  are safe to replay and also cover deletes that arrive after a recreation.
- Store only overflow drafts in IndexedDB under the v2 index. Rejected: older
  tabs would prune those entries (see above).
- Free localStorage room for the migration index by evicting the oldest
  legacy drafts. Rejected: loses user work.
- Free localStorage room by moving legacy payloads to IndexedDB, awaiting
  IndexedDB between freeing a key and publishing the index. Rejected: review
  reproduced lost or crossed drafts when a rename, a concurrent save or an
  older reader ran in that window. The adopted order copies first and frees
  and publishes in one synchronous step.
- An atomic migration record in IndexedDB naming the freed keys. Not needed
  while freeing and publishing share one synchronous step; revisit if a
  browser is seen refusing to restore a key it just freed.
- Copy every scope first, then free and publish all scopes in one synchronous
  step, so no rollback ever follows an await after a key is freed. Removes the
  class of older-tab edits landing between freeing and rollback, at the cost
  of rewriting the migration loop. Revisit if review finds another rollback
  interleaving.
- Use workflow timestamps as the sign-out cutoff. Rejected: server timestamps
  and browser clock rollback can leave pre-sign-out private content behind.
- Clear IndexedDB immediately without identifying each write's generation.
  Rejected: a write already queued by another tab can recreate private content
  after the clear, while a delayed clear can delete genuine new edits.

## Consequences

- Each tab holds the mirrored payloads in memory. The cap bounds this tab's own
  writes; payloads from IndexedDB or other tabs are never dropped (that would
  orphan index entries), so concurrent tabs can overshoot it.
- Past the cap in IndexedDB mode new edits stop being saved if no redundant
  drafts can be reclaimed. Unsaved, protected, known-open, and unknown-baseline
  drafts are retained regardless of age. Explicit save, close, or discard can
  free storage. Reclamation alone does not establish recovery for an incoming
  edit: its retry must succeed before the unload checkpoint can report certainty.
- A rename in another tab in the milliseconds between a migration choosing a
  slot and writing it can still lose to a newer legacy copy; the window is
  one hydration and needs an older-build tab editing the same draft.
- An IndexedDB-only session that later falls back to localStorage (IndexedDB
  blocked) does not see the IndexedDB drafts until IndexedDB works again; it
  never deletes them.
- Making room relies on localStorage accepting back, in the same task, the
  bytes it just released. If it refuses after the index also failed to fit,
  that draft is left only in IndexedDB without a v3 index and is reported;
  another tab's localStorage write landing inside that one synchronous step is
  the only known way to reach this.
- An older tab cannot say whether it pruned or discarded a freed draft. Rollback
  keeps such a draft in IndexedDB, so a draft explicitly discarded by an older
  tab during the migration can return once after reload. Losing a pruned draft
  is the worse outcome.
- Migration is not downgrade-compatible. A pinned older frontend reads only
  v2 drafts and cannot recover drafts moved to IndexedDB. The drafts remain
  intact and become available again after returning to this frontend. Before
  pinning an older version, users must save or export unsaved workflows.
  Release notes must carry this warning. There is no reverse-migration switch:
  retaining or copying every payload in localStorage would restore the quota
  failure this migration fixes. A rollback that requires draft recovery needs
  a frontend with an IndexedDB reader.
- Untagged legacy payloads are accepted only before the first generation
  change. Older builds do not participate in the generation protocol and must
  reload to preserve recovery after a sign-out in another tab.
- LocalStorage checkpoints cannot make physical erasure crash-atomic across
  tabs. If a browser process dies between writing an obsolete recovery copy
  and removing it, the next load rejects that copy, but its bytes can remain
  until cleanup runs again.
- Browser tests read drafts through `browser_tests/fixtures/utils/draftStorage.ts`,
  which covers both stores.
