# Workflow sharing notes

Constraints that code in the `workflow-sharing` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## ComfyHub publishing

- Changing the thumbnail type in the publish wizard keeps existing thumbnail URLs; they stay inert until the type matches again.
- For `imageComparison`, `thumbnailUrl` is the "before" image, because it is the backend's primary `thumbnail_url`.
- Published workflow names are stripped of path separators and control characters, because they are later used in file paths.
