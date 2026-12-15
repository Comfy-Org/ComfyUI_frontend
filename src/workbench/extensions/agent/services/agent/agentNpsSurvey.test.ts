import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  agentNpsCompletedTurnTick,
  isAgentNpsSurveyDue,
  markAgentNpsSurveyShown,
  recordAgentNpsCompletedTurn
} from './agentNpsSurvey'

const DAY_MS = 24 * 60 * 60 * 1000
const NOW = Date.UTC(2026, 11, 15)

function finishTurns(count: number) {
  for (let turn = 0; turn < count; turn++) recordAgentNpsCompletedTurn()
}

describe('agentNpsSurvey', () => {
  afterEach(() => {
    localStorage.clear()
  })

  it('asks a sampled person only after three finished turns', () => {
    localStorage.setItem('Comfy.AgentPanel.npsSampleRoll', '0.1')

    finishTurns(2)
    expect(isAgentNpsSurveyDue(NOW)).toBe(false)

    finishTurns(1)
    expect(isAgentNpsSurveyDue(NOW)).toBe(true)
  })

  it('never asks a person outside the one-in-five sample', () => {
    localStorage.setItem('Comfy.AgentPanel.npsSampleRoll', '0.2')
    finishTurns(3)

    expect(isAgentNpsSurveyDue(NOW)).toBe(false)
  })

  it('rolls the sample once and keeps it', () => {
    const random = vi.spyOn(Math, 'random').mockReturnValue(0.05)
    finishTurns(3)

    expect(isAgentNpsSurveyDue(NOW)).toBe(true)
    expect(isAgentNpsSurveyDue(NOW)).toBe(true)
    expect(random).toHaveBeenCalledOnce()
    expect(localStorage.getItem('Comfy.AgentPanel.npsSampleRoll')).toBe('0.05')
  })

  it('waits 90 days and three new turns after it was shown', () => {
    localStorage.setItem('Comfy.AgentPanel.npsSampleRoll', '0.1')
    finishTurns(3)
    expect(markAgentNpsSurveyShown(NOW)).toBe(true)

    finishTurns(3)
    expect(isAgentNpsSurveyDue(NOW + 89 * DAY_MS)).toBe(false)
    expect(isAgentNpsSurveyDue(NOW + 90 * DAY_MS)).toBe(true)

    expect(markAgentNpsSurveyShown(NOW + 90 * DAY_MS)).toBe(true)
    expect(isAgentNpsSurveyDue(NOW + 200 * DAY_MS)).toBe(false)
  })

  it('signals each counted turn so an open card can re-check', () => {
    const before = agentNpsCompletedTurnTick.value

    finishTurns(5)

    expect(agentNpsCompletedTurnTick.value).toBe(before + 3)
  })
})
