# ADR-TELEMETRY-EVENTS-telemetry-event-field-semantics: Telemetry event field semantics

Date: 2026-12-05

## Status

Accepted

## Context

Dashboards and analyses read event fields defined in `packages/telemetry/src/types.ts`. Several fields have query rules that the types cannot express. These records were moved out of code comments when the repository adopted a no-comments policy.

## Decision

### Image load failures (`ImageLoadFailureMetadata`)

An `<img>` error carries no status, so `describeImageLoadFailure()` re-requests once; fields are optional and a missing one is an outcome recorded in `probe_outcome`. `source` splits Vue-node and canvas previews so a rate on one renderer is not read as everyone's; under Vue nodes an upload can report under both a `canvas_*` and a `node_*` source, so count per source and never sum.

### Startup (`BootstrapCompleteMetadata`)

`timed_out` is emitted in addition to the eventual terminal row so hung loads are counted. Nested phases overlap their parent; never sum `phases`.

### Agent consent (`AgentConsentOfferStage`, `AgentConsentOfferExitedMetadata`, `AgentConsentDecision`)

An exit is identified by the pair (`exit`, `stage`). `retry_armed` is structurally false at the `request` stage, and the two `scope_changed_*` exits retry through `withConsent`, which the property does not describe. `trigger` is set only at `request`; queries about automatic offers must filter `stage != 'request'` or `trigger = 'first_load'`. Only `accepted` means consent is stored; "the user answered" is `accepted` or `rejected`. For signed-in users every impression ends in exactly one outcome; in the signed-out flow `accepted_pending_sign_in` ends the card and `accepted` follows separately. `accept_not_persisted` distinguishes the product failing from the user walking away, and `save_error_shown` marks endings after a failed save.

### Agent starter prompts and sends

Placement values are the PostHog variant keys verbatim, so the join to `$feature/agent-free-use-message-placement` needs no translation. `visible_prompt_count` is separate from `prompt_count` (narrow panels hide chips past the third). `prompt_text_hash` is FNV-1a of the displayed text so copy changes under a stable id are detectable without sending text. Click conversion counts distinct `click_id` values, because retries mint a new `client_message_id`. `draft_was_empty: false` marks mixed drafts that are not clean per-prompt outcomes. `client_message_id` is the join key from message to backend turn; `turn_id` is minted later and `thread_id` is null for first messages.

### Agent graph projection (`AgentGraphProjectionMetadata.stage`)

On `applied_deferred` and batched `applied`, counts are the whole batch's and must not be attributed to one `op_id`. `discarded` reports zero counts on purpose.

### Agent request failures and paywall

An absent `request_path`/`request_error` means "not instrumented here", never "no status"; both come from closed sets and cannot carry ids. `refused_send` and `credits_exhausted` paywall surfaces stay separate so a rise in impressions can be attributed. `manage_subscription_button` is probable, not certain, cancel intent.

### Workflow load diagnostics

`LinkDedupDropMetadata` fires only when a dropped duplicate link had a different origin, and it is cloud's only signal that a load lost a link. `NamedValuesShadowDiffMismatchMetadata` is diagnostic; the legacy side is a shadow computation never applied.

## Consequences

Changing these fields changes the meaning of existing dashboards; update the analyses with the code.
