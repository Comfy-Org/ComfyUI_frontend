# Embedded workflow metadata readers (shared technical module) notes

Constraints that code in the `media-metadata` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## Test fixtures

- Embedded-metadata fixtures come from `scripts/generate-embedded-metadata-test-files.py`; the NaN variants embed only an API prompt with bare `NaN`/`Infinity`, so loading them goes through prompt parsing.

## MP4 / ISOBMFF

- `IsobmffBoxContentRange` is a half-open `[start, end)` byte range, `null` when the box is not found; `findIsobmffBoxByType` returns the content after the box header, while `findTopLevelMetadataBox` returns the whole box including its header.
- The MP4 reader also reads classic `ilst` items such as `©cmt` from files without a `keys` box.
- VideoHelperSuite output from before January 2026 stores the whole metadata dict as one JSON `comment`, with `prompt` itself a JSON string; the reader uses it only when the file has no own workflow/prompt keys, so older videos keep loading their workflows.
