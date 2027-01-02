---
name: delete-comment
description: Purges code comments from a part of the codebase under the no-comments policy, classifying each as tautology, excuse, stale, or decision record, filing issues for excuses and moving decisions into ADRs or domain notes. Use for /delete-comment, when shrinking the comfy/no-comments suppression baseline, or when asked to delete the comments in an area.
---

# Delete comments

Comments are not allowed in this repository except machine instructions with
no prose after them (`oxlint-disable-next-line`, `@ts-expect-error`,
`fallow-ignore-next-line`, `@vitest-environment`, `@deprecated`, `/*!` licence
notices; the full list is `MACHINE_INSTRUCTIONS` in
`tools/oxlint-plugins/noComments.ts`). A `@ts-expect-error` in a test keeps
the compiler error it asserts after it. `comfy/no-comments` (oxlint) and
`template-comments/no-template-comments` (ESLint) enforce it. The comments
that remain are counted in `oxlint-suppressions.json`; this procedure shrinks
that baseline.

One kind of comment is exempt instead of suppressed: JSDoc on an exported
symbol in a file reachable from the `@comfyorg/comfyui-frontend-types` entry. The rule
derives the scope from the types build itself, so it needs no upkeep: exports
of the files `src/types/index.ts` reaches under `tsconfig.types.json`, plus
`declare global` and `declare module` blocks in other files that config
includes (see `tools/oxlint-plugins/publishedTypes.ts`). Line
comments, block comments and non-exported JSDoc in the same files are still
reported, and exported JSDoc anywhere else is too.

## Published-types JSDoc

The rule cannot judge whether an exempt JSDoc earns its place, so a reviewer
applies this test to every exported JSDoc added or changed in those files,
and this procedure applies it to the existing ones when its scope covers
them. Custom nodes depend on these names, so renaming a symbol to say its
contract would break them; the JSDoc stands in for that rename and nothing
else.

- **Delete** it when the name, parameters and type already say what it says:
  "Size of the group" on `size`, a restated signature, `@param x the x`.
- **Keep** it only for a contract the name and type cannot show: units,
  coordinate space, a side effect, what `null` or `-1` means, ordering, or
  which object owns or may mutate the value. Trim the rest of the JSDoc.
- `@deprecated` and its replacement pointer always stay.
- When the contract could be made self-explanatory without breaking custom
  nodes (a branded unit type, a well-named alias with the old name
  deprecated), say so in the PR description or an issue instead of keeping
  more prose.

`comment-purge.ts` does not list exempt JSDoc, so review it in the files
themselves.

## 1. List the comments in scope

```sh
pnpm exec tsx scripts/comment-purge.ts list <path>... > /tmp/comments.tsv
```

Each row is `file<TAB>line<TAB>"comment text"`. Pass directories or files.
It skips files that `.oxlintrc.json` ignores or where an override turns
`comfy/no-comments` off.

## 2. Classify every comment

Read each comment with the code around it. For a scope above a few hundred
comments, split it by directory and give each part to a subagent with this
section and the list as its brief; tell it to read only, and to return one
row per comment plus its issue, ADR and notes drafts.

| Category        | Meaning                                                                                                                                                          | Action                                              |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| Tautology       | Repeats what the code, a name, a type, a test title or an assertion already says; step narration; section dividers; JSDoc paraphrasing a signature               | Delete                                              |
| Excuse          | Lets a hacky, temporary or fragile implementation get by: workarounds, TODO/FIXME, "for now", suppression reasons, casts, sleeps, swallowed errors, legacy shims | Delete, and file an issue to fix the implementation |
| Stale           | Refers to code, behaviour, files or plans that no longer exist; commented-out code                                                                               | Delete                                              |
| Decision record | An important, non-obvious decision a maintainer cannot read off the code: an invariant, an external constraint, why one approach beat a plausible alternative    | Delete, and move it into an ADR or domain notes     |

Prefer excuse over decision when the code it defends is a shortcut someone
should fix. Prefer decision over tautology only when the reason cannot be
recovered from the code.

- **Issues.** Group excuses that one fix resolves. File them in Linear team
  FRONT as sub-issues of FRONT-4624, state Backlog, labels `tech-debt` and
  `Comfy-Org/ComfyUI_frontend`. Quote the comment that admitted the hack,
  since it will no longer exist, and name files and symbols, not line numbers.
- **ADRs or notes.** Write an ADR only for a decision that passes the
  three-part test in the root `AGENTS.md`, one short ADR per decision, and
  run `pnpm adr:check`. Never edit an accepted ADR to add to it. Every other
  decision record is a constraint: add it as a bullet to
  `docs/architecture/domains/notes/<domain-id>.md` for the domain whose
  catalog record claims the code (`pnpm architecture:catalog`). Code the
  catalog does not claim, such as `apps/billing-web`, goes to the domain
  whose behaviour it implements (`billing.md`); only build, lint and
  dev-server tooling goes to `repository-tooling.md`.
- **Attribution.** A comment that credits copied third-party code moves to
  `THIRD_PARTY_NOTICES.md`. A licence text that must ship with the code
  stays as a `/*!` comment.

## 3. Express before deleting

Deleting a comment deletes what it said. Before any comment goes, ask what it
tells a reader that the code does not: a unit, a coordinate space, what `null`
means, why an ordering matters, which browser or vendor misbehaves, that a
value is a lie. When it says something, put that into the code first:

- Rename the symbol so its name says it.
- Extract a named function. A vendor or platform workaround gets a function
  named after what it works around.
- Tighten the type: a branded unit, a literal union, a non-null return.
- Add or rename a test. In tests the comment becomes a `test.step` name, an
  `it` title or an assertion message.

Delete only when nothing is left to express; a decision record that code
cannot carry moves as step 2 says. For an excuse, fix the shortcut instead of
filing its issue when the fix fits in the same small change. Deleting the
warning and keeping the shortcut is the worst outcome:
`output_node: false, // This is a lie (to satisfy the interface)` in
`src/extensions/core/groupNode.ts`, deleted alone, keeps the lie and loses the
warning.

`comment-purge.ts delete` removes every comment in its paths, so express
first, then run it, and read its diff for any comment whose information has
not landed somewhere. Subagents that classify also return the expression for
each comment that needs one.

## 4. Delete

```sh
pnpm exec tsx scripts/comment-purge.ts delete <path>...
git diff --name-only -- <path>... | xargs -r pnpm exec oxfmt --write
pnpm exec oxlint --prune-suppressions
```

The script deletes every reported comment and keeps the directive of a
machine instruction while dropping its prose. It covers script comments only, Vue
`<script>` blocks included. For template comments, run
`pnpm exec eslint --rule '{"template-comments/no-template-comments":"error"}' <vue files>`
and delete each `<!-- -->` and template-binding comment it reports by hand. Then run `pnpm lint:unstaged:fix`,
the typecheck that covers the paths, and the unit tests for the paths.

Two lint rules read comments and fail once they are gone:

- `no-empty` reports a block that only held a comment. Restructure the code;
  for an empty `catch`, file an issue (swallowed errors are excuses) and let
  `oxlint --suppress-all` record it, then check that the suppressions diff only
  adds `no-empty` entries.
- `no-fallthrough` reads `// falls through`; that exact text is a machine
  instruction and is kept.

## 5. Report

Give the count per category, the issues filed, the ADRs and notes written,
the lines removed (`git diff --shortstat`), and how many comments remain in
`oxlint-suppressions.json` under `comfy/no-comments`.
