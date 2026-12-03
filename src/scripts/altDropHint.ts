import { useToast } from '@/components/ui/toast/toastStore'
import { safeLocalStorage } from '@/base/storage/safeStorage'
import { t } from '@/i18n'

const SHOWN_COUNT_KEY = 'Comfy.AltDropHint.ShownCount'
const MAX_SHOWS = 3
const HINT_DURATION_MS = 6000

function shownCount(): number {
  const count = Number(safeLocalStorage.getItem(SHOWN_COUNT_KEY))
  return Number.isFinite(count) ? count : 0
}

/**
 * Tells the user once in a while that Alt-drop adds a dropped media file as a
 * Load node, after a drop opened the file's embedded workflow instead.
 */
export function showAltDropHint() {
  const count = shownCount()
  if (count >= MAX_SHOWS) return
  safeLocalStorage.setItem(SHOWN_COUNT_KEY, String(count + 1))
  useToast().info(t('toastMessages.altDropHint'), {
    duration: HINT_DURATION_MS
  })
}

/** The user already knows Alt-drop, so the hint is never shown again. */
export function markAltDropUsed() {
  safeLocalStorage.setItem(SHOWN_COUNT_KEY, String(MAX_SHOWS))
}
