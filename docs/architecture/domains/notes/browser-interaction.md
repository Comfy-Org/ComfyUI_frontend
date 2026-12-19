# Browser input gesture primitives (shared technical module) notes

Constraints that code in the `browser-interaction` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## Browser workarounds

- `installTranslationSafeDomOps` makes `insertBefore` tolerate detached reference nodes, because browser page translation moves or detaches text nodes that Vue still references.
- `isCanvasGestureWheel`: on macOS trackpads `ctrl/meta + wheel` (pinch) triggers page zoom, which pushes fixed UI such as the actionbar off screen until reload, and a horizontal-dominant swipe triggers back/forward navigation away from the workflow. Components that otherwise let the browser scroll natively must still suppress the default for these gestures.
- Without `ctrl/meta`, `isCanvasGestureWheel` lets native vertical scroll win on a tie (`|deltaX| == |deltaY|`, including idle 0/0 frames).
- The shared `parseUrl` wraps `new URL` in try/catch because `URL.parse` is missing on Chrome < 126 and Safari < 18.

## Pointer gestures

- Press duration never turns a click into a drag; only pointer movement does.
