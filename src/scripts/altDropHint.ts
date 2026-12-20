import { useToast } from '@/components/ui/toast/toastStore'
import { safeLocalStorage } from '@/base/storage/safeStorage'
import { t } from '@/i18n'
import { createToastId } from '@/types/toastId'

const SHOWN_COUNT_KEY = 'Comfy.AltDropHint.ShownCount'
const MAX_SHOWS = 3
const HINT_DURATION_MS = 6000
const HINT_TOAST_ID = createToastId()

let sessionCount = 0

function shownCount(): number {
  const stored = Number(safeLocalStorage.getItem(SHOWN_COUNT_KEY))
  return Math.max(Number.isFinite(stored) ? stored : 0, sessionCount)
}

function recordCount(count: number) {
  sessionCount = count
  safeLocalStorage.setItem(SHOWN_COUNT_KEY, String(count))
}

export function showAltDropHint() {
  const count = shownCount()
  if (count >= MAX_SHOWS) return
  recordCount(count + 1)
  useToast().info(t('toastMessages.altDropHint'), {
    id: HINT_TOAST_ID,
    duration: HINT_DURATION_MS,
  })
}

export function markAltDropUsed() {
  recordCount(MAX_SHOWS)
}
