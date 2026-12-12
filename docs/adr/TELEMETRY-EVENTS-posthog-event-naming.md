# ADR-TELEMETRY-EVENTS-posthog-event-naming: Event Naming for New Telemetry Events

Date: 2026-12-06

## Status

Accepted

## Context

Comfy's event taxonomy (the Notion page "Event Metrics Taxonomy") names
PostHog events `domain:object_verb`: snake_case, a domain prefix, and a
past-tense verb (`app:workflow_saved`). Nothing enforced it. When the check
landed, 110 of the 221 names the app can send broke it:

- the dotted `billing.<object>.<verb>` family that `@comfyorg/account-core`
  shares with billing-web and the cloud billing pipeline;
- names with no domain (`execution_start`, `session_bootstrap`,
  `begin_checkout`);
- present-tense or verbless names (`app:run_button_click`,
  `app:node_search`, `app:agent_error`).

A live event name cannot simply be corrected. PostHog insights, funnels and
alerts, and Datadog RUM monitors, select events by name, so a rename splits
history at the deploy and silently empties every saved query that used the
old name. Frontend builds also stay in use for months on Desktop and local
ComfyUI, so an old name keeps arriving long after a rename merges.

Linear PM-2194 chose a repository ADR plus tests as the first enforcement
step. ING-214 rolls it out to platform, cloud and this repo. Platform's
version is
https://github.com/Comfy-Org/platform/pull/2052; this one follows it.

## Decision

1. **New names follow the taxonomy. Existing names are frozen.**
   `packages/telemetry/event-names.baseline.json` maps every event constant
   to its name, keyed `Source.KEY`, so a rename or a swap between keys is
   visible. The sources are `TelemetryEvents` and the account-core constants
   it does not spread in (checkout journey, checkout friction, session),
   plus `BILLING_WEB_TEMPLATE_EVENTS` in the check script for the names
   billing-web builds from a template. A type test proves these cover every
   member of `TelemetryEventName`. A frozen name that breaks the rules is listed
   under `exceptions` with an owner, a reason and a sunset date. Any other
   name must match `^domain:object_verb$` in snake_case and, while
   `rules.requirePastTense` is on, end in a past-tense verb.
2. **Every PostHog call goes through a provider.** `TelemetryEventName` is a
   closed union, so a provider can only send a registered name. The
   `posthog-capture/no-raw-capture` ESLint rule bans calling PostHog's
   `capture` anywhere except `PostHogTelemetryProvider.ts` and billing-web's
   `billingWebTelemetry.ts`, both of which only accept the union.
3. **Removing or renaming a frozen name is a deliberate act.** It needs the
   `posthog-event-change` pull request label, which says the insights that
   select the old name have been moved (for example to a PostHog Action that
   matches both names). Adding an exception or changing `rules` needs the
   same label.
4. **The rules are data.** `rules.requirePastTense` and `rules.domains`
   (`null` = any lowercase snake_case domain) live in the baseline, so a
   taxonomy change is a one-line, labelled edit rather than new code.

`pnpm telemetry-events:check` checks the live constants against the baseline;
it runs in the repository checks job and as a unit test. The
"CI: Telemetry Event Names" workflow compares the baseline with the base
branch and enforces the label, running the base branch's copy of the checker
so a pull request cannot weaken the gate it is judged by. A verb followed by
a particle (`app:user_logged_in`) counts as past tense. Names starting with `$` and PostHog's survey
events (`survey shown`, `survey sent`, `survey dismissed`) belong to PostHog
and are exempt from the rules, though still frozen.

## Alternatives considered

- **Rename everything to the taxonomy.** Rejected: it breaks every dashboard
  on the renamed events, and old frontend builds would keep sending the old
  names anyway.
- **Parse `types.ts` instead of importing it.** Rejected: names come from
  spreads and constants in `@comfyorg/account-core`, so only the evaluated
  objects give the real values. Some billing names exist only as template
  literal types, which is why the type test checks the union rather than
  trusting the constants alone.
- **Review-only enforcement (CodeRabbit or an agent check).** Rejected as the
  only gate: review comments are advisory and get dismissed.
- **A fixed list of domains now.** Deferred until the taxonomy owners settle
  it; `rules.domains` turns it on without code changes.

## Consequences

- A new event costs one extra line: its `"Source.KEY": "name"` pair in the
  baseline. The failing check prints the exact line.
- New billing events use `billing:object_verb`, not the dotted form. This
  applies to `@comfyorg/account-core` too, because its names are sent from
  here.
- A capture through an alias the rule cannot see
  (`const client = posthog; client.capture()`) is left to review. Catching it
  needs type-aware linting.
- Once an exception's sunset date passes, the check warns but does not fail,
  so unrelated pull requests stay green. Its owner either migrates the
  insights and renames the event (with the label) or extends the date with a
  reason, which also needs the label.
