import { useElementBounding } from '@vueuse/core'
import { computed } from 'vue'

import { useSettingStore } from '@/platform/settings/settingStore'

export const START_SCREEN_COLUMN = 'max-w-xl'

export const START_SCREEN_INTERACTIVE =
  'pointer-events-auto group-data-dragging/screen:pointer-events-none'

export const SECTION_LABEL = 'm-0 text-sm font-normal text-muted-foreground'

export const RESULTS_LISTBOX_ID = 'new-tab-start-results'

export function resultOptionId(index: number): string {
  return `new-tab-start-option-${index}`
}

export type StartScreenEscape = 'ignore' | 'closeMenu' | 'dismiss'

export function startScreenEscape({
  handled,
  fromStartScreen,
  menuOpen,
  modalOpen,
}: {
  handled: boolean
  fromStartScreen: boolean
  menuOpen: boolean
  modalOpen: boolean
}): StartScreenEscape {
  if (handled || modalOpen || !fromStartScreen) return 'ignore'
  return menuOpen ? 'closeMenu' : 'dismiss'
}

export function isPlainEscape(event: KeyboardEvent): boolean {
  return (
    event.key === 'Escape' &&
    !event.isComposing &&
    event.keyCode !== 229 &&
    !event.altKey &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.shiftKey
  )
}

interface Box {
  left: number
  top: number
  right: number
  bottom: number
}

export function startScreenBox(canvas: Box, sidePanel: Box | null): Box {
  if (!sidePanel) return canvas
  return {
    left: Math.min(canvas.left, sidePanel.left),
    top: Math.min(canvas.top, sidePanel.top),
    right: Math.max(canvas.right, sidePanel.right),
    bottom: Math.max(canvas.bottom, sidePanel.bottom),
  }
}

function toBox(bounds: ReturnType<typeof useElementBounding>): Box {
  return {
    left: bounds.left.value,
    top: bounds.top.value,
    right: bounds.right.value,
    bottom: bounds.bottom.value,
  }
}

export function useStartScreenArea() {
  const settingStore = useSettingStore()
  const canvas = useElementBounding(() => document.getElementById('main-panel'))
  const sidePanel = useElementBounding(() =>
    document.getElementById(
      settingStore.get('Comfy.Sidebar.Location') === 'left'
        ? 'last-side-panel'
        : 'first-side-panel',
    ),
  )
  return computed(() => {
    const box = startScreenBox(
      toBox(canvas),
      sidePanel.width.value > 0 ? toBox(sidePanel) : null,
    )
    return {
      top: `${box.top}px`,
      left: `${box.left}px`,
      width: `${box.right - box.left}px`,
      height: `${box.bottom - box.top}px`,
    }
  })
}
