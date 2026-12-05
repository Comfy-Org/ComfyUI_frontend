# ADR-ERROR-CATALOG-0078: One catalog id for every run-error surface

Date: 2026-11-19

## Status

Accepted. Implementation is partial; see "Not built yet".

## Context

At least six classifiers turn the same run error into advice: this repo's
error catalog, the cloud agent's job-failure rules, the MCP server's error
classifier, cloud's analytics failure category, the inference VRAM tracker,
and the frontend's hand-off to the agent. Each string-matches backend prose,
and they disagree. For one out-of-memory error the dialog said "reduce and run
again", the agent said "never re-run unchanged", and MCP said "resubmit once".

The disagreement is already visible to users. Cloud reworded its shutdown
message, the frontend prefix stopped matching, and a deploy showed "Node threw
an error during execution" until
https://github.com/Comfy-Org/ComfyUI_frontend/pull/23833 fixed the matcher.

Frontend builds stay in use for months. Local ComfyUI pins a frontend release
well behind `main`, and Desktop users update late. A cloud message reaches
frontends that will never be rebuilt.

The agent sometimes guessed a cause and stated the guess as fact. "The server
your workflow was running on" died, and nothing recorded why.

## Decision

**The catalog in `src/platform/workflowErrors/errorCatalog/` is the single
public source of run-error identity.** `catalogIds.ts`,
`runtimeErrorMatcher.ts`, `runtimeErrorCopy.ts` and `catalogI18n.ts` define it.
Every consumer uses its ids: the error dialog, the cloud agent, MCP tools and
analytics.

**One semantic record per id.** The catalog entry is the only authority for
who can fix the error (`owner`), whether a retry helps (`retry`), the default
for whether the cause is known (`cause_known`), the next-step keys and the
charge policy. Locale copy and agent prose render that record. They never
define or override it.

These values are defaults per id. Facts about one failure (charged, refunded,
safe to retry) come from the producer. Consumers never infer them from the
default, and a missing fact stays unknown, consistent with
`API-SERVER-FACTS-0042-server-facts-are-rendered-not-derived.md`.

**Ids are never reused.** A renamed id gets a new entry that names the old one
in `supersedes`. A consumer that receives an id it does not know falls back as
follows:

- Frontend: its own match rules, then generic copy.
- Agent: treat the cause as unknown and say so.
- MCP and analytics: bucket `unclassified` and count it.

**Consumers vendor from a repo commit, not an app release.** Cloud can ship a
new id once the catalog PR merges, without waiting for a frontend release.

**Match rules are permanent for local and Desktop.** Python exceptions from
core and custom nodes have no other source of identity. For cloud-originated
messages, a rule may be retired only once every frontend version still served
by cloud or pinned by core reads `catalog_id`. Until then the backend never
rewords the prefix of an existing message. A new message gets a new prefix
and a new rule, and no existing rule may match it.

**Say "unknown" when the cause is unknown.** When the cause was not recorded,
every surface says so. A hypothesis is labelled as one. No surface promises
that the next run will work.

**Agent prose lives outside this repo.** Agent hints and diagnosis prose are
private and keyed by the same ids. This repo owns identity, semantic policy
(including charge policy) and user copy. The agent's knowledge base owns prose
for the model and renders the catalog's record without overriding its policy.

### Resolution and matching rules (added 2026-12-05)

Recovered from code comments in the comment purge.

- **Front-end-minted ids.** The frontend mints its own catalog ids
  (`catalogIds`) only for errors that normalise several sources or do not map
  one-to-one to an API error type. A simple validation mapping keeps the API
  error type as its identity and stays in the validation resolver.
- **Account preconditions (`accountPreconditionRouting`).** Sign-in,
  subscription and credit refusals are gating states. They open their own
  modal and are excluded from the error panel and the error count.
- **Raw fields are kept (`catalogI18n`).** Resolvers keep the raw API message
  and details as fallbacks when no catalog key exists. The i18n helpers stay
  internal to the catalog folder, so UI code consumes only resolved display
  fields and never formats raw catalog keys itself.
- **Runtime matching (`runtimeErrorMatcher`).** Runtime errors share generic
  exception labels, so targeted matches use narrow, stable messages, matched
  exactly or by prefix where possible. Some signatures, such as GPU
  out-of-memory and content rejection, use `message.includes` and can match
  text in the middle of a message. Rules are ordered and the first match
  wins, so narrow user-actionable signatures come before broad fallbacks; new
  rules are added in priority order and stay narrow. Messages that embed a
  validation response body are left to the more specific parser.
- **Validation overrides (`validationErrorResolver`).** Image-not-loaded
  shares the `custom_validation_failed` type, so it is matched by a dedicated
  rule that also keeps it on default copy keys instead of the raw details
  variant.

How run and missing-resource errors are recorded, scoped and cleared is
decided in ADR-WORKFLOW-ERRORS-0111.

## Consequences

- A new cloud error needs a catalog id before it ships, so a catalog PR is a
  prerequisite for backend error work.
- Backend message wording is constrained for as long as old frontends match on
  its prefix.
- Every consumer must keep an unknown-id fallback. An old client meets new ids
  as a normal case.
- MCP and analytics keep their existing buckets for dashboard continuity and
  derive them from `catalog_id` after a dual-write period.

Already shipped against this decision:

- The Ask agent hand-off carries the catalog id and the failed job id:
  https://github.com/Comfy-Org/ComfyUI_frontend/pull/23842
- Cloud carries `catalog_id` through job failures and tags orphaned jobs
  `run_ended_unexpectedly`: https://github.com/Comfy-Org/cloud/pull/20782
- Cloud classifies a process crash or GPU error instead of reporting a lost
  server: https://github.com/Comfy-Org/cloud/pull/20618

Related: `AGENT-ERRORS-0059-error-reports-travel-as-files.md` decides how the
report reaches the agent. This ADR decides what the error is.

## Not built yet

- Catalog entries do not yet carry `owner`, `retry`, `cause_known`, next steps
  or charge policy as data.
- There is no exported, versioned catalog JSON for other consumers to vendor,
  and no `catalog_version` on envelopes.
- There is no golden corpus of real error strings run through every production
  matcher (frontend, cloud, MCP) in CI. Matcher semantics (including each rule's
  case sensitivity and first-match ordering) are not yet pinned by a shared test.

## Alternatives considered

**Use the agent knowledge base as the build source.** Rejected. It is private,
so public CI and forks of this repo cannot fetch it, and it would publish
internal fields.

**Keep an agent-only list.** Rejected. It would be another copy that drifts,
which is the failure this ADR exists to stop.

**Create a new shared repo for the catalog.** Rejected. It would have no owner
and no release channel. Vendoring from a commit of this repo already
decouples consumers from frontend releases.

**Use a frontend app release as the export.** Rejected. It would gate backend
ids on UI release timing.
