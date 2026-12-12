# Shared UI component library notes

Constraints that code in the `design-system` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## Images

- `useImageQuiet` stops vueuse from forwarding image errors to `globalThis.reportError`. Broken images are expected, and the `error` ref still exposes them.

## Component props

- `CanvasBanner`'s `accent` takes a Tailwind left-border colour class such as `border-l-success`; it stays typed `string` because a caller builds it from a widened object literal.
- `TextTicker`'s `speed` is in pixels per second.
- `anchorAt`'s `focus` point is relative to the scroller's top-left corner, not the viewport.
- `SelectItem`'s `reserveIndicator` keeps the check's column on unchecked items too, so text that ends at the right edge lines up.

## Theme tokens

- `themeSchema` lists the theme variables a palette may override: the shadcn/tweakcn variable contract plus the node-layer tokens, so its non-node keys follow that external contract.
- In the Stripe Elements theme, selection (radio, selected label, accordion highlight) uses the theme-aware foreground instead of brand blue, and `colorSuccess` uses the `--primary` token of the pricing table's "Save 20%" pill, so every deal or discount badge shares one accent.

## Class merging

- The `cn` merge config in `tailwind-utils` registers `max-h-none` in the `max-h` group, because tailwind-merge does not know it and `max-h-[80vh] max-h-none` would both survive. Upgrading tailwind-merge should re-check whether the custom group is still needed.
