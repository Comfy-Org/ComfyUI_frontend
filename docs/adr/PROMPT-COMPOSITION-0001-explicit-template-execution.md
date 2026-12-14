# ADR-PROMPT-COMPOSITION-0001: Explicit prompt template execution

Date: 2026-12-05

## Status

Proposed

## Context

NKD Prompt Variables combines text editing with graph dependencies, list expansion, saved fragments, and model-specific syntax assistance. These capabilities have different owners. Treating all of them as textarea enhancements would hide execution semantics in browser state and leave direct API callers with different results.

Existing native work already covers declarative editor contributions and literal snippets. Ordinary string widgets and dynamic prompts must retain their contracts. The agent composer has semantic references, but its chat payload is not a node input contract.

## Decision

Propose a native Prompt Template node for composition. The backend owns evaluation, output cardinality, seeded choices, and validation. Graph inputs remain explicit dependencies. The frontend edits the node through established widget mutation and history ownership; it does not replace arbitrary widget serializers.

Variable identity is separate from its display label. A workflow embeds the values it needs from a saved library. Library updates require explicit adoption and never change existing workflow execution silently. A missing required value produces an actionable error rather than disappearing from the prompt.

Keep autocomplete, literal snippet insertion, hints, and token counts in the existing widget augmentation work. Model-specific guidance needs an explicit capability contract from the node or backend. Unknown or ambiguous consumers remain plain text or require a manual profile. A syntax token alone is not a media binding.

The experiment uses a dedicated DevTools Python node with local scalar variables only. It stores the text and variable records together as a JSON string in the existing widget-value store. Python resolves references once and emits a normal STRING, so API callers execute the same document without browser-side lowering. Missing references fail execution; empty values remain valid. Connected STRING inputs use the backend's existing autogrow input group: a link to `text_N` fills `[[text_N]]`, and a local variable with the same ID fails execution rather than silently winning.

A variable can opt into batch variation: each non-empty line of its value becomes one item, and the node emits one prompt per item through ComfyUI's list output, so downstream nodes run once per prompt. The longest list among referenced, non-random variables sets the count. Each variable chooses how it fills prompts past its own length: hold its last line, cycle back to the first, or pick a seeded random line. A connected list input holds its last item. A repeated reference uses one pick per prompt. A variable without a batch policy keeps its whole value, newlines included. Runs larger than 64 prompts fail instead of silently truncating. The seed is an ordinary seed widget, so the existing control-after-generate policy decides the next run's seed; the editor preview cannot reproduce random picks and leaves those references unresolved. Batch policy lives in the document rather than the reference spelling, unlike NKD's `{name:c}` suffixes, so renaming or retyping a reference cannot change how it expands.

Saved variables live in one per-user library file shared by every workflow, keyed by a name of letters, numbers, `-` and `_`. Inserting a saved variable, from the chip row's menu or by typing `@`, copies it into the document as an ordinary local variable that records its library name. Python resolves the copy like any other local variable, so a shared workflow runs without the library, and editing the copy changes only that node. Saving writes the copy's current value back to the library. A copy whose library value has since changed offers to take the new value but never takes it on its own. Renaming or deleting an entry from the menu relinks or unlinks only the copies in the open prompt; copies in other workflows keep their values and simply lose the link, so neither action can change what any workflow runs. A rename onto an existing name is refused rather than merging the two. NKD stores the same per-node copy, but in a separate widget instead of the variable list.

One reusable editor serves the Vue node, its expanded dialog, and standalone hosts. The node adapter uses shared widget history; the editor owns only transient selection and disclosure state. No entity class gains prompt-composition state. The DevTools node is also an output node so the resolver can be tested without loading a model.

An optional manual model reference format, such as MiniMax H3 `<Picture 1>` or partner `@Image1`, highlights, completes and range-checks that model's reference spelling. The document stores the choice so it survives reload and history. It is editor guidance only: Python ignores it, the text is never rewritten between formats, and a recognized token does not prove that the media is connected. Inferring the format from the consuming node needs the capability contract above.

The temporary double-bracket notation and unversioned document are experimental, not a public extension contract. Production design must choose a versioned representation with literal escaping. The current widget requires the Vue node renderer; classic rendering and collaboration are not validated.

## Consequences

An extra node and explicit wiring make execution dependencies visible and allow the same evaluation through the UI and headless API. Frontend-only samples cannot predict unresolved upstream values. The UI must distinguish sample, stale, and authoritative executed output.

Batch variation produces aligned lists, not combinations: all-combinations expansion stays out of scope because its size grows multiplicatively. Random picks come from Python's seeded generator, so the same seed and document reproduce the same batch only on the same resolver version.

Media inserted through drag-and-drop must create the same durable graph binding as wired media. Renaming or reordering inputs cannot silently change which asset a reference names. Upload errors leave the graph unchanged. Clipboard, undo, IME, collaboration, and read-only behavior need real-app verification across supported editors before release.

## Alternatives considered

Enriching every string widget with runtime templates is convenient but requires universal dependency, serialization, and cardinality contracts. A frontend-only rewrite cannot provide those contracts to headless callers. Reconsider this option only with backend-owned expression inputs.

A standalone rich-text prompt application duplicates editor ownership and makes node integration harder. Reusing the agent composer's payload would couple generation to chat semantics. Use the existing editor host and design-system controls instead.

Porting NKD wholesale would also import its silent missing-value substitution, whitespace normalization, and extension-specific workarounds. Native behavior should preserve literal text and expose errors. This proposal uses independently implemented behavior, not copied NKD source.

## Related work

- [Declarative widget augmentations](https://linear.app/comfyorg/issue/FRONT-4065)
- [Prompt autocomplete](https://linear.app/comfyorg/issue/FRONT-4519)
- [Reusable literal snippets](https://linear.app/comfyorg/issue/FRONT-4520)
- [NKD discussion](https://comfy-organization.slack.com/archives/C08J80JST8C/p1796479802493109)
