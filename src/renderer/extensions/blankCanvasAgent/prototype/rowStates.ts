import { computed } from 'vue'

import { usePrototypeStates } from './prototypeStates'

const TINT = {
  hover: 'hover:bg-foreground/8',
  active: 'bg-foreground/12 hover:bg-foreground/12'
} as const

/**
 * Hover and active fills for start screen rows.
 *
 * Version B's default tints the foreground: a tint darkens in light and
 * lightens in dark over any surface. Muted (muted/50 hover, muted active) was
 * picked for light-mode contrast behind the old 50% scrim, but without it the
 * hover sits only a few grey levels off the surface. Version A keeps Muted.
 *
 * Version B's workflow tile is bg-secondary in every state, the fill Job
 * History and Assets use for row thumbnails. In dark, a /5 hover lands on
 * about the same charcoal as secondary, so the hover is /8 to sit
 * clearly lighter than the tile. Version A keeps the foreground/10 tile from
 * resultRowLeadingClass.
 */
export function useRowStates() {
  const { version, rowStates } = usePrototypeStates()
  return computed(() => {
    const isB = version.value === 'b'
    const fills =
      isB && rowStates.value === 'tint'
        ? TINT
        : { hover: 'hover:bg-muted/50', active: 'bg-muted hover:bg-muted' }
    return {
      ...fills,
      tile: isB ? 'bg-secondary' : undefined,
      // A row with a second line is 50px (20 + 2 + 16 of text, plus 12 of
      // padding); a one-line row is tile-bound at 48px. One height for both
      // keeps the sections below still when the rows change.
      minHeight: isB ? 'min-h-12.5' : undefined
    }
  })
}
