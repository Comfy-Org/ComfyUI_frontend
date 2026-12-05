# ADR-EXTENSION-MANAGER-0091: Pack State, Registry Contract and Skill Pack Catalog

Date: 2026-12-05

## Status

Accepted

## Context

The node manager combines ComfyUI-Manager's installed list, the Comfy Registry and the open workflow, whose formats and timing differ. Skill packs are listed, published and deleted through agent routes that may be disabled by backend gates, independently of PostHog flags. These decisions were recovered from code comments in the comment purge.

## Decision

### Manager pack identity and versions

- **`normalizePackId`**: Manager returns enabled packs as `packname` and disabled ones as `packname@1_0_3`. The version lives in the `ver` field, so every key is normalized to the base name to find a pack regardless of state.
- **`updateDisabledIds`**: a pack is disabled only if it has a disabled entry and no enabled entry; an enabled other version makes the pack enabled.
- **Nightly packs**: a non-semver installed version is a git hash. It cannot be ordered, so a nightly pack is never "outdated", and an installed, enabled one can always "try update" (`canTryNightlyUpdate`).
- **`deriveStatusFlags`**: the one mapping from Node/NodeVersion status to banned/pending. `NodeStatusBanned` exists only on Node; pending only on NodeVersion.

### Conflicts

- **Unknown environment**: a nil current version is compatible and a nil supported list means all supported, so unconstrained packs never conflict before the environment loads; a declared OS/accelerator list is not satisfied by an unknown current value.
- **Conflict dialog timing**: detection results are stored for the UI, and the dialog opens on specific events, never on app mount.

### Manager UI

- **`useWorkflowPacks`**: fetching on an unready graph resolves an empty list and flips `isReady` to true, which is terminal because the manager-tab and missing-node triggers never refire, so the fetch is deferred. The retry waits for the graph's `configured` event, not `isGraphReady`, because `setup()` installs an empty graph before the workflow is configured.
- **`useManagerDisplayPacks.isSortable`**: only fully fetched tabs without an active search sort; paged search results keep the API's order.
- **Incompatible-manager toast**: a module-level flag makes it fire once per session though many components call `useManagerState()`. An explicit manager-open action (`openManager`) passes `force: true` to `showIncompatibleManagerToast` and shows it again.
- **`ManagerSurveyDialog`**: PostHog's embedded survey posts its content height through `postMessage`, which drives the iframe size; messages from other origins are ignored.

### Comfy Registry client

- The client disables PHP-style array params in favour of repeated params.
- `inferPackFromNodeName` relies on the registry's ranking: preemption match, then `search_ranking`, then installs.

### Skill pack catalog

- Disabled backend gates answer 404. A delete 404 is ambiguous between a missing pack and a disabled gate, so the client re-lists to tell them apart.
- Only a full listing proves a pack is absent; CRUD responses can populate a partial cache. A refresh keeps the last confirmation until a response replaces it.
- Responses sync the scope first, because a backend change has no reactive source and a response may be the first to notice it.
- Agent routes answer `{ error }` and ingest answers the canonical `ErrorResponse`; both messages are kept, preferring explicit `message`.
- Expected refusals (an ended session, the local loopback-only fence) are kept out of Sentry; Datadog still counts them.
- Validation mirrors the spec: description length is counted in code points as JSON Schema defines; all-dot names are rejected because clients normalise `.` and `..`; only always-on built-in names are reserved, on-demand built-ins may be shadowed.

## Consequences

- Pack lookups are state-independent and workflow pack detection cannot get stuck empty. Changes to Manager's key format or graph lifecycle events must revisit these rules.
- Changes to the registry client must keep its query conventions.
- The skill catalogue never reports absence from a partial cache, consistent with ADR-AGENT-SKILLS-0041's confirmed current-scope catalog.
