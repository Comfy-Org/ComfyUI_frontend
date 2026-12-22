# ADR-AUTH-IDENTITY-account-package-owns-identity-taken-at-construction: The Account Package Owns Identity and the Session Client Takes It at Construction

Date: 2026-09-16

## Status

Accepted

## Context

Supersedes the original transitional text of
[AUTH-IDENTITY-account-package-firebase-entry-delivers-cloud-identity](AUTH-IDENTITY-account-package-firebase-entry-delivers-cloud-identity.md)
(the Pinia identity adapter and the `attachIdentity` seam); rules 1–5 of
0028 as amended on 2026-09-16 stand.

ADR-AUTH-IDENTITY-account-package-firebase-entry-delivers-cloud-identity first shipped a transitional shape: the cloud app
owned identity (vuefire plus the Pinia `authStore`) and pushed it into the
`@comfyorg/account-core` session client through `attachIdentity`, a
post-construction seam guarded at runtime by `isAccountIdentity`. The Workshop
site attached the same way. The account TDD needs the package to own Firebase
initialization and sign-in state so one account layer serves the cloud app,
the website, and platform.comfy.org, framework-agnostic and publishable, and
so SSO can land without a second source of identity truth. The seam was
marked `@deprecated` with this ADR as its tracked removal (FE-2196).

Before the migration, `createSessionClient` was a 744-line closure that
mutated session state from eleven sites; building the shared foundation on
that shape was rejected in review (FE-2191).

## Decision

Identity ownership moves into the package, and the session client takes its
identity only at construction. Landed as one bottom-up stack, each slice
inert behind `unified_cloud_auth`:

1. **Decomposition (FE-2191).** Every session commit runs through one pure
   `transition(state, event)` in `sessionState.ts` that returns the next
   state and an ordered effect list; mint arbitration is a pure function;
   the credential cache and the in-flight mint coordinator are their own
   modules. Behavior unchanged, proven by the untouched suites.
2. **Constructor injection.** `createSessionClient(options, identity)`
   subscribes the identity at construction; `dispose()` detaches it once and
   is idempotent. `autoMint` is a client option.
3. **The cloud store constructs with identity.** `workspaceAuthStore` passes
   the package's Firebase entry to `createSessionClient`; the flag-watch
   attach/detach and its re-sync helpers are gone. `authStore` is a
   projection for app-wide side effects and pushes nothing into the client.
4. **Lazy identity for the lazy-Firebase host.** The Workshop site loads
   Firebase on first need, so the package ships `createLazyIdentity`: a
   branded port that activates on its first delivery and drops loader
   rejections that land after deactivation. Construct-with-identity holds
   without eager Firebase.
5. **Package-initialized Firebase.** The cloud app's identity module creates
   the `[DEFAULT]` app from remote config through the package entry, with an
   ordered persistence hierarchy so an existing session is restored from
   localStorage, IndexedDB (the store vuefire persisted into) or session
   storage, and with `browserPopupRedirectResolver`, which `initializeAuth`
   does not wire on its own and popup sign-in needs; vuefire no longer
   initializes Firebase, and `main.ts` calls `initialize()` explicitly after
   remote config loads.
   Storage policy (Sentry CLOUD-FRONTEND-PROD-41Y, FRONT-5384): the session
   stays in the store that holds it. At `initialize()`, a session already in
   localStorage keeps `browserLocalPersistence` first; otherwise, including
   every new sign-in, `indexedDBLocalPersistence` goes first. Firebase moves a
   found session into the first migration-capable store and deletes it from
   the others, so this order never moves a live session: no open tab is
   signed out and sign-out clears one store. The Firebase user record is
   2-4 KB (ID token JWT, refresh token, provider and profile data); a full
   localStorage rejected its write and Auth initialization with it, locking
   the visitor out. IndexedDB holds new sessions, so that write no longer
   competes with workflow drafts for the localStorage quota.
   Rejected: IndexedDB-first for everyone, which migrates live localStorage
   sessions and signs other tabs out (a tab listens only to its own store);
   a one-time migration with a cross-tab handshake, which adds a protocol for
   sessions that already fit; and the 16 KiB room probe that briefly chose the
   order (a heuristic that wrote to a full store on every boot). Residual: a
   localStorage session whose store later fills can fail a token-refresh
   write; it moves to IndexedDB on its next sign-in, and making room in draft
   storage (FRONT-2167) is the separate fix for a filling store.
6. **Seam deletion (this slice).** `attachIdentity`, `AttachIdentityOptions`,
   and the `isAccountIdentity` runtime gate are removed. The `AccountIdentity`
   brand is a compile-time gate only: the package's Firebase entry and
   `createLazyIdentity` mint it, and the `testing` seam deliberately exposes
   the minter as `createTestIdentity` for fakes. A hand-rolled port is a
   compile error; no runtime check remains, so a JavaScript consumer is not
   stopped.
   Re-attaching or replacing an identity is no longer a behavior the client
   has.

Hosts supply only adapters: storage, transport, clock, navigation, and the
active workspace. Mints stay host-driven in the cloud app (`autoMint: false`).

### Invariants preserved (ADR-AUTH-CREDENTIALS-cloud-credential-lifecycle-invariants)

Live credential over storage; the popup mint before the first identity
delivery; refresh re-arm, cross-tab lease, and cookie rotation; the
`mintSequence` and target-mismatch fail-closed on a workspace switch;
sign-out through `invalidate()` keeps the identity; no personal-token
downgrade. Every mint, refresh, and arbitration assertion in the package
suites is unchanged across the stack.

### Alternatives rejected

- **Keep the adapter permanently.** Blocks the framework-agnostic publish and
  SSO, and calcifies a second identity authority.
- **Big-bang rewrite.** Unshippable without the flag as a safety net.
- **Package owns Firebase, host keeps identity authority.** Leaves the
  dual source of truth the TDD exists to remove.
- **Keep `isAccountIdentity` as defense in depth.** It guarded unbranded ports
  pushed in through `attachIdentity`, which no longer exists; the brand type is
  the contract, and `./testing` is the one deliberate way to mint it.

## Consequences

### Positive

- The cloud app and the Workshop site bind identity the same way, through
  the same package entry, so session behavior cannot drift between them.
- The Pinia stores are thin reactive views over `session.subscribe`.
- The package public surface is construction plus `dispose`, which is what
  the core/ui split and the npm publish need; a non-Firebase identity later
  is a second branded entry, not a host adapter.

### Negative

- The package API is a breaking change for external consumers. Only Comfy
  web surfaces consume it today.
- The Firebase-init switch was the highest-risk slice; its real-SDK
  acceptance (popup sign-in, refresh re-arm, workspace switch, sign-out) is
  proven only by the e2e gate in CI.
- The legacy workspace-token rail and the `unified_cloud_auth` flag remain
  until FE-951 retires them.

## Notes

Blast radius: the two auth stores, the sign-in composables and components,
the Workshop session host, and the package public API. No entity callback,
`node.*`, or `graph._version` surface is touched, so the ADR-CRDT-LAYOUT-crdt-layout-intent-and-local-measurement
and ADR-ECS-entity-component-system extension-migration clause does not apply.
