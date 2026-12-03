import { computed } from 'vue'

import { usePrototypeStates } from './prototypeStates'

const TINT = {
  eight: {
    hover: 'hover:bg-foreground/8',
    active: 'bg-foreground/12 hover:bg-foreground/12'
  },
  five: {
    hover: 'hover:bg-foreground/5',
    active: 'bg-foreground/10 hover:bg-foreground/10'
  }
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
 * about the same charcoal as secondary, so the default hover is /8 to sit
 * clearly lighter than the tile. Version A keeps the foreground/10 tile from
 * resultRowLeadingClass.
 */
export function useRowStates() {
  const { version, rowStates, rowHover } = usePrototypeStates()
  return computed(() => {
    const isB = version.value === 'b'
    const fills =
      isB && rowStates.value === 'tint'
        ? TINT[rowHover.value]
        : { hover: 'hover:bg-muted/50', active: 'bg-muted hover:bg-muted' }
    return { ...fills, tile: isB ? 'bg-secondary' : undefined }
  })
}
