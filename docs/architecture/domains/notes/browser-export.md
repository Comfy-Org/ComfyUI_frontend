# Browser download and clipboard export (shared technical module) notes

Constraints that code in the `browser-export` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## Cloud downloads

- `downloadFile` fetches cloud assets as a blob first, because they are served cross-origin (GCS), where an anchor `download` attribute is ignored.
- `openFileInNewTab` also goes through a blob for cloud files, because a GCS redirect would trigger a download instead of displaying the file. The tab is opened synchronously before the fetch, since browsers block `window.open` after an `await`, and is navigated to the blob URL when the fetch completes.
