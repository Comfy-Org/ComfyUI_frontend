# ADR-ERROR-CATALOG-one-catalog-id-for-every-run-error-surface: One catalog id for every run-error surface

Date: 2026-11-19

## Status

Accepted

## Context

Implementation is partial; see "Not built yet".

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
`runtimeErrorMatcher.ts`, `runtimeErrorCopy.ts` and `catalogI18n.ts` define it,
together with ids declared in the other resolvers there (for example the missing
node ids). Export the catalog IDs those resolvers emit, including the IDs
produced by mapping validation types from `src/utils/executionErrorUtil.ts`. For
example, `required_input_missing` resolves to the catalog ID `missing_connection`.
Every consumer uses its ids: the error dialog, the cloud agent, MCP tools and
analytics.

**One semantic record per id.** The catalog entry is the only published record
of who can fix the error (`owner`), whether a retry helps (`retry`), the default
for whether the cause is known (`cause_known`), the next-step keys and the
charge policy. Locale copy and agent prose render that record. They never
define or override it.

**Ownership is split.** This repo owns the home of the ids, the user copy and
the UI actions. The team that produces an error owns what it means and its
backend policy (`retry`, charge), and approves changes to those values.

These values are defaults per id. Whether one run was charged, refunded or is
safe to retry comes from the server. Consumers never infer it from the default,
and a missing fact stays unknown, consistent with
`API-SERVER-FACTS-server-facts-are-rendered-not-derived.md`.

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
private and keyed by the same ids. This repo publishes identity, semantic policy
(including charge policy) and user copy. The agent's knowledge base owns prose
for the model and renders the catalog's record without overriding its policy.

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

Related: `AGENT-ERRORS-error-reports-travel-as-files.md` decides how the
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
