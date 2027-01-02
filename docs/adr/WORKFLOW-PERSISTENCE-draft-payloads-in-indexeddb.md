# ADR-WORKFLOW-PERSISTENCE-draft-payloads-in-indexeddb: Draft payloads live in IndexedDB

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
synchronously, and the unload check (ADR-WORKFLOW-PERSISTENCE-recoverability-based-unload-warning) must decide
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
- (2026-12-16, after first production builds; one-step commit 2026-12-18;
  partial commit after the first migration 2026-12-18) A
  localStorage that is already full cannot take the new index. Under the
  migration lock, workspaces whose index write hits quota are set aside
  untouched while the others migrate as usual. If any other workspace failed a
  first migration, nothing is freed and the usual rollback runs. Otherwise:
  1. Copy each set-aside legacy payload into its planned IndexedDB slot, only
     where the slot is empty or already holds the same version. A slot holding
     anything else is left alone and its legacy key is never freed. Nothing is
     freed while these copies await, so a copy is never the only holder of a
     draft and every tab keeps seeing the unchanged legacy layout.
  2. In one synchronous step with no await: stop unless every set-aside
     workspace's legacy index, v3 index and legacy payloads are unchanged since
     planning. Then free legacy payloads that IndexedDB already holds (the
     copies, plus payloads already moved by workspaces that migrated normally),
     largest first, and write every set-aside index, freeing more only when a
     write hits quota. Room is pooled across workspaces, so their order does
     not decide the outcome.
  3. If an index still does not fit, the same step removes the indexes it wrote
     and puts every freed key back, and the copies it created are deleted. The
     page stays on localStorage with every draft intact, as before this change.
     Once that step publishes, the migration is committed and never rolled back,
     so no tab can observe a state that is later undone (an older tab caching a
     pruned index during an await and writing it after rollback can no longer
     lose a restored draft). A copy whose draft an older tab deleted or rewrote
     during step 1 is deleted, because the step refuses and nothing was freed.
  4. (2026-12-18) The all-or-none step applies only to the first migration,
     which decides whether the page moves to IndexedDB at all. Once a v3 index
     exists the page reads IndexedDB whatever happens, so undoing every
     workspace because one cannot fit (or changed during step 1) would hide
     the drafts of the ones that could. A later migration, in the same
     synchronous step, publishes every unchanged workspace that fits: it frees
     payloads already moved or owned by a published workspace first, then the
     workspace's own, and a workspace that still does not fit takes back only
     its own. It never frees another unpublished workspace's payloads. A
     workspace left behind keeps its legacy keys and is retried next load.
     Residual: if localStorage refuses to take a freed payload back and then
     also refuses that workspace's index, the IndexedDB copy is kept but no
     index lists it, and garbage collection deletes it after the orphan grace
     period. This needs another process to take the space inside one
     synchronous task and is accepted.
     Local storage failures report as `workflow_draft_localstorage_write_failed`,
     with their own once-per-page-session budget: a session with both storage
     failure classes can emit one additional report.
- (2026-12-15) The browser can close a connection (another tab deleting the
  database, storage pressure, a backgrounded mobile page). The backend reopens
  it on the next operation instead of sending every later save to a
  localStorage rescue copy. A transaction error the browser reports as `null`
  is replaced by a named `DOMException`.

### Shared index and draft ownership

Every slot mutation starts from the persisted index for the current subject,
workspace and project. A missing key permits creation. An unreadable index
blocks mutation. A localStorage overwrite writes metadata first and rolls
it back on payload failure only if the published index still matches. New
slots and IndexedDB mirror writes stage the payload first. Failed index
publication restores the previous bytes or cancels the staged mirror write.

Recovery protection stays with the graph and is also recorded in the index.
An absent index flag requires consulting the payload. Agent lineage can
change without a graph edit. Subject-scoped fallback writes read the payload
and IndexedDB writes consult the mirror. An unscoped localStorage writer can
reuse its last successful overwrite metadata until a local payload mutation,
storage event, identity change or reset invalidates it.

A new allocation gets a random generation shared by the entry and graph.
A small localStorage registration per scope and slot records the generation,
path, name, temporary status and revisions. Creation and rename publish
the registration before the shared index and conditionally restore the
previous registration on failure. A rename retains the graph timestamp
and advances the metadata revision. An ordinary edit retains the generation
and updates the graph and index without rewriting the registration.
Legacy drafts acquire a generation on their next graph save. A graph
without a generation counts as a write by an older client to the same
allocation. Unindexed legacy payloads without proof of ownership are left
intact.

The path identifies the logical draft. Allocations of one path that
interleave across tabs hold the same draft for reads, deletion and repair.
A save that finds an unindexed registration of its own path supersedes it
and registers again, so the superseded allocation cannot be restored later.

A stale index publication can displace an entry or revert a rename. Active
stores coalesce observations by slot and check the current registration,
payload and destination before publishing a repair. Equal revisions keep
the committed entry. Web Locks serialize cooperating repairs where available.
HTTP origins without locks use a microtask. A failed pass retains work for
one timed retry and subsequent scope access. Cold initialization checks
unindexed registrations. Explicit deletion verifies ownership again,
withdraws the registration and graph before it publishes the index
removal, removes unindexed registrations of the same path and drops queued
legacy observations of that path. A peer that observes the removal then
finds no evidence to restore the slot. An obsolete path hash alone cannot
authorize deletion.

These operations do not form a transaction across localStorage keys or
IndexedDB. Concurrent edits of one graph can still overwrite each other.
A crash between writes, a lagging mirror or a destination claimed by
another draft can leave an unindexed graph. Recovery requires a surviving
registration and graph. IndexedDB orphan collection treats a registration
as a reference, so a registered graph outlives the grace period; other
unindexed graphs are collected after it. A
conflicting destination stays with its committed owner. The registration
adds a small quota cost at creation and rename. New writes can fail when
there is insufficient space for metadata.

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
  IndexedDB between freeing a key and publishing the index, with a rollback
  that restores freed keys if a later workspace fails. Rejected after review
  (https://github.com/Comfy-Org/ComfyUI_frontend/pull/25655): every await
  after a free let an older tab observe, cache or edit a state that rollback
  later undid, and each fix found another interleaving (pruned, replaced,
  saved-back and stale-cached drafts).
- Commit each workspace once it makes room and retry the rest on the next
  load. Rejected: still awaits between workspaces with keys freed, leaves a
  mixed layout when a later workspace fails, and keeps workspace order
  deciding the outcome.
- An atomic migration record in IndexedDB naming the freed keys. Not needed
  while freeing and publishing share one synchronous step; revisit if a
  browser is seen refusing to restore a key it just freed.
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
  bytes it just released. If it refuses, the workspace owning that draft
  publishes its index instead, so the IndexedDB copy stays listed; if that
  write is also refused, the draft is left only in IndexedDB and is reported.
  Another process writing localStorage inside that one synchronous step is the
  only known way to reach this.
- A busy older tab that keeps editing drafts during the copies makes the step
  refuse; that page load stays on localStorage and the next load tries again.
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
