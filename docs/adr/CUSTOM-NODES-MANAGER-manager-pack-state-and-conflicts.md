# ADR-CUSTOM-NODES-MANAGER-manager-pack-state-and-conflicts: Manager Pack Identity, Versions and Conflict Rules

Date: 2026-12-05

## Status

Accepted

## Context

The node manager combines ComfyUI-Manager's installed list, the Comfy
Registry and the open workflow. Their formats and timing differ. These records
were moved out of code comments when the repository adopted a no-comments
policy.

## Decision

- **`normalizePackId`**: Manager returns enabled packs as `packname` and
  disabled ones as `packname@1_0_3`. The version lives in the `ver` field, so
  every key is normalized to the base name to find a pack regardless of state.
- **`updateDisabledIds`**: a pack is disabled only if it has a disabled entry
  and no enabled entry; an enabled other version makes the pack enabled.
- **Nightly packs**: a non-semver installed version is a git hash. It cannot be
  ordered, so a nightly pack is never "outdated", and an installed, enabled
  one can always "try update" (`canTryNightlyUpdate`).
- **`deriveStatusFlags`**: the one mapping from Node/NodeVersion status to
  banned/pending. `NodeStatusBanned` exists only on Node; pending only on
  NodeVersion.
- **Unknown environment**: a nil current version is compatible and a nil
  supported list means all supported, so unconstrained packs never conflict
  before the environment loads; a declared OS/accelerator list is not
  satisfied by an unknown current value.
- **Conflict dialog timing**: detection results are stored for the UI, and the
  dialog opens on specific events, never on app mount.
- **`useWorkflowPacks`**: fetching on an unready graph resolves an empty list
  and flips `isReady` to true, which is terminal because the manager-tab and
  missing-node triggers never refire, so the fetch is deferred. The retry
  waits for the graph's `configured` event, not `isGraphReady`, because
  `setup()` installs an empty graph before the workflow is configured.
- **`useManagerDisplayPacks.isSortable`**: only fully fetched tabs without an
  active search sort; paged search results keep the API's order.
- **Incompatible-manager toast**: a module-level flag makes it fire once per
  session though many components call `useManagerState()`. An explicit
  manager-open action (`openManager`) passes `force: true` to
  `showIncompatibleManagerToast` and shows it again.
- **`ManagerSurveyDialog`**: PostHog's embedded survey posts its content
  height through `postMessage`, which drives the iframe size; messages from
  other origins are ignored.

## Consequences

Pack lookups are state-independent and workflow pack detection cannot get
stuck empty. Changes to Manager's key format or graph lifecycle events must
revisit these rules.
