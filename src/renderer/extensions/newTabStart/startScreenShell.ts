import { computed, ref, watch } from 'vue'

import { useKeybindingStore } from '@comfyorg/keybindings/keybindingStore'
import { cn } from '@comfyorg/tailwind-utils'

const FOCUS_START_SCREEN_SEARCH = 'Comfy.NewTabStart.FocusSearch'
const CHROME_TRANSITION =
  'transition duration-200 ease-out motion-reduce:transition-none'

/** Root test id for the start screen, also used to detect focus outside it. */
export const START_SCREEN_TEST_ID = 'new-tab-start'

const shownScreens = ref(new Set<symbol>())
const startScreenShown = computed(() => shownScreens.value.size > 0)
const focusRequests = ref(0)

function markStartScreen(id: symbol, shown: boolean): void {
  const next = new Set(shownScreens.value)
  if (shown) next.add(id)
  else next.delete(id)
  shownScreens.value = next
}

/** Whether the new-tab start screen is showing, for the shell around it. */
export function useStartScreenShown() {
  return { startScreenShown, markStartScreen }
}

/** Hides a canvas toolbar while the start screen shows; bind `hidden` to `inert`. */
export function useStartScreenChrome(edge: 'top' | 'bottom') {
  const chromeClass = computed(() =>
    cn(
      CHROME_TRANSITION,
      startScreenShown.value &&
        cn('opacity-0', edge === 'top' ? '-translate-y-2' : 'translate-y-2'),
    ),
  )
  return { hidden: startScreenShown, chromeClass }
}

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

/** Command behind the start screen's search shortcut. */
export function focusStartScreenSearch(): void {
  if (!startScreenShown.value || isTypingElsewhere()) return
  focusRequests.value++
}

export function onStartScreenSearchFocusRequest(focus: () => void): void {
  watch(focusRequests, focus)
}

/** Bound shortcut keys formatted as one hint, such as "⌘ /" on Mac or "Ctrl /" elsewhere. */
export function useStartScreenSearchHint() {
  const keybindingStore = useKeybindingStore()
  return computed(() => {
    const combo = keybindingStore.getKeybindingByCommandId(
      FOCUS_START_SCREEN_SEARCH,
    )?.combo
    if (!combo) return undefined
    const mac = /Mac|iPhone|iPad/.test(navigator.userAgent)
    return combo
      .getKeySequences()
      .map((key) => (key === 'Ctrl' && mac ? '⌘' : key))
      .join(' ')
  })
}
