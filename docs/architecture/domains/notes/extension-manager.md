# Extension manager notes

Constraints that code in the `extension-manager` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## Pack identity and versions

- `normalizePackId` reduces every Manager key to the base name, because Manager returns enabled packs as `packname` and disabled ones as `packname@1_0_3`, with the version in `ver`.
- `updateDisabledIds` treats a pack as disabled only if it has a disabled entry and no enabled entry; an enabled other version makes the pack enabled.
- A non-semver installed version is a git hash that cannot be ordered, so a nightly pack is never "outdated", and an installed, enabled one can always "try update" (`canTryNightlyUpdate`).
- `deriveStatusFlags` is the one mapping from Node/NodeVersion status to banned/pending; `NodeStatusBanned` exists only on Node and pending only on NodeVersion.
- When any selected pack has an `import_failed` conflict, `usePacksStatus.overallStatus` returns the placeholder `NodeVersionStatusActive`, because no registry status means "import failed"; `PackStatusMessage` renders that state from `hasImportFailed`, so consumers pass both together.

## Conflicts

- With an unknown environment, a nil current version is compatible and a nil supported list means all supported, so unconstrained packs never conflict before the environment loads; a declared OS/accelerator list is not satisfied by an unknown current value.
- Conflict detection results are stored for the UI, and the conflict dialog opens on specific events, never on app mount.

## Manager UI

- `useWorkflowPacks` defers fetching until the graph's `configured` event, because fetching on an unready graph resolves an empty list and terminally flips `isReady` (the manager-tab and missing-node triggers never refire), and `isGraphReady` is true for the empty graph `setup()` installs.
- `useManagerDisplayPacks.isSortable` sorts only fully fetched tabs without an active search; paged search results keep the API's order.
- The incompatible-manager toast fires once per session through a module-level flag, though many components call `useManagerState()`; `openManager` passes `force: true` to `showIncompatibleManagerToast` to show it again.
- `ManagerSurveyDialog` sizes its iframe from the height PostHog's embedded survey posts through `postMessage`, and ignores messages from other origins.
