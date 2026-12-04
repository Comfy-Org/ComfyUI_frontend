import { safeLocalStorage } from '@/base/storage/safeStorage'
import { reportError } from '@comfyorg/telemetry/reportError'

const ACTIVATION_VISITS_STORAGE_KEY = 'Comfy.AgentPanel.activationVisits'
const AUTOMATIC_ACTIVATION_VISITS = 2
let reportedEndNotSaved = false

/** Spends one of the visits on which the Agent panel may open by itself. */
export function claimAutomaticActivationVisit(): boolean {
  if (safeLocalStorage.backend !== 'localStorage') return false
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

export function automaticActivationVisitsComplete(): boolean {
  if (safeLocalStorage.backend !== 'localStorage') return true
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
 * Returns false when the answer could not be saved.
 */
export function endAutomaticActivationVisits(): boolean {
  if (safeLocalStorage.backend !== 'localStorage') return true
  const result = safeLocalStorage.setItem(
    ACTIVATION_VISITS_STORAGE_KEY,
    String(AUTOMATIC_ACTIVATION_VISITS)
  )
  if (result === 'ok') return true
  if (!reportedEndNotSaved) {
    reportedEndNotSaved = true
    reportError(new Error(`Agent panel auto-open end not saved: ${result}`), {
      surface: 'agent',
      errorType: 'agent_panel_auto_open_end_not_saved'
    })
  }
  return false
}
