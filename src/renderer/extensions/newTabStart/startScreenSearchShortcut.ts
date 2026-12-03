import { computed, ref, watch } from 'vue'

import { useKeybindingStore } from '@comfyorg/keybindings/keybindingStore'

import { useStartScreenShown } from './startScreenShell'

export const FOCUS_START_SCREEN_SEARCH = 'Comfy.NewTabStart.FocusSearch'

/** The start screen's root, so a field inside it never counts as "elsewhere". */
export const START_SCREEN_TEST_ID = 'new-tab-start'

const focusRequests = ref(0)

function isTypingElsewhere(): boolean {
  const active = document.activeElement
  if (!(active instanceof HTMLElement)) return false
  if (active.closest(`[data-testid="${START_SCREEN_TEST_ID}"]`)) return false
  return (
    active.tagName === 'INPUT' ||
    active.tagName === 'TEXTAREA' ||
    active.isContentEditable
  )
}

/**
 * The command behind the start screen's search shortcut. It does nothing
 * when the start screen is not showing, or while the user types elsewhere.
 */
export function focusStartScreenSearch(): void {
  if (!useStartScreenShown().startScreenShown.value) return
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
 * The bound keys as one hint, such as "⌘ /" on Mac or "Ctrl /" elsewhere.
 * Read from the registered keybinding, so it follows a rebind.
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
