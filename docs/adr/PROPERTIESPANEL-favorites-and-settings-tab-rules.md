# ADR-PROPERTIESPANEL-favorites-and-settings-tab-rules: Favorites and settings tab rules

Date: 2026-12-05

## Status

Accepted

## Context

The properties panel's favorites store and settings components stated their scoping and input rules in code comments. These records were moved out of code comments when the repository adopted a no-comments policy. ADR-PROPERTIESPANEL-renderer-home-and-hosted-domain-seams sets where the panel lives.

## Decision

### Favorited widgets (`useFavoritedWidgetsStore`)

Favorites are per workflow, not a global preference. They are stored in `workflow.extra.favoritedWidgets` and travel with the workflow. A favorite is identified by node locator id plus widget name. Favorites whose node or widget no longer exists resolve to null instead of being dropped at once.

### `NodeSettings` input

`nodes` holds either all nodes or all groups, never a mix. Groups have no `mode`, so node state cannot be set for them.

### `TabSettings` grouping

When only node settings apply, they are shown without an accordion wrapper. When several kinds of settings apply, each kind is wrapped in a `PropertiesAccordionItem`.

### `TabSubgraphInputs` rows

A widget value edit must not require a new row descriptor: the same row reflects the store change through a live getter, which keeps render keys stable.

## Consequences

Changing the favorites key format requires a migration of `workflow.extra.favoritedWidgets` (see the related follow-up issue). Callers of `NodeSettings` must not pass mixed selections.
