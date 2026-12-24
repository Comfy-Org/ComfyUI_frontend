import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  agentNpsCompletedTurnTick,
  isAgentNpsSurveyDue,
  markAgentNpsSurveyShown,
  recordAgentNpsCompletedTurn,
} from './agentNpsSurvey'

const STATE_KEY = 'Comfy.AgentPanel.npsSurvey'
const DAY_MS = 24 * 60 * 60 * 1000
const NOW = Date.UTC(2026, 11, 15)

function finishTurns(count: number) {
  for (let turn = 0; turn < count; turn++) recordAgentNpsCompletedTurn()
}

function savedState() {
  return JSON.parse(localStorage.getItem(STATE_KEY) ?? 'null')
}

describe('agentNpsSurvey', () => {
  afterEach(() => {
    localStorage.clear()
  })

  it('asks a sampled person only after three finished turns', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.1)

    finishTurns(2)
    expect(isAgentNpsSurveyDue(NOW)).toBe(false)

    finishTurns(1)
    expect(isAgentNpsSurveyDue(NOW)).toBe(true)
  })

  it('never asks a person outside the one-in-five sample', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.2)
    finishTurns(3)

    expect(isAgentNpsSurveyDue(NOW)).toBe(false)
  })

  it('draws the sample once, on the third turn, and checks without writing', () => {
    const random = vi.spyOn(Math, 'random').mockReturnValue(0.05)
    finishTurns(2)
    expect(random).not.toHaveBeenCalled()

    finishTurns(3)
    expect(random).toHaveBeenCalledOnce()
    const saved = localStorage.getItem(STATE_KEY)

    expect(isAgentNpsSurveyDue(NOW)).toBe(true)
    expect(localStorage.getItem(STATE_KEY)).toBe(saved)
  })

  it('waits 90 days and three new turns after it was shown', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.1)
    finishTurns(3)
    expect(markAgentNpsSurveyShown(NOW)).toBe(true)
    expect(savedState()).toEqual({ turns: 0, roll: 0.1, shownAt: NOW })

    expect(isAgentNpsSurveyDue(NOW + 90 * DAY_MS)).toBe(false)
    finishTurns(3)
    expect(isAgentNpsSurveyDue(NOW + 89 * DAY_MS)).toBe(false)
    expect(isAgentNpsSurveyDue(NOW + 90 * DAY_MS)).toBe(true)
  })

  it('keeps the saved state when marking it shown cannot be saved', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.1)
    finishTurns(3)
    const saved = localStorage.getItem(STATE_KEY)
    vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError')
    })

    expect(markAgentNpsSurveyShown(NOW)).toBe(false)
    expect(localStorage.getItem(STATE_KEY)).toBe(saved)
  })

  it('treats an unreadable saved record as a fresh start', () => {
    localStorage.setItem(STATE_KEY, '{not json')
    vi.spyOn(Math, 'random').mockReturnValue(0.1)

    finishTurns(3)

    expect(isAgentNpsSurveyDue(NOW)).toBe(true)
  })

  it('signals every finished turn so an open card can re-check', () => {
    const before = agentNpsCompletedTurnTick.value

    finishTurns(5)

    expect(agentNpsCompletedTurnTick.value).toBe(before + 5)
    expect(savedState().turns).toBe(3)
  })
})
