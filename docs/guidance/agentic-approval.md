# The agentic approval bar

What a change must show before an agent may approve it, and what an agent must never approve
alone. This exists so the bar lives in the repository rather than in one reviewer's head, and so an
implementing agent can aim at it directly instead of discovering it during review.

It applies when **an agent is the approving reviewer**. A human approver may waive any of it; that
is what human judgement is for. Nothing here replaces a human review, and nothing here is a
substitute for knowing whether the change should exist at all.

## The five requirements

A change that an agent approves must satisfy all five. Each is phrased so a reviewer can answer it
from the diff and the repository, without asking the author.

### 1. It follows the repository's own written guidance

Consult every relevant source below. This is not permission to follow a derived check when it
conflicts with an accepted decision:

1. `AGENTS.md` nearest the changed files, then the root one.
2. Applicable accepted ADRs, as required by the root `AGENTS.md`.
3. `docs/guidance/` for the domain being touched.
4. The relevant lenses in `.agents/checks/`, which are reviewer-facing forms of the above.

Evaluate these sources as they exist on the base revision. A PR cannot lower its own approval bar by
editing an instruction or review rule in the same diff; those governance changes require human
review. Proposed ADRs describe design direction rather than an accepted decision.

If an accepted ADR and the current implementation disagree, flag the divergence in review.
The code alone does not supersede the decision. Bring the change into compliance, or record the
replacement decision and update the stale ADR before approval. An edit to an ADR is not by itself
evidence that the implementation follows the agreed decision.

### 2. Verification: the change does what it claims, checked black-box and sceptically

The PR says what it does. The reviewer's job is to disbelieve that and look.

- Identify the **claim**: what user-visible or caller-visible behaviour is supposed to be different
  after this change?
- Find the **evidence** for that specific claim: a test that fails without the change, a recording,
  a reproduction, output. Not a description of evidence — the evidence.
- Judge the claim's **materiality**. A proof that something immaterial happens is not verification.
  If the change's stated purpose is satisfied by code that does nothing observable, that is a
  finding, not an approval.
- Prefer checking from outside: what does a user or a caller see? Internal consistency between the
  diff and its own tests is the weakest form of evidence, because both come from the same author.

### 3. Tests appropriate to the risk, at the cheapest layer that would catch it

A new or changed behavioural contract needs a test appropriate to its risk. A regression needs a
test that would have caught it. Follow `docs/guidance/testing-principles.md` and choose the smallest
test level that proves the caller- or user-visible behaviour.

End-to-end coverage is the most expensive and the most fragile layer. Read
`browser_tests/README.md` before adding to it, including its flake-prevention section. **A flaky
test that turns `main` red is a worse outcome than the regression it was written to prevent** — we
have had both, and the red `main` cost more.

### 4. Detectability: if this breaks later, would we find out?

Ask it explicitly of every change: _if this code starts failing, is wrong in a case we did not
think of, or is contradicted by a later change — how would we know?_

Acceptable answers are a failing test, an error report, a log line someone reads, a lint rule, a CI
check, or a metric with an owner. "Someone would notice" and "the user would report it" are not
answers. **If there is no answer, the change should add one.** This matters most where an agent
wrote the code and an agent approved it, because then no human has looked at it and nobody is
watching for its failure modes.

### 5. Minimal, and built on what already exists

- The change should satisfy **today's** invariants, not anticipated ones.
- Where it needs an abstraction, it must conform to a **concrete, reachable reference
  implementation that exists right now** in merged code. If the only reference is an unmerged
  branch or PR, wait for it to land or escalate to a human. A pattern that exists only in the diff
  is an invention.
- Otherwise, follow what the repository already does.
- Check for re-invention: does a helper, composable, store or fixture for this already exist? Is the
  shared abstraction being used as intended, or worked around?

## What an agent must not approve alone

Escalate to a human rather than approving, regardless of the five:

- A change whose **purpose** is unclear, or which looks like it solves a problem nobody has. An
  agent can confirm that code matches its description; it cannot confirm that the described thing
  was worth doing. This is the failure mode most worth catching.
- A change crossing a trust, billing, authentication or data-retention boundary.
- A change to the rules that govern implementation or review, including this file, `AGENTS.md`,
  `docs/guidance/`, `.agents/checks/`, review prompts or `CODEOWNERS`.
- A dependency or supply-chain change, including package manifests, lockfiles, workspace catalogs,
  patches or install scripts.
- A change to CI, release, deployment or quality-gate configuration, where the blast radius is every
  open PR or where the change can weaken its own validation.
- A change that deletes or weakens an existing test, guard, assertion or wait.
- A one-way door: a migration, a public API change, or anything whose rollback is not obvious.

## For whoever writes the review prompts

Two notes, learned from running this:

- **Conformance findings are cheap to produce and expensive to read.** An approval withheld over
  taste trains authors to skim reviews. A conformance finding should name the rule it comes from
  and where that rule is written, or it should not block. Security, correctness and data-loss
  findings may block without a written conformance rule.
- **Do not restate what unchanged lint and CI checks demonstrably enforce.** If `oxlint`, Fallow,
  `knip` or `follower-invariants` actually covers the finding and its configuration is unchanged, a
  reviewer repeating it adds noise and nothing else. Several lenses in `.agents/checks/` already
  exclude machine-enforced findings. Apply the rule consistently when maintaining them.
