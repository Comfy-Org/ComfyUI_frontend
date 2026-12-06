# Prompt authoring notes

Constraints that code in the `prompt-authoring` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## Attention editing

- `editAttention` treats `HH:MM` at the start of the text or preceded by whitespace as a time and any other `:number` suffix as a weight.
- `editAttention` uses the deprecated `execCommand('insertText')` on purpose, because it is the only way to keep the textarea's native undo stack.
