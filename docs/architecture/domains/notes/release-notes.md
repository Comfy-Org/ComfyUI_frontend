# Release notes notes

Constraints that code in the `release-notes` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## Version comparison

- `releaseStore.compareVersions` treats a non-semver current version (a git hash) as older than any different release version. This applies only to surfaces that do not require comparable versions, today the legacy-desktop release toast and `shouldShowUpdateButton`; the red dot and What's New popup require comparable semver (ADR-UPDATES-NOTIFICATIONS-version-update-messages-are-gated-by-capability-not-distribution), so a git-hash install gets neither, except on Cloud, where `shouldShowPopup` skips the version check when the current version is not valid semver and can show the popup for a recent release.

## Rendering release content

- The release toast and the What's New popup bind `renderMarkdownToHtml` output as HTML without sanitizing again, because `renderMarkdownToHtml` already runs DOMPurify; the HTML they build themselves (the fallback text and the empty-content paragraph) goes through `DOMPurify.sanitize` explicitly.
