# ADR-TESTING-FIXTURES-clean-room-extension-compatibility-fixtures: Clean-Room Extension Compatibility Fixtures

Date: 2026-12-05

## Status

Accepted

## Context

Compatibility fixtures model the behaviour of popular extensions such as
rgthree. The provenance statement lived in a comment in
`src/lib/litegraph/test/fixtures/rgthreeLifecycleCompatFixture.ts` and was
moved here when the repository adopted a no-comments policy.

## Decision

`rgthreeLifecycleCompatFixture` is a clean-room model built from the
extension's observable public behaviour. It contains no code copied from the
extension. Future extension fixtures follow the same rule.

## Consequences

- Fixtures carry no third-party licence obligations.
- Reviewers reject fixtures that copy extension source.
