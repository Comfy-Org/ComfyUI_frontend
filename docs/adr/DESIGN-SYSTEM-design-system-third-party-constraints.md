# ADR-DESIGN-SYSTEM-design-system-third-party-constraints: Design system third-party constraints

Date: 2026-12-05

## Status

Accepted

## Context

These records were moved out of code comments when the repository adopted a no-comments policy.

## Decision

### Class merging (`cn` in `tailwind-utils`)

tailwind-merge does not know Tailwind's `max-h-none`, so conflicts such as `max-h-[80vh] max-h-none` both survive. The merge config registers `max-h-none` in the `max-h` group.

### Collapse transition provenance (`TransitionCollapse.vue`)

The component is adapted from https://stackoverflow.com/a/71426342/22392721. Stack Overflow content is licensed CC BY-SA, which requires attribution.

## Consequences

Upgrading tailwind-merge should re-check whether the custom group is still needed. The attribution must be kept somewhere that ships with the source if the comment is removed.
