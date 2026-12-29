import { useTelemetry } from '@comfyorg/telemetry'
import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createI18n } from 'vue-i18n'

import enMessages from '@/locales/en/main.json' with { type: 'json' }
import { recordAgentNpsCompletedTurn } from '@/workbench/extensions/agent/services/agent/agentNpsSurvey'

import AgentNpsCard from './AgentNpsCard.vue'

vi.mock(import('@comfyorg/telemetry'))

const QUESTION =
  'How likely are you to recommend Comfy Agent to a friend or colleague?'

function renderCard(props: { paused?: boolean } = {}) {
  const view = render(AgentNpsCard, {
    props,
    global: {
      plugins: [
        createI18n({
          legacy: false,
          locale: 'en',
          messages: { en: enMessages },
        }),
      ],
    },
  })
  return { ...view, user: userEvent.setup() }
}

function surveyEvents() {
  return vi.mocked(useTelemetry()!.trackInAppSurvey).mock.calls
}

function seedSampledUser(turns: number) {
  localStorage.setItem(
    'Comfy.AgentPanel.npsSurvey',
    JSON.stringify({ turns, roll: 0.1 }),
  )
}

describe('AgentNpsCard', () => {
  afterEach(() => {
    localStorage.clear()
  })

  it('stays hidden before the third finished turn', () => {
    seedSampledUser(2)
    renderCard()

    expect(screen.queryByText(QUESTION)).toBeNull()
    expect(surveyEvents()).toEqual([])
  })

  it('appears once the third turn finishes and records the impression', async () => {
    seedSampledUser(2)
    renderCard()

    recordAgentNpsCompletedTurn()

    expect(await screen.findByText(QUESTION)).toBeVisible()
    expect(surveyEvents()).toEqual([['shown', { surveyId: 'agent-panel-nps' }]])
  })

  it('stays hidden and keeps the wait unspent when no telemetry is running', () => {
    seedSampledUser(3)
    vi.mocked(useTelemetry).mockReturnValueOnce(null)
    renderCard()

    expect(screen.queryByText(QUESTION)).toBeNull()
    expect(
      JSON.parse(localStorage.getItem('Comfy.AgentPanel.npsSurvey')!),
    ).not.toHaveProperty('shownAt')
  })

  it('appears on the next finished turn once the 90-day wait ends', async () => {
    const DAY_MS = 24 * 60 * 60 * 1000
    const shownAt = Date.UTC(2026, 8, 1)
    vi.useFakeTimers({ now: shownAt + 90 * DAY_MS - 1, toFake: ['Date'] })
    try {
      localStorage.setItem(
        'Comfy.AgentPanel.npsSurvey',
        JSON.stringify({ turns: 3, roll: 0.1, shownAt }),
      )
      renderCard()
      expect(screen.queryByText(QUESTION)).toBeNull()

      vi.setSystemTime(shownAt + 90 * DAY_MS)
      recordAgentNpsCompletedTurn()

      expect(await screen.findByText(QUESTION)).toBeVisible()
    } finally {
      vi.useRealTimers()
    }
  })

  it('sends the score and the optional reason', async () => {
    seedSampledUser(3)
    const { user } = renderCard()

    await user.click(screen.getByRole('button', { name: '9 out of 10' }))
    await user.type(
      screen.getByLabelText(
        'What is the main reason for your score? (optional)',
      ),
      '  fast fixes  ',
    )
    await user.click(screen.getByRole('button', { name: 'Send' }))

    expect(screen.queryByText(QUESTION)).toBeNull()
    expect(surveyEvents().at(-1)).toEqual([
      'sent',
      {
        surveyId: 'agent-panel-nps',
        responses: { score: '9', reason: 'fast fixes' },
      },
    ])
  })

  it('records a dismissal and does not come back on the next panel', async () => {
    seedSampledUser(3)
    const first = renderCard()

    await first.user.click(screen.getByRole('button', { name: 'Dismiss' }))
    expect(screen.queryByText(QUESTION)).toBeNull()
    expect(surveyEvents().at(-1)).toEqual([
      'dismissed',
      { surveyId: 'agent-panel-nps' },
    ])
    first.unmount()

    renderCard()
    expect(screen.queryByText(QUESTION)).toBeNull()
  })

  it('keeps an unanswered offer and its draft when the panel changes view', async () => {
    seedSampledUser(3)
    const first = renderCard()
    await first.user.click(screen.getByRole('button', { name: '7 out of 10' }))
    first.unmount()

    renderCard()

    expect(screen.getByText(QUESTION)).toBeVisible()
    expect(screen.getByRole('button', { name: '7 out of 10' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(surveyEvents()).toEqual([['shown', { surveyId: 'agent-panel-nps' }]])
  })

  it('waits out a running turn and keeps the offer', async () => {
    seedSampledUser(3)
    const view = renderCard({ paused: true })
    expect(screen.queryByText(QUESTION)).toBeNull()
    expect(surveyEvents()).toEqual([])

    await view.rerender({ paused: false })
    expect(screen.getByText(QUESTION)).toBeVisible()
    await view.rerender({ paused: true })
    await view.rerender({ paused: false })

    expect(screen.getByText(QUESTION)).toBeVisible()
    expect(surveyEvents()).toHaveLength(1)
  })
})
