import { render, screen } from '@testing-library/vue'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, ref } from 'vue'

import { useTelemetry } from '@comfyorg/telemetry'
import type { TelemetryDispatcher } from '@comfyorg/telemetry/types'
import { fromPartial } from '@total-typescript/shoehorn'

import { i18n } from '@/i18n'
import type { AgentErrorContext } from '@/platform/workflowErrors/agentErrorContext'
import { AskAgentPortKey } from '@/platform/workflowErrors/askAgentPort'

import NewChatScreen from './NewChatScreen.vue'

const overlay = vi.hoisted(() => ({
  count: 0,
  context: undefined as unknown,
}))
vi.mock(
  import('@/platform/workflowErrors/overlay/useErrorOverlayState'),
  () => ({
    useErrorOverlayState: () =>
      ({
        totalErrorCount: computed(() => overlay.count),
        askAgentContext: computed(() => overlay.context),
      }) as never,
  }),
)

vi.mock(import('@comfyorg/telemetry'))

const askAgentPort = {
  canAskAgent: ref(true),
  askAgentAboutIssues: vi.fn(async () => {}),
}

describe('NewChatScreen', () => {
  beforeEach(() => {
    vi.useRealTimers()
    overlay.count = 0
    overlay.context = undefined
  })

  const loading = {
    workflowName: 'portrait',
    status: 'loading' as const,
  }

  const failed = {
    workflowName: 'portrait',
    status: 'failed' as const,
  }

  function mount(props: Record<string, unknown> = {}) {
    return render(NewChatScreen, {
      props: {
        ...props,
      },
      global: {
        plugins: [i18n],
        provide: { [AskAgentPortKey]: askAgentPort },
      },
    })
  }

  describe('when the workflow has issues', () => {
    const allIssues: AgentErrorContext = {
      scope: 'all',
      count: 2,
      label: 'All issues',
      severity: 'error',
      problems: [],
    }

    beforeEach(() => {
      overlay.count = 2
      overlay.context = allIssues
      askAgentPort.canAskAgent.value = true
      askAgentPort.askAgentAboutIssues.mockClear()
    })

    it('asks the agent about all issues from the first starter prompt', async () => {
      const user = userEvent.setup()
      mount()

      await user.click(
        screen.getByRole('button', {
          name: 'Fix the 2 issues in this workflow',
        }),
      )

      expect(askAgentPort.askAgentAboutIssues).toHaveBeenCalledWith({
        ...allIssues,
        entryPoint: 'workflow_issues',
      })
    })

    it('counts the fix-issues click as a starter prompt click', async () => {
      const trackAgentStarterPromptClicked = vi.fn()
      vi.mocked(useTelemetry).mockReturnValue(
        fromPartial<TelemetryDispatcher>({ trackAgentStarterPromptClicked }),
      )
      const user = userEvent.setup()
      mount()

      await user.click(
        screen.getByRole('button', {
          name: 'Fix the 2 issues in this workflow',
        }),
      )

      expect(trackAgentStarterPromptClicked).toHaveBeenCalledWith(
        expect.objectContaining({
          prompt_id: 'fix_issues',
          prompt_index: 0,
          draft_was_empty: true,
        }),
      )
    })

    it('keeps the usual prompts when there is no issue context to send', () => {
      overlay.context = undefined
      mount()

      expect(
        screen.queryByRole('button', { name: /Fix the 2 issues/ }),
      ).toBeNull()
    })

    it('keeps the usual prompts when the agent cannot be asked', () => {
      askAgentPort.canAskAgent.value = false
      mount()

      expect(
        screen.queryByRole('button', { name: /Fix the 2 issues/ }),
      ).toBeNull()
    })
  })

  function loadingState() {
    return screen.getByRole('status', {
      name: i18n.global.t('agent.loadingWorkflowChats', {
        workflowName: 'portrait',
      }),
    })
  }

  function expectNoGreetingOrStarterPrompts() {
    expect(screen.queryByTestId('suggested-prompts')).toBeNull()
    expect(
      screen.queryByText(i18n.global.t('agent.greetingQuestion')),
    ).toBeNull()
  }

  describe('while it is not known whether the workflow has chats', () => {
    it('shows nothing for the first moment, and marks the screen busy', () => {
      vi.useFakeTimers({ shouldAdvanceTime: false })
      mount({ landing: loading })

      expectNoGreetingOrStarterPrompts()
      expect(screen.queryByRole('status')).toBeNull()
      expect(screen.getByTestId('workflow-chat-landing')).toHaveAttribute(
        'aria-busy',
        'true',
      )
    })

    it('shows a loading state without a list heading once that takes a moment, and still no greeting or starter prompts', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: false })
      mount({ landing: loading })

      await vi.advanceTimersByTimeAsync(120)

      expect(loadingState()).toBeVisible()
      expect(screen.queryByRole('heading', { name: /Chats for/i })).toBeNull()
      expectNoGreetingOrStarterPrompts()
    })

    it('swaps the loading state for the greeting and the starter prompts when the workflow has no chats', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: false })
      const { rerender } = mount({ landing: loading })
      await vi.advanceTimersByTimeAsync(150)
      expect(loadingState()).toBeVisible()

      await rerender({ landing: null })

      expect(screen.getByTestId('suggested-prompts')).toBeVisible()
      expect(
        screen.getByText(i18n.global.t('agent.greetingQuestion')),
      ).toBeVisible()
      expect(screen.queryByRole('status')).toBeNull()
    })

    it('shows the error and a retry, and no greeting or starter prompts, when the chats cannot be loaded', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: false })
      const { rerender } = mount({ landing: loading })
      await vi.advanceTimersByTimeAsync(150)

      await rerender({ landing: failed })

      expect(screen.getByRole('alert')).toHaveTextContent(
        i18n.global.t('agent.followedChatOpenFailed', {
          workflowName: 'portrait',
        }),
      )
      expect(
        screen.getByRole('button', {
          name: i18n.global.t('agent.retryFollowedChat', {
            workflowName: 'portrait',
          }),
        }),
      ).toBeVisible()
      expectNoGreetingOrStarterPrompts()
    })

    it('shows the loading state at once after a retry, with no greeting or starter prompts in between', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: false })
      const { rerender } = mount({ landing: loading })
      await vi.advanceTimersByTimeAsync(150)
      await rerender({ landing: failed })

      await rerender({ landing: loading })

      expect(loadingState()).toBeVisible()
      expectNoGreetingOrStarterPrompts()
    })
  })

  it('shows the greeting and starter prompts when landing is null', () => {
    mount({ landing: null })

    expect(screen.getByTestId('suggested-prompts')).toBeVisible()
    expect(screen.queryByTestId('workflow-chat-landing')).toBeNull()
  })

  it('emits retry when the retry button is clicked', async () => {
    const { emitted } = mount({ landing: failed })

    await userEvent.click(
      screen.getByRole('button', {
        name: i18n.global.t('agent.retryFollowedChat', {
          workflowName: 'portrait',
        }),
      }),
    )

    expect(emitted('retry')).toHaveLength(1)
  })

  describe('while the chat of the workflow opens', () => {
    it('shows only a loading state, once that takes a moment', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: false })
      mount({ openingWorkflowName: 'portrait' })

      expectNoGreetingOrStarterPrompts()
      expect(screen.queryByTestId('workflow-chat-landing')).toBeNull()
      expect(screen.queryByRole('status')).toBeNull()

      await vi.advanceTimersByTimeAsync(120)

      expect(
        screen.getByRole('status', {
          name: i18n.global.t('agent.openingWorkflowChat', {
            workflowName: 'portrait',
          }),
        }),
      ).toBeVisible()
    })

    it('waits the full moment again for the next opening', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: false })
      const { rerender } = mount({ openingWorkflowName: 'portrait' })
      await vi.advanceTimersByTimeAsync(100)
      await rerender({ openingWorkflowName: undefined })

      await rerender({ openingWorkflowName: 'portrait' })
      await vi.advanceTimersByTimeAsync(119)

      expect(screen.queryByRole('status')).toBeNull()
      await vi.advanceTimersByTimeAsync(1)
      expect(screen.getByRole('status')).toBeVisible()
    })
  })
})
