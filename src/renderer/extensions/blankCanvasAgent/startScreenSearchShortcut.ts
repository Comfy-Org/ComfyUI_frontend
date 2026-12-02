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

function isMac(): boolean {
  return /Mac|iPhone|iPad/.test(navigator.userAgent)
}

/**
 * The bound keys as one hint, such as "⌘ /" on Mac or "Ctrl /" elsewhere,
 * read from the registered keybinding so it follows a rebind.
 */
export function useStartScreenSearchHint() {
  const keybindingStore = useKeybindingStore()
  return computed(() => {
    const combo = keybindingStore.getKeybindingByCommandId(
      FOCUS_START_SCREEN_SEARCH
    )?.combo
    if (!combo) return undefined
    return combo
      .getKeySequences()
      .map((key) => (key === 'Ctrl' && isMac() ? '⌘' : key))
      .join(' ')
  })
}
