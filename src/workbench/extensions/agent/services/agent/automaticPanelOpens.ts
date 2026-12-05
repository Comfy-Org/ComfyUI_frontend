import { safeLocalStorage } from '@/base/storage/safeStorage'
import { reportError } from '@comfyorg/telemetry/reportError'

const ACTIVATION_VISITS_STORAGE_KEY = 'Comfy.AgentPanel.activationVisits'
const AUTOMATIC_ACTIVATION_VISITS = 2
const AUTOMATIC_OPENS_ENDED_STORAGE_KEY = 'Comfy.AgentPanel.autoOpenEnded'
let reportedEndNotSaved = false
const endListeners = new Set<() => void>()

/**
 * Notifies `listener` each time this page ends automatic opens, whether or not
 * the answer could be saved. Returns the unsubscribe function.
 */
export function onAutomaticPanelOpensEnded(listener: () => void): () => void {
  endListeners.add(listener)
  return () => endListeners.delete(listener)
}

/**
 * Whether `event` is another tab saving that automatic opens ended. The tab
 * that saved it hears nothing, so this is never a second notice for a close
 * made on this page.
 */
export function isAutomaticPanelOpensEndedEvent(event: StorageEvent): boolean {
  return (
    event.isTrusted &&
    event.key === AUTOMATIC_OPENS_ENDED_STORAGE_KEY &&
    event.newValue !== null &&
    event.oldValue === null
  )
}

/** Spends one of the visits on which the Agent panel may open by itself. */
export function claimAutomaticActivationVisit(): boolean {
  if (automaticPanelOpensEnded()) return false
  const stored = safeLocalStorage.read(ACTIVATION_VISITS_STORAGE_KEY)
  if (!stored.ok) return false
  const storedVisits = Number(stored.value ?? 0)
  const priorVisits =
    Number.isSafeInteger(storedVisits) && storedVisits >= 0 ? storedVisits : 0
  if (priorVisits >= AUTOMATIC_ACTIVATION_VISITS) return false

  return (
    safeLocalStorage.setItem(
      ACTIVATION_VISITS_STORAGE_KEY,
      String(priorVisits + 1)
    ) === 'ok'
  )
}

function automaticPanelOpensEnded(): boolean {
  if (safeLocalStorage.backend !== 'localStorage') return true
  const stored = safeLocalStorage.read(AUTOMATIC_OPENS_ENDED_STORAGE_KEY)
  return !stored.ok || stored.value !== null
}

export function automaticActivationVisitsComplete(): boolean {
  if (automaticPanelOpensEnded()) return true
  const stored = safeLocalStorage.read(ACTIVATION_VISITS_STORAGE_KEY)
  if (!stored.ok) return true
  const storedVisits = Number(stored.value ?? 0)
  return Number.isSafeInteger(storedVisits)
    ? storedVisits >= AUTOMATIC_ACTIVATION_VISITS
    : false
}

/**
 * Closing the panel or declining the Agent is an answer: the panel never
 * opens by itself again. The user can still open it from the top bar.
 * A failed save is reported once.
 */
export function endAutomaticActivationVisits(): void {
  for (const listener of endListeners) listener()
  if (safeLocalStorage.backend !== 'localStorage') return
  const outcome = safeLocalStorage.write(
    AUTOMATIC_OPENS_ENDED_STORAGE_KEY,
    'true'
  )
  if (outcome.result === 'ok' || reportedEndNotSaved) return
  reportedEndNotSaved = true
  reportError(outcome.error, {
    surface: 'agent',
    errorType: 'agent_panel_auto_open_end_not_saved'
  })
}
