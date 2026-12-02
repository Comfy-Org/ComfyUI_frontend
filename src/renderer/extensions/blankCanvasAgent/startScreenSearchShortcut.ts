import { computed, ref, watch } from 'vue'

import { useKeybindingStore } from '@comfyorg/keybindings/keybindingStore'

import { useShellTreatment } from './prototype/shellTreatment'

export const FOCUS_START_SCREEN_SEARCH = 'Comfy.BlankCanvas.FocusSearch'

const focusRequests = ref(0)

function isTypingElsewhere(): boolean {
  const active = document.activeElement
  if (!(active instanceof HTMLElement)) return false
  if (active.closest('[data-testid="blank-canvas-agent"]')) return false
  return (
    active.tagName === 'INPUT' ||
    active.tagName === 'TEXTAREA' ||
    active.isContentEditable
  )
}

/**
 * Focuses the start screen search. Does nothing when the start screen is not
 * showing, or while the user is typing in another field.
 */
export function focusStartScreenSearch(): void {
  if (!useShellTreatment().startScreenShown.value) return
  if (isTypingElsewhere()) return
  focusRequests.value++
}

export function onStartScreenSearchFocusRequest(focus: () => void): void {
  watch(focusRequests, focus)
}

/** The keys bound to the command now, so the hint follows a rebind. */
export function useStartScreenSearchCombo() {
  const keybindingStore = useKeybindingStore()
  return computed(
    () =>
      keybindingStore.getKeybindingByCommandId(FOCUS_START_SCREEN_SEARCH)?.combo
  )
}
