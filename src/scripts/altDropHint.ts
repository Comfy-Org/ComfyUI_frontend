import { safeLocalStorage } from '@comfyorg/shared-frontend-utils/safeStorage'

import { useToast } from '@/components/ui/toast/toastStore'
import { t } from '@/i18n'
import { createToastId } from '@/types/toastId'

const SHOWN_COUNT_KEY = 'Comfy.AltDropHint.ShownCount'
const MAX_SHOWS = 3
const HINT_DURATION_MS = 6000
const HINT_TOAST_ID = createToastId()

// Holds the count for this page load too, so a storage write that fails
// cannot let the hint pass its limit or outlive Alt use.
let sessionCount = 0

function shownCount(): number {
  const stored = Number(safeLocalStorage.getItem(SHOWN_COUNT_KEY))
  return Math.max(Number.isFinite(stored) ? stored : 0, sessionCount)
}

function recordCount(count: number) {
  sessionCount = count
  safeLocalStorage.setItem(SHOWN_COUNT_KEY, String(count))
}

/**
 * Tells the user once in a while that Alt-drop adds a dropped media file as a
 * Load node, after a drop opened the file's embedded workflow instead.
 */
export function showAltDropHint() {
  const count = shownCount()
  if (count >= MAX_SHOWS) return
  recordCount(count + 1)
  useToast().info(t('toastMessages.altDropHint'), {
    id: HINT_TOAST_ID,
    duration: HINT_DURATION_MS,
  })
}

/** The user already knows Alt-drop, so the hint is never shown again. */
export function markAltDropUsed() {
  recordCount(MAX_SHOWS)
}
