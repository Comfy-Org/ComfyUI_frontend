# ADR-PLATFORM-BROWSER-browser-and-deployment-constraints: Browser and deployment constraints in app infrastructure

Date: 2026-12-05

## Status

Accepted

## Context

Several low-level helpers are shaped by browser behaviour, hosting setups, or
telemetry grouping rather than by our own design. These records were moved out
of code comments when the repository adopted a no-comments policy.

## Decision

### `App.vue` preload errors

`vite:preloadError` fires when a dynamic import fails, usually from stale
chunks after a deploy (see Vite's "load error handling" guide). Failures are
reported, but no toast is shown: third-party custom node extensions trigger
this often (bare `vue` imports, wrong relative paths to scripts/app.js,
missing core dependencies). Those are plugin bugs, and a generic error toast
alarms users without telling them what to do.

### `assert`

Reporters forward `message` to external telemetry, which groups and
deduplicates by it. The message must be a static description of the
invariant. Diagnostic values go in `context`.

### `installTranslationSafeDomOps`

Browser page translation moves or detaches text nodes that Vue still
references, which makes `insertBefore` throw. The patch makes `insertBefore`
tolerate such reference nodes.

### `isCanvasGestureWheel`

On macOS trackpads, `ctrl/meta + wheel` (pinch) triggers page zoom, which
pushes fixed-position UI such as the actionbar off screen until reload, and a
horizontal-dominant swipe triggers back/forward navigation away from the
workflow. Components that otherwise let the browser scroll natively must still
suppress the default for these gestures. On a tie (`|deltaX| == |deltaY|`,
including idle 0/0 frames) native vertical scroll wins.

### `downloadFile` and `openFileInNewTab`

Cloud assets are served cross-origin (GCS), where an anchor `download`
attribute is ignored, so cloud downloads fetch the asset as a blob first.
Opening a cloud file in a new tab also goes through a blob, because a GCS
redirect would trigger a download instead of displaying the file. The tab is
opened synchronously before the fetch, since browsers block `window.open`
after an `await`, and is navigated to the blob URL when the fetch completes.

### `LogsTerminal`

The logs terminal enforces a minimum of 80 columns so output stays readable
in Colab-sized containers (comfyanonymous/ComfyUI#6396).

### `parseIsoDateSafe`

Some JavaScript `Date` parsers reject fractional seconds that are not exactly
three digits (`10:04:55.6Z`, `10:04:55.6513Z`). The fraction is normalized to
milliseconds before parsing.

### `getBasePath` (router)

Desktop always routes from `/`. Cloud uses Vite's build-time `BASE_URL`. A
self-hosted web build uses `window.location.pathname`, so it works behind a
reverse proxy subpath such as `http://mysite.com/ComfyUI/`.

## Consequences

Removing any of these accommodations reintroduces the behaviour it guards
against: alarming toasts from broken extensions, ungroupable telemetry,
crashes under page translation, lost workflows on trackpad gestures, broken
cloud downloads, cramped Colab logs, invalid dates, or broken proxied routing.
