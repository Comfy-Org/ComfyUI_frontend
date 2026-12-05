import { useElementBounding } from '@vueuse/core'
import { computed } from 'vue'

import { useSettingStore } from '@/platform/settings/settingStore'

interface Box {
  left: number
  top: number
  right: number
  bottom: number
}

/** The box covering the canvas and the side panel the start screen slides away, never the sidebar. */
export function startScreenBox(canvas: Box, sidePanel: Box | null): Box {
  if (!sidePanel) return canvas
  return {
    left: Math.min(canvas.left, sidePanel.left),
    top: Math.min(canvas.top, sidePanel.top),
    right: Math.max(canvas.right, sidePanel.right),
    bottom: Math.max(canvas.bottom, sidePanel.bottom)
  }
}

/** The canvas area the start screen covers, including the space of the side panel it hides. */
export function useStartScreenArea() {
  const settingStore = useSettingStore()
  const canvas = useElementBounding(() => document.getElementById('main-panel'))
  const sidePanel = useElementBounding(() =>
    document.getElementById(
      settingStore.get('Comfy.Sidebar.Location') === 'left'
        ? 'last-side-panel'
        : 'first-side-panel'
    )
  )
  return computed(() => {
    const box = startScreenBox(
      {
        left: canvas.left.value,
        top: canvas.top.value,
        right: canvas.right.value,
        bottom: canvas.bottom.value
      },
      sidePanel.width.value > 0
        ? {
            left: sidePanel.left.value,
            top: sidePanel.top.value,
            right: sidePanel.right.value,
            bottom: sidePanel.bottom.value
          }
        : null
    )
    return {
      top: `${box.top}px`,
      left: `${box.left}px`,
      width: `${box.right - box.left}px`,
      height: `${box.bottom - box.top}px`
    }
  })
}
