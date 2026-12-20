# ADR-DEPS-PROVENANCE-third-party-code-provenance: Third-party code provenance

Date: 2026-12-05

## Status

Accepted

## Context

A few source files are copied or adapted from other projects. Their origin and
licence were recorded in header comments. These records were moved out of code
comments when the repository adopted a no-comments policy. Licence notices that
a licence requires to travel with the code are not covered by that policy and
must stay in the files.

## Decision

`src/utils/linkFixer.ts` is adapted from rgthree-comfy's `link_fixer.ts`
(commit `b84f39c7c224de765de0b54c55b967329011819d`), MIT licence, copyright
2023 Regis Gaughan, III. The MIT notice stays at the top of the file.

`src/base/common/async.ts` (`runWhenGlobalIdle` and its `requestIdleCallback`
fallback) is adapted from `async.ts` in microsoft/vscode, MIT licence,
copyright 2015 - present Microsoft Corporation. The MIT notice stays at the top
of the file.

`createUuidv4` in `src/utils/uuid.ts` uses the `getRandomValues` fallback from
jed's UUID gist (gist 982883, comment 852670).

`src/components/node/NodePreview.vue` took its layout from ComfyUI-N-Sidebar
`app/js/functions/sb_fn.js` (commit `7ae7da4a9761009fb6629bc04c683087a3e168db`).

## Consequences

The rgthree and VS Code MIT headers are licence notices, not comments under
the policy, and are kept as `/*!` blocks so the bundler preserves them. The
other attributions live here. Before copying more third-party
code, record its origin and licence in this ADR and keep any notice its licence
requires.
