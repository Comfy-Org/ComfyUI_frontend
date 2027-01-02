import { useElementBounding } from '@vueuse/core'
import { computed, watch } from 'vue'

import { useSettingStore } from '@/platform/settings/settingStore'
import { useAgentPanelStore } from '@/workbench/extensions/agent/stores/agent/agentPanelStore'

/** Shared layout column width across chips, search bar and lists. */
export const START_SCREEN_COLUMN = 'max-w-xl'

/** Interactive over the canvas, except while a drag passes through to the canvas. */
export const START_SCREEN_INTERACTIVE =
  'pointer-events-auto group-data-dragging/screen:pointer-events-none'

/** Muted section heading style shared across start screen lists. */
export const SECTION_LABEL = 'm-0 text-sm font-normal text-muted-foreground'

/** Search results listbox element id. */
export const RESULTS_LISTBOX_ID = 'new-tab-start-results'

/** DOM id of the results option at this index in the menu's targets. */
export function resultOptionId(index: number): string {
  return `new-tab-start-option-${index}`
}

/** What Esc does on the start screen, innermost layer first. */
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

/** True for a bare Escape key press with no modifiers or active IME composition. */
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

/** Union of the canvas box and the side panel the start screen hides, never the sidebar. */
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

/** Inline positioning covering the canvas and the side panel hidden by the start screen. */
export function useStartScreenArea() {
  const settingStore = useSettingStore()
  const agentPanel = useAgentPanelStore()
  const canvas = useElementBounding(() =>
    document.getElementById('graph-workspace'),
  )
  watch(() => settingStore.get('Comfy.Sidebar.Location'), canvas.update, {
    flush: 'post',
  })
  const sidePanel = useElementBounding(() =>
    document.getElementById(
      settingStore.get('Comfy.Sidebar.Location') === 'left'
        ? 'last-side-panel'
        : 'first-side-panel',
    ),
  )
  return computed(() => {
    const agentDocked = agentPanel.isVisible && !agentPanel.isOverlay
    const box = startScreenBox(
      toBox(canvas),
      !agentDocked && sidePanel.width.value > 0 ? toBox(sidePanel) : null,
    )
    return {
      top: `${box.top}px`,
      left: `${box.left}px`,
      width: `${box.right - box.left}px`,
      height: `${box.bottom - box.top}px`,
    }
  })
}
