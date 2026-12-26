# ADR-WORKFLOW-MANAGEMENT-app-mode-workflows-use-the-app-json-suffix: App Mode workflows are marked by the .app.json filename suffix

Date: 2026-12-05

## Status

Accepted

## Decision

The workflow browser must know which saved workflows open in App Mode
without loading each file. The backend's user-data API stores no metadata
alongside a user workflow file, so nothing besides the path is available at
listing time.

The `.app.json` extension encodes App Mode. `formatUtil` recognises it as a
compound suffix, so `file.app.json` splits into filename `file` and suffix
`app.json`.

## Considered Options

- A flag inside the workflow JSON: every listing would have to fetch and parse
  every file.
- A metadata sidecar on the backend: the backend has no such store.

## Consequences

The suffix is persisted in users' file names and must stay recognised.
Filename parsing strips the whole compound suffix. Template matching in
telemetry (`getExecutionContext`) strips only `.json` from `fullFilename`,
because a template named `foo.app` is saved as `foo.app.json`.
