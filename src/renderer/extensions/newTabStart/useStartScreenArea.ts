import { useElementBounding } from '@vueuse/core'
import { computed } from 'vue'

/**
 * The whole canvas area beside the sidebars, including the side panel's
 * space. The start screen and its scrim are laid out against this, so the
 * panel sliding in or out never moves or uncovers them.
 */
export function useStartScreenArea() {
  const area = useElementBounding(
    () => document.getElementById('main-panel')?.parentElement ?? null
  )
  return computed(() => ({
    top: `${area.top.value}px`,
    left: `${area.left.value}px`,
    width: `${area.width.value}px`,
    height: `${area.height.value}px`
  }))
}
