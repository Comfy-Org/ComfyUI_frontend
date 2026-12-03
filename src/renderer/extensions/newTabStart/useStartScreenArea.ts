import { useElementBounding } from '@vueuse/core'
import { computed } from 'vue'

/** The canvas area beside the sidebars, side panel space included. */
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
