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
 * The workflow tile defaults to bg-secondary in version B, the fill Job
 * History and Assets use for row thumbnails. The other option, and version A,
 * use the foreground/10 tint from resultRowLeadingClass.
 */
export function useRowStates() {
  const { version, rowStates, tile } = usePrototypeStates()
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
      tile: isB && tile.value === 'secondary' ? 'bg-secondary' : undefined
    }
  })
}
