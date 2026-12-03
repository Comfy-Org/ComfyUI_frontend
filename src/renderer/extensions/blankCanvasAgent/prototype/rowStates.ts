import { computed } from 'vue'

import { usePrototypeStates } from './prototypeStates'

/**
 * Hover and active fills for start screen rows.
 *
 * Version B's default tints the foreground: the start screen surface changes
 * with the scrim, and a foreground tint darkens in light and lightens in dark
 * over any surface. Muted (muted/50 hover, muted active) was picked for
 * light-mode contrast at the 50% scrim, but at 20% its hover sits only a few
 * grey levels off the surface. Version A keeps Muted.
 *
 * Version B's workflow tile is bg-secondary, the fill Job History and Assets
 * use for row thumbnails. Version A keeps the foreground/10 tint from
 * resultRowLeadingClass.
 */
export function useRowStates() {
  const { version, rowStates } = usePrototypeStates()
  return computed(() => {
    const isB = version.value === 'b'
    const fills =
      isB && rowStates.value === 'tint'
        ? {
            hover: 'hover:bg-foreground/5',
            active: 'bg-foreground/10 hover:bg-foreground/10'
          }
        : { hover: 'hover:bg-muted/50', active: 'bg-muted hover:bg-muted' }
    return {
      ...fills,
      // In dark, a hovered row is about the charcoal of bg-secondary, so
      // the tile tints the foreground while its row is hovered or active,
      // stacking on the row's own tint to stay a step apart.
      tile: isB
        ? 'bg-secondary group-hover/row:bg-foreground/10 group-data-active/row:bg-foreground/10'
        : undefined
    }
  })
}
