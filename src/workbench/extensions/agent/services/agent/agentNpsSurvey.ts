import { readonly, shallowRef } from 'vue'

import { safeLocalStorage } from '@/base/storage/safeStorage'

export const AGENT_NPS_SURVEY_ID = 'agent-panel-nps'

const COMPLETED_TURNS_KEY = 'Comfy.AgentPanel.npsCompletedTurns'
const SAMPLE_ROLL_KEY = 'Comfy.AgentPanel.npsSampleRoll'
const LAST_SHOWN_AT_KEY = 'Comfy.AgentPanel.npsLastShownAt'

const TURNS_BEFORE_ASKING = 3
const SAMPLE_RATE = 0.2
const REASK_AFTER_MS = 90 * 24 * 60 * 60 * 1000

const completedTurnTick = shallowRef(0)

/** Changes each time a finished turn is counted, so a card can re-check. */
export const agentNpsCompletedTurnTick = readonly(completedTurnTick)

function readNumber(key: string): number | undefined {
  const stored = safeLocalStorage.read(key)
  if (!stored.ok || stored.value === null) return undefined
  const value = Number(stored.value)
  return Number.isFinite(value) ? value : undefined
}

/** One roll per browser profile, so a person is either sampled or not. */
function sampleRoll(): number | undefined {
  const stored = readNumber(SAMPLE_ROLL_KEY)
  if (stored !== undefined && stored >= 0 && stored < 1) return stored
  const roll = Math.random()
  return safeLocalStorage.setItem(SAMPLE_ROLL_KEY, String(roll)) === 'ok'
    ? roll
    : undefined
}

/** Counts a finished Agent turn toward the score question. */
export function recordAgentNpsCompletedTurn(): void {
  if (safeLocalStorage.backend !== 'localStorage') return
  const turns = readNumber(COMPLETED_TURNS_KEY) ?? 0
  if (turns >= TURNS_BEFORE_ASKING) return
  if (
    safeLocalStorage.setItem(
      COMPLETED_TURNS_KEY,
      String(Math.max(0, turns) + 1)
    ) === 'ok'
  )
    completedTurnTick.value++
}

/**
 * The score question is for people who use the Agent: three finished turns,
 * one in five profiles, at most once every 90 days. Without saved storage it
 * never shows, because nothing could keep it from showing again.
 */
export function isAgentNpsSurveyDue(now = Date.now()): boolean {
  if (safeLocalStorage.backend !== 'localStorage') return false
  if ((readNumber(COMPLETED_TURNS_KEY) ?? 0) < TURNS_BEFORE_ASKING) return false
  const lastShownAt = readNumber(LAST_SHOWN_AT_KEY)
  if (lastShownAt !== undefined && now - lastShownAt < REASK_AFTER_MS)
    return false
  const roll = sampleRoll()
  return roll !== undefined && roll < SAMPLE_RATE
}

/** Starts the 90-day wait and a fresh turn count. */
export function markAgentNpsSurveyShown(now = Date.now()): boolean {
  if (safeLocalStorage.setItem(LAST_SHOWN_AT_KEY, String(now)) !== 'ok')
    return false
  safeLocalStorage.setItem(COMPLETED_TURNS_KEY, '0')
  return true
}
