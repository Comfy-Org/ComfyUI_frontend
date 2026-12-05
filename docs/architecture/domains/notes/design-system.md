# Shared UI component library notes

Constraints that code in the `design-system` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## Images

- `useImageQuiet` stops vueuse from forwarding image errors to `globalThis.reportError`. Broken images are expected, and the `error` ref still exposes them.

## Class merging

- The `cn` merge config in `tailwind-utils` registers `max-h-none` in the `max-h` group, because tailwind-merge does not know it and `max-h-[80vh] max-h-none` would both survive. Upgrading tailwind-merge should re-check whether the custom group is still needed.
