import { safeLocalStorage } from '@comfyorg/shared-frontend-utils/safeStorage'
import { readonly, shallowRef } from 'vue'
import { z } from 'zod'

export const AGENT_NPS_SURVEY_ID = 'agent-panel-nps'

const STATE_KEY = 'Comfy.AgentPanel.npsSurvey'

const TURNS_BEFORE_ASKING = 3
const SAMPLE_RATE = 0.2
const REASK_AFTER_MS = 90 * 24 * 60 * 60 * 1000

const surveyStateSchema = z.object({
  turns: z.number().int().nonnegative().catch(0),
  roll: z.number().min(0).lt(1).optional().catch(undefined),
  shownAt: z.number().optional().catch(undefined),
})
type SurveyState = z.infer<typeof surveyStateSchema>

const completedTurnTick = shallowRef(0)

/** Changes each time a finished turn is counted, so a card can re-check. */
export const agentNpsCompletedTurnTick = readonly(completedTurnTick)

function readState(): SurveyState | undefined {
  const stored = safeLocalStorage.read(STATE_KEY)
  if (!stored.ok) return undefined
  if (stored.value === null) return { turns: 0 }
  try {
    return surveyStateSchema.parse(JSON.parse(stored.value))
  } catch {
    return { turns: 0 }
  }
}

function writeState(state: SurveyState): boolean {
  return safeLocalStorage.setItem(STATE_KEY, JSON.stringify(state)) === 'ok'
}

/**
 * Counts a finished Agent turn toward the score question. The sample roll is
 * drawn once, when the third turn is counted. Past three turns the count stays
 * capped, but the turn is still signaled: an open card may have become due
 * because the 90-day wait ran out meanwhile.
 */
export function recordAgentNpsCompletedTurn(): void {
  if (safeLocalStorage.backend !== 'localStorage') return
  const state = readState()
  if (!state) return
  if (state.turns >= TURNS_BEFORE_ASKING) {
    completedTurnTick.value++
    return
  }
  const turns = state.turns + 1
  const roll =
    turns >= TURNS_BEFORE_ASKING ? (state.roll ?? Math.random()) : state.roll
  if (writeState({ ...state, turns, roll })) completedTurnTick.value++
}

/**
 * The score question is for people who use the Agent: three finished turns,
 * one in five profiles, at most once every 90 days. Without saved storage it
 * never shows, because nothing could keep it from showing again.
 */
export function isAgentNpsSurveyDue(now = Date.now()): boolean {
  if (safeLocalStorage.backend !== 'localStorage') return false
  const state = readState()
  if (!state || state.turns < TURNS_BEFORE_ASKING) return false
  if (state.roll === undefined || state.roll >= SAMPLE_RATE) return false
  return state.shownAt === undefined || now - state.shownAt >= REASK_AFTER_MS
}

/**
 * Starts the 90-day wait and a fresh turn count in one write; on failure the
 * saved state is unchanged and the card stays hidden.
 */
export function markAgentNpsSurveyShown(now = Date.now()): boolean {
  const state = readState()
  if (!state) return false
  return writeState({ ...state, turns: 0, shownAt: now })
}
