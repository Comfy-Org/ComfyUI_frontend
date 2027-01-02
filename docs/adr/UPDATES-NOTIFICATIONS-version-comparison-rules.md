# ADR-UPDATES-NOTIFICATIONS-version-comparison-rules: Version Comparison Rules for Update Messages

Date: 2026-12-05

## Status

Accepted

## Context

Release and compatibility messages compare versions that are not always
semver. These records were moved out of code comments when the repository
adopted a no-comments policy.

## Decision

- **`releaseStore.compareVersions`**: a non-semver current version (a git
  hash) is treated as older than any different release version.
- **`versionCompatibilityStore`**: the backend reports PEP 440 versions;
  `coerce` strips suffixes before semver comparison, so a post-release alone
  (`0.4.0.post1` vs `0.4.0`) is not outdated. `comfyui-frontend-package` is
  skipped because the dedicated frontend warning already covers it using the
  running bundle's version, not the installed pip version.

## Consequences

Git-hash installs still see release news, and post-releases do not raise
false warnings.
