# Frontend version compatibility notes

Constraints that code in the `version-compatibility` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## Version comparison

- The backend reports PEP 440 versions; `versionCompatibilityStore` uses `coerce` to strip suffixes before semver comparison, so a post-release alone (`0.4.0.post1` vs `0.4.0`) is not reported as outdated.
- `comfyui-frontend-package` is skipped, because the dedicated frontend warning already covers it using the running bundle's version, not the installed pip version.
