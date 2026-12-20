# ADR-NAVIGATION-preserved-queries-and-unmatched-routes: Preserved Queries and Unmatched Routes

Date: 2026-12-05

## Status

Accepted

## Context

Deep links must survive sign-in and onboarding redirects, and unknown paths
must not hang the splash screen. These records were moved out of code
comments when the repository adopted a no-comments policy.

## Decision

### Preserved query definitions

Every namespace a loader hydrates must be listed in
`PRESERVED_QUERY_DEFINITIONS` for the router to capture it automatically; a
namespace that is only in `PRESERVED_QUERY_NAMESPACES` is captured only if its
own code calls `capturePreservedQuery` (as `SHARE_AUTH` and
`PAYMENT_WORKSPACE` do), otherwise the deep link is lost.

### `stripAfterCapture`

Strip-marked keys are removed from the URL before navigation completes, so
later guards and views must read them from the stash. Because the stash is
then the only carrier, captures for that namespace merge into it and an empty
value clears a key; other namespaces replace on capture.

### `rejectRepeated` and `markEmpty`

A repeated or bare (`?key`) value is captured as an ambiguous marker (values
joined with `,`, or a lone `,`) instead of picking one. The marker is outside
any real id's character set, so it reads back as invalid rather than as one of
several values or as absent.

### Unmatched routes

Unknown paths redirect to root and the auth guard routes from there. The
reported error message is static so all unmatched paths group into one issue;
the path rides along as context, truncated because it is attacker-supplied.
An unmatched path is not bounded by the route table, so it can hold anything a
user or a link put there, including a credential. We accept that exposure
instead of redacting the path: the specific bad path is the diagnostic, and
both error providers already receive the same path in the page URL, which
telemetry scrubs of query strings and credentials but not of path segments.
Redacting `context.path` alone would hide the diagnostic without removing the
path from the report.

## Consequences

- Adding a URL loader requires adding its namespace definition.
