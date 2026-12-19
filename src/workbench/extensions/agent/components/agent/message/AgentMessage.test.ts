import { render, screen, within } from '@testing-library/vue'
import userEvent from '@testing-library/user-event'
import { assert, beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { microUsdToCredits } from '@comfyorg/shared-frontend-utils/creditsUtil'
import { i18n, loadLocale } from '@/i18n'
import { useRemoteConfigStore } from '@/platform/remoteConfig/remoteConfigStore'
import type { TurnId } from '@/workbench/extensions/agent/schemas/agentApiSchema'
import { toTurnId } from '@/workbench/extensions/agent/schemas/agentApiSchema'
import { createAgentEventTransport } from '@/workbench/extensions/agent/services/agent/agentEventTransport'
import type {
  AskUserResolution,
  AssistantMessage,
  DeleteApprovalPart,
  RunApprovalPart
} from '@/workbench/extensions/agent/services/agent/agentMessageParts'
import {
  createAssistantMessage,
  toAskOrNoticePart
} from '@/workbench/extensions/agent/services/agent/agentMessageParts'

import AgentMessage from './AgentMessage.vue'
import { agentBoundWorkflowIdKey } from '@/workbench/extensions/agent/components/agent/agentBoundWorkflowId'

function thinkingMessage(thinkingText?: string): AssistantMessage {
  return {
    id: 'msg-0' as TurnId,
    role: 'assistant',
    parts: [],
    streaming: true,
    thinking: true,
    thinkingText
  }
}

function paywallMessage(message?: string): AssistantMessage {
  return {
    id: 'msg-paywall' as TurnId,
    role: 'assistant',
    parts: [{ type: 'paywall', message }],
    streaming: false,
    thinking: false
  }
}

describe('AgentMessage credit usage', () => {
  beforeEach(() => {
    useRemoteConfigStore().acceptConfig(
      { 'agent-credit-usage-summary': 'treatment' },
      true
    )
  })

  it('shows the completed turn charge without presenting it as a session total', () => {
    render(AgentMessage, {
      props: {
        message: {
          ...createAssistantMessage(toTurnId('msg-credits')),
          parts: [{ type: 'text', text: 'Done', state: 'done' }],
          streaming: false,
          creditsUsed: 1.274
        }
      },
      global: { plugins: [i18n] }
    })

    expect(screen.getByTestId('agent-credit-usage')).toHaveTextContent(
      /^Agent used 1\.27 credits$/
    )
  })

  it('uses singular copy for exactly one credit', () => {
    render(AgentMessage, {
      props: {
        message: {
          ...createAssistantMessage(toTurnId('msg-one-credit')),
          parts: [{ type: 'text', text: 'Done', state: 'done' }],
          streaming: false,
          creditsUsed: 1
        }
      },
      global: { plugins: [i18n] }
    })

    expect(screen.getByTestId('agent-credit-usage')).toHaveTextContent(
      /^Agent used 1 credit$/
    )
  })

  it('chooses the plural form from the displayed amount', () => {
    render(AgentMessage, {
      props: {
        message: {
          ...createAssistantMessage(toTurnId('msg-rounded-credit')),
          parts: [{ type: 'text', text: 'Done', state: 'done' }],
          streaming: false,
          creditsUsed: 1.001
        }
      },
      global: { plugins: [i18n] }
    })

    expect(screen.getByTestId('agent-credit-usage')).toHaveTextContent(
      /^Agent used 1 credit$/
    )
  })

  it('localizes the below-minimum amount', () => {
    const previousLocale = i18n.global.locale.value
    i18n.global.locale.value = 'fr'
    try {
      render(AgentMessage, {
        props: {
          message: {
            ...createAssistantMessage(toTurnId('msg-tiny-credit')),
            parts: [{ type: 'text', text: 'Done', state: 'done' }],
            streaming: false,
            creditsUsed: 0.004
          }
        },
        global: { plugins: [i18n] }
      })

      const usage = screen.getByTestId('agent-credit-usage')
      expect(usage).toHaveTextContent('<0,01')
      expect(usage).not.toHaveTextContent('<0.01')
    } finally {
      i18n.global.locale.value = previousLocale
    }
  })

  it('renders fractional Russian credits without hiding the usage row', async () => {
    const previousLocale = i18n.global.locale.value
    await loadLocale('ru')
    i18n.global.locale.value = 'ru'
    try {
      render(AgentMessage, {
        props: {
          message: {
            ...createAssistantMessage(toTurnId('msg-russian-credit')),
            parts: [{ type: 'text', text: 'Done', state: 'done' }],
            streaming: false,
            creditsUsed: microUsdToCredits(6038)
          }
        },
        global: { plugins: [i18n] }
      })

      expect(screen.getByTestId('agent-credit-usage')).toHaveTextContent(
        /^Агент использовал 1,27 кредита$/
      )
    } finally {
      i18n.global.locale.value = previousLocale
    }
  })

  it('pluralizes the Russian below-minimum amount from its displayed bound', async () => {
    const previousLocale = i18n.global.locale.value
    await loadLocale('ru')
    i18n.global.locale.value = 'ru'
    try {
      render(AgentMessage, {
        props: {
          message: {
            ...createAssistantMessage(toTurnId('msg-russian-tiny-credit')),
            parts: [{ type: 'text', text: 'Done', state: 'done' }],
            streaming: false,
            creditsUsed: microUsdToCredits(1)
          }
        },
        global: { plugins: [i18n] }
      })

      expect(screen.getByTestId('agent-credit-usage')).toHaveTextContent(
        /^Агент использовал <0,01 кредита$/
      )
    } finally {
      i18n.global.locale.value = previousLocale
    }
  })

  it('hides unavailable usage', () => {
    render(AgentMessage, {
      props: {
        message: {
          ...createAssistantMessage(toTurnId('msg-no-credits')),
          parts: [{ type: 'text', text: 'Done', state: 'done' }],
          streaming: false
        }
      },
      global: { plugins: [i18n] }
    })

    expect(screen.queryByTestId('agent-credit-usage')).not.toBeInTheDocument()
  })

  it('hides usage in the control arm', () => {
    useRemoteConfigStore().acceptConfig(
      { 'agent-credit-usage-summary': 'control' },
      true
    )
    render(AgentMessage, {
      props: {
        message: {
          ...createAssistantMessage(toTurnId('msg-control')),
          parts: [{ type: 'text', text: 'Done', state: 'done' }],
          streaming: false,
          creditsUsed: 1.274
        }
      },
      global: { plugins: [i18n] }
    })

    expect(screen.queryByTestId('agent-credit-usage')).not.toBeInTheDocument()
  })
})

describe('AgentMessage paywall reply', () => {
  it('renders the usage-limit card as an inline assistant reply', () => {
    render(AgentMessage, {
      props: {
        message: paywallMessage(),
        paywallPresentation: { kind: 'subscribed', showUpgrade: true }
      },
      global: { plugins: [i18n] }
    })

    expect(screen.getByText('Out of credits')).toBeInTheDocument()
    expect(
      screen.getByText(
        'This workspace has spent its monthly credits and its top-up balance. Add credits to keep the agent running.'
      )
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Add credits' })
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Upgrade plan' })
    ).toBeInTheDocument()
  })

  const serverMessage =
    'Your workspace spent its September credits on 2026-09-18; billing owner must top up.'

  it('renders the server denial reason from the part through to the card when capabilities are unknown', () => {
    render(AgentMessage, {
      props: {
        message: paywallMessage(serverMessage),
        paywallPresentation: { kind: 'unavailable' }
      },
      global: { plugins: [i18n] }
    })

    const card = screen.getByRole('alert')
    expect(within(card).getByText(serverMessage)).toBeInTheDocument()
    expect(
      screen.queryByText(
        'This workspace has spent its monthly credits and its top-up balance. Add credits to keep the agent running.'
      )
    ).not.toBeInTheDocument()
  })

  it.for([
    {
      paywallPresentation: { kind: 'subscribed' as const, showUpgrade: true },
      body: 'This workspace has spent its monthly credits and its top-up balance. Add credits to keep the agent running.'
    },
    {
      paywallPresentation: { kind: 'unresolved' as const },
      body: "You've run out of available credits."
    }
  ])(
    'prefers the localized $paywallPresentation.kind body over the server denial reason',
    ({ paywallPresentation, body }) => {
      render(AgentMessage, {
        props: {
          message: paywallMessage(serverMessage),
          paywallPresentation
        },
        global: { plugins: [i18n] }
      })

      const card = screen.getByRole('alert')
      expect(within(card).getByText(body)).toBeInTheDocument()
      expect(card).not.toHaveTextContent(serverMessage)
    }
  )

  it('exposes distinct actions for adding credits and upgrading', async () => {
    const user = userEvent.setup()
    const onPaywallAction = vi.fn()
    render(AgentMessage, {
      props: {
        message: paywallMessage(),
        paywallPresentation: { kind: 'subscribed', showUpgrade: true }
      },
      attrs: { onPaywallAction },
      global: { plugins: [i18n] }
    })

    await user.click(screen.getByRole('button', { name: 'Add credits' }))
    await user.click(screen.getByRole('button', { name: 'Upgrade plan' }))

    expect(onPaywallAction.mock.calls).toEqual([
      ['addCredits', 'refused_send'],
      ['upgrade', 'refused_send']
    ])
  })

  it('reports a credits pause CTA against the exhaustion surface, not a refused send', async () => {
    const user = userEvent.setup()
    const onPaywallAction = vi.fn()
    render(AgentMessage, {
      props: {
        message: {
          id: toTurnId('msg-paused'),
          role: 'assistant',
          parts: [
            {
              type: 'paused',
              askId: 'turn-1:call-paused',
              prompt: 'Paused until credits are added.',
              message: 'Paused until credits are added.',
              reason: 'no_funds',
              recheckAfterSeconds: 60
            }
          ],
          streaming: false,
          thinking: false
        },
        paywallPresentation: { kind: 'subscribed', showUpgrade: true }
      },
      attrs: { onPaywallAction },
      global: { plugins: [i18n] }
    })

    await user.click(screen.getByRole('button', { name: 'Add credits' }))

    expect(onPaywallAction.mock.calls).toEqual([
      ['addCredits', 'credits_exhausted']
    ])
  })
})

describe('AgentMessage thinking narration', () => {
  it('T-10 / PM-656 / FE-1328 renders complete asset URLs as hyperlinks', () => {
    const message: AssistantMessage = {
      ...createAssistantMessage('msg-link' as TurnId),
      streaming: false,
      parts: [
        {
          type: 'text',
          text: '[Download result](https://assets.example/result.png)',
          state: 'done'
        }
      ]
    }
    render(AgentMessage, {
      props: { message },
      global: { plugins: [i18n] }
    })

    expect(
      screen.getByRole('link', { name: 'Download result' })
    ).toHaveAttribute('href', 'https://assets.example/result.png')
  })

  it('T-32 / PM-663 / FE-1292 opens the Markdown copy action menu', async () => {
    const message: AssistantMessage = {
      ...createAssistantMessage('msg-actions' as TurnId),
      streaming: false,
      parts: [{ type: 'text', text: '**Ready**', state: 'done' }]
    }
    render(AgentMessage, {
      props: { message },
      global: { plugins: [i18n] }
    })

    await userEvent.click(
      screen.getByRole('button', { name: /copy as markdown/i })
    )

    expect(
      await screen.findByRole('menuitem', { name: /copy as markdown/i })
    ).toBeVisible()
  })

  it('shows the live narration text while thinking', () => {
    render(AgentMessage, {
      props: { message: thinkingMessage('Reading the graph') },
      global: { plugins: [i18n] }
    })

    expect(screen.getByText('Reading the graph')).toBeInTheDocument()
    expect(screen.queryByText('Thinking...')).not.toBeInTheDocument()
  })

  it('falls back to the static label without narration', () => {
    render(AgentMessage, {
      props: { message: thinkingMessage() },
      global: { plugins: [i18n] }
    })

    expect(screen.getByText('Thinking...')).toBeInTheDocument()
  })

  it('retains a thinking-only trace after the reply finishes', async () => {
    let message = createAssistantMessage('msg-0' as TurnId)
    const transport = createAgentEventTransport(message, (next) => {
      message = next
    })
    transport.ingest({
      type: 'agent_thinking',
      data: {
        delta: 'Considering the request',
        message_id: 'msg-0',
        thread_id: 'thread-0'
      }
    })

    const { rerender } = render(AgentMessage, {
      props: { message },
      global: { plugins: [i18n] }
    })

    expect(screen.getByRole('listitem')).toHaveTextContent(
      'Considering the request'
    )
    expect(screen.getAllByText('Considering the request')).toHaveLength(1)

    transport.ingest({
      type: 'agent_message_delta',
      data: {
        delta: 'No graph edits are needed.',
        message_id: 'msg-0',
        thread_id: 'thread-0'
      }
    })
    await rerender({ message })

    expect(screen.getByText('No graph edits are needed.')).toBeInTheDocument()
    expect(screen.getByRole('listitem')).toHaveTextContent(
      'Considering the request'
    )
    expect(
      screen.queryByRole('button', { name: /^worked/i })
    ).not.toBeInTheDocument()

    transport.ingest({
      type: 'agent_message_done',
      data: { message_id: 'msg-0', thread_id: 'thread-0' }
    })
    await rerender({ message })

    const summary = screen.getByRole('button', { name: /^worked/i })
    expect(summary).toHaveAttribute('aria-expanded', 'false')
    expect(
      screen.queryByText('Considering the request')
    ).not.toBeInTheDocument()
    expect(screen.getByText('No graph edits are needed.')).toBeInTheDocument()

    await userEvent.click(summary)
    expect(screen.getByRole('listitem')).toHaveTextContent(
      'Considering the request'
    )
  })

  it('streams every step flat, then folds the finished turn into one summary', async () => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(1000)
    let message = createAssistantMessage('msg-0' as TurnId)
    const transport = createAgentEventTransport(message, (next) => {
      message = next
    })
    transport.ingest({
      type: 'agent_thinking',
      data: {
        delta: 'Inspecting the graph',
        message_id: 'msg-0',
        thread_id: 'thread-0'
      }
    })

    const { rerender } = render(AgentMessage, {
      props: { message },
      global: { plugins: [i18n] }
    })

    expect(screen.getByText('Inspecting the graph')).toBeInTheDocument()

    clock.mockReturnValue(2400)
    transport.ingest({
      type: 'agent_tool_call',
      data: {
        tool_call_id: 'call-set-widget',
        tool_name: 'set_widget',
        status: 'success',
        duration_ms: 900,
        message_id: 'msg-0',
        thread_id: 'thread-0'
      }
    })
    await rerender({ message })

    expect(
      screen
        .getAllByRole('listitem')
        .map((row) => row.textContent.replace(/\s+/g, ' ').trim())
    ).toEqual(['Inspecting the graph', 'Set widget'])
    expect(
      screen.queryByRole('button', { name: /worked/i })
    ).not.toBeInTheDocument()

    transport.ingest({
      type: 'agent_message_done',
      data: { message_id: 'msg-0', thread_id: 'thread-0' }
    })
    await rerender({ message })

    const summary = screen.getByRole('button', {
      name: 'Worked for 3 seconds'
    })
    expect(summary).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByText('Set widget')).not.toBeInTheDocument()

    await userEvent.click(summary)
    expect(screen.getByText('Set widget')).toBeInTheDocument()
    expect(screen.getByText('Inspecting the graph')).toBeInTheDocument()
  })

  it('marks the turn as still working between the last tool and the first reply token', async () => {
    let message = createAssistantMessage('msg-0' as TurnId)
    const transport = createAgentEventTransport(message, (next) => {
      message = next
    })
    transport.ingest({
      type: 'agent_tool_call',
      data: {
        tool_call_id: 'call-ls-nodes',
        tool_name: 'ls_nodes',
        status: 'running',
        message_id: 'msg-0',
        thread_id: 'thread-0'
      }
    })

    const { rerender } = render(AgentMessage, {
      props: { message },
      global: { plugins: [i18n] }
    })

    expect(screen.queryByText('Working...')).not.toBeInTheDocument()

    transport.ingest({
      type: 'agent_tool_call',
      data: {
        tool_call_id: 'call-ls-nodes',
        tool_name: 'ls_nodes',
        status: 'success',
        message_id: 'msg-0',
        thread_id: 'thread-0'
      }
    })
    await rerender({ message })

    expect(screen.getByText('Working...')).toBeInTheDocument()

    transport.ingest({
      type: 'agent_message_delta',
      data: {
        delta: 'Here is what I found.',
        message_id: 'msg-0',
        thread_id: 'thread-0'
      }
    })
    await rerender({ message })

    expect(screen.queryByText('Working...')).not.toBeInTheDocument()

    transport.ingest({
      type: 'agent_message_done',
      data: { message_id: 'msg-0', thread_id: 'thread-0' }
    })
    await rerender({ message })

    expect(screen.queryByText('Working...')).not.toBeInTheDocument()
  })

  it('keeps resumed thinking in the open trace alongside the earlier call', () => {
    const message = thinkingMessage('Planning the next step')
    message.parts = [
      {
        type: 'tool',
        callId: 'tool_0',
        name: 'set_widget',
        state: 'done',
        ok: true
      },
      { type: 'text', text: 'The first edit is complete.', state: 'done' },
      {
        type: 'thinking',
        text: 'Planning the next step',
        state: 'streaming'
      }
    ]
    render(AgentMessage, {
      props: { message },
      global: { plugins: [i18n] }
    })

    expect(
      screen
        .getAllByRole('listitem')
        .map((row) => row.textContent.replace(/\s+/g, ' ').trim())
    ).toEqual(['Set widget', 'Planning the next step'])
    expect(screen.getByText('The first edit is complete.')).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: /^worked/i })
    ).not.toBeInTheDocument()
  })

  it('gathers text-separated tool runs into the one summary', async () => {
    const message = thinkingMessage()
    message.thinking = false
    message.streaming = false
    message.parts = [
      {
        type: 'tool',
        callId: 'tool_0',
        name: 'set_widget',
        state: 'done',
        ok: true
      },
      { type: 'text', text: 'Between calls', state: 'done' },
      {
        type: 'tool',
        callId: 'tool_1',
        name: 'add_node',
        state: 'done',
        ok: true
      }
    ]
    render(AgentMessage, {
      props: { message },
      global: { plugins: [i18n] }
    })

    const summary = screen.getByRole('button', { name: /^worked/i })
    const narration = screen.getByText('Between calls')
    expect(
      summary.compareDocumentPosition(narration) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()

    await userEvent.click(summary)
    expect(
      screen
        .getAllByRole('listitem')
        .map((row) => row.textContent.replace(/\s+/g, ' ').trim())
    ).toEqual(['Set widget', 'Add node'])
  })

  it('folds the whole turn into one timing-free accordion', async () => {
    const message = thinkingMessage()
    message.thinking = false
    message.streaming = false
    message.parts = [
      {
        type: 'thinking',
        text: 'Inspecting the graph',
        state: 'done',
        durationMs: 1300
      },
      {
        type: 'tool',
        callId: 'tool_0',
        name: 'list_slots',
        state: 'done',
        ok: true,
        durationMs: 500
      },
      {
        type: 'tool',
        callId: 'tool_1',
        name: 'set_widget',
        state: 'done',
        ok: true,
        durationMs: 800
      },
      {
        type: 'thinking',
        text: 'Checking the result',
        state: 'done',
        durationMs: 700
      },
      { type: 'text', text: 'The workflow is ready.', state: 'done' }
    ]
    render(AgentMessage, {
      props: { message },
      global: { plugins: [i18n] }
    })

    const summary = screen.getByRole('button', { name: /^worked/i })
    expect(summary).toHaveTextContent('Worked')
    expect(summary).toHaveAttribute('aria-expanded', 'false')
    expect(screen.getByText('The workflow is ready.')).toBeInTheDocument()

    await userEvent.click(summary)
    expect(
      screen
        .getAllByRole('listitem')
        .map((row) => row.textContent.replace(/\s+/g, ' ').trim())
    ).toEqual([
      'Inspecting the graph',
      'List slots',
      'Set widget',
      'Checking the result'
    ])
  })
})

describe('AgentMessage fallback content', () => {
  it('groups adjacent workflow links and renders notice severities', () => {
    const message: AssistantMessage = {
      ...thinkingMessage(),
      streaming: false,
      thinking: false,
      parts: [
        { type: 'tabLink', workflowId: 'workflow-1', name: 'First workflow' },
        { type: 'tabLink', workflowId: 'workflow-2', name: 'Second workflow' },
        { type: 'notice', level: 'info', text: 'Saved locally' },
        { type: 'notice', level: 'error', text: 'Could not publish' }
      ]
    }

    render(AgentMessage, {
      props: { message },
      global: {
        plugins: [i18n],
        stubs: {
          TabLinkCard: {
            props: ['workflowId', 'name'],
            template:
              '<span data-testid="tab-link">{{ workflowId }}:{{ name }}</span>'
          }
        }
      }
    })

    expect(
      within(screen.getByRole('group')).getAllByTestId('tab-link')
    ).toHaveLength(2)
    expect(screen.getByRole('status')).toHaveTextContent('Saved locally')
    expect(screen.getByRole('alert')).toHaveTextContent('Could not publish')
  })

  it('renders a retry-after hint on an error notice that carries retryAfterSeconds', () => {
    const message: AssistantMessage = {
      ...thinkingMessage(),
      streaming: false,
      thinking: false,
      parts: [
        {
          type: 'notice',
          level: 'error',
          text: 'Billing status is temporarily unavailable; please retry.',
          retryAfterSeconds: 30
        }
      ]
    }

    render(AgentMessage, {
      props: { message },
      global: { plugins: [i18n] }
    })

    const alert = screen.getByRole('alert')
    expect(alert).toHaveTextContent(
      'Billing status is temporarily unavailable; please retry.'
    )
    expect(alert).toHaveTextContent('You can try again in 30s.')
  })

  it('omits the retry-after hint when the notice has no retryAfterSeconds', () => {
    const message: AssistantMessage = {
      ...thinkingMessage(),
      streaming: false,
      thinking: false,
      parts: [
        {
          type: 'notice',
          level: 'error',
          text: 'This workspace is blocked. Contact support to restore access.'
        }
      ]
    }

    render(AgentMessage, {
      props: { message },
      global: { plugins: [i18n] }
    })

    expect(screen.queryByText(/try again in/i)).not.toBeInTheDocument()
  })

  it('hides completed thinking when the response did not use tools', () => {
    const message: AssistantMessage = {
      ...thinkingMessage(),
      streaming: false,
      thinking: false,
      parts: [
        {
          type: 'thinking',
          text: 'Reasoning before the answer',
          state: 'done'
        },
        { type: 'text', text: 'Finished without tools', state: 'done' }
      ]
    }

    render(AgentMessage, {
      props: { message },
      global: { plugins: [i18n] }
    })

    expect(
      screen.queryByText('Reasoning before the answer')
    ).not.toBeInTheDocument()
    expect(screen.getByText('Finished without tools')).toBeInTheDocument()
  })

  it('forwards feedback from a completed text response', async () => {
    const message: AssistantMessage = {
      ...thinkingMessage(),
      streaming: false,
      thinking: false,
      parts: [{ type: 'text', text: 'Finished', state: 'done' }]
    }

    const { emitted } = render(AgentMessage, {
      props: { message },
      global: {
        plugins: [i18n],
        stubs: {
          MessageFeedback: {
            emits: ['feedback'],
            template:
              '<button type="button" @click="$emit(\'feedback\', \'up\')">Vote up</button>'
          }
        }
      }
    })

    await userEvent.click(screen.getByRole('button', { name: 'Vote up' }))

    expect(emitted().feedback).toEqual([['up']])
  })
})

describe('AgentMessage run approval', () => {
  const approvalMessage = (
    approval: Partial<RunApprovalPart> = {}
  ): AssistantMessage => ({
    id: 'msg-approval' as TurnId,
    role: 'assistant',
    parts: [
      {
        type: 'runApproval',
        askId: 'turn-1:call-1',
        workflowId: 'workflow-1',
        workflowName: 'Portrait workflow',
        ...approval
      }
    ],
    streaming: true,
    thinking: false
  })

  it('renders the Figma copy and emits workflow, cancel, and run actions', async () => {
    const { emitted } = render(AgentMessage, {
      props: { message: approvalMessage() },
      global: { plugins: [i18n] }
    })

    expect(
      screen.getByText('Comfy Agent wants to run the workflow:')
    ).toBeInTheDocument()
    expect(screen.getByText('Do you approve?')).toBeInTheDocument()

    await userEvent.click(
      screen.getByRole('button', { name: 'Portrait workflow' })
    )
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await userEvent.click(screen.getByRole('button', { name: 'Run' }))

    expect(emitted().openWorkflow).toEqual([
      ['turn-1:call-1', 'workflow-1', 'Portrait workflow']
    ])
    expect(emitted().approvalShown).toEqual([
      ['turn-1:call-1', 'msg-approval', 'workflow-1']
    ])
    expect(emitted().answerAsk).toEqual([
      ['turn-1:call-1', { selected: ['cancel'] }],
      ['turn-1:call-1', { selected: ['run'] }]
    ])
  })

  it('shows a dismissed card read-only, without counting it as shown', () => {
    const { emitted } = render(AgentMessage, {
      props: { message: approvalMessage({ dismissed: true }) },
      global: { plugins: [i18n] }
    })

    expect(
      screen.getByText('Dismissed: you sent a new message instead.')
    ).toBeInTheDocument()
    expect(screen.getByText('Portrait workflow')).toBeInTheDocument()
    expect(screen.queryByText('Do you approve?')).not.toBeInTheDocument()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
    expect(emitted().approvalShown).toBeUndefined()
  })

  it('keeps both labels in place while disabling an in-flight answer', () => {
    render(AgentMessage, {
      props: {
        message: approvalMessage(),
        answeringAskIds: new Set(['turn-1:call-1'])
      },
      global: { plugins: [i18n] }
    })

    for (const name of ['Cancel', 'Run']) {
      const button = screen.getByRole('button', { name })
      expect(button).toBeDisabled()
      expect(button).toHaveAttribute('aria-busy', 'true')
    }
  })

  it('omits the redundant workflow name for a 1:1 bound chat', () => {
    render(AgentMessage, {
      props: {
        message: approvalMessage()
      },
      global: {
        plugins: [i18n],
        provide: { [agentBoundWorkflowIdKey as symbol]: ref('workflow-1') }
      }
    })

    expect(
      screen.getByText('Comfy Agent wants to run this workflow.')
    ).toBeInTheDocument()
    expect(screen.queryByText('Portrait workflow')).not.toBeInTheDocument()
    expect(screen.getByText('Do you approve?')).toBeInTheDocument()
  })

  it.for([
    {
      approval: { workflowName: '  ' },
      expectedLabel: 'workflow-1',
      interactive: true
    },
    {
      approval: { workflowId: undefined, workflowName: undefined },
      expectedLabel: 'this workflow',
      interactive: false
    }
  ] as const)(
    'falls back to “$expectedLabel” when backend naming data is unavailable',
    ({ approval, expectedLabel, interactive }) => {
      render(AgentMessage, {
        props: { message: approvalMessage(approval) },
        global: { plugins: [i18n] }
      })

      if (interactive) {
        expect(
          screen.getByRole('button', { name: expectedLabel })
        ).toBeInTheDocument()
      } else {
        expect(
          screen.queryByRole('button', { name: expectedLabel })
        ).not.toBeInTheDocument()
        expect(screen.getByText(expectedLabel)).toBeInTheDocument()
      }
    }
  )
})

describe('AgentMessage ask_user question', () => {
  const askMessage = (): AssistantMessage => ({
    id: toTurnId('msg-ask'),
    role: 'assistant',
    parts: [
      {
        type: 'askUser',
        askId: 'turn-1:call-1',
        prompt: 'Which model should I use?',
        options: [
          { id: 'sdxl', label: 'SDXL', description: 'Fast, 1024px' },
          { id: 'flux', label: 'Flux Dev' }
        ],
        minSelections: 1,
        maxSelections: 1,
        allowOther: false
      }
    ],
    streaming: true,
    thinking: false
  })

  it('hides the choice hint on a dismissed multi-select question', () => {
    const message = askMessage()
    const [question] = message.parts
    assert(question.type === 'askUser')
    render(AgentMessage, {
      props: {
        message: {
          ...message,
          parts: [
            { ...question, minSelections: 0, maxSelections: 2, dismissed: true }
          ]
        }
      },
      global: { plugins: [i18n] }
    })

    expect(screen.queryByText('Choose all that apply')).not.toBeInTheDocument()
  })

  it('keeps a dismissed question showing as dismissed after another tab answers it', () => {
    const message = askMessage()
    const [question] = message.parts
    assert(question.type === 'askUser')
    render(AgentMessage, {
      props: {
        message: {
          ...message,
          parts: [
            {
              ...question,
              dismissed: true,
              resolution: { status: 'answered', selected: ['flux'] }
            }
          ]
        }
      },
      global: { plugins: [i18n] }
    })

    expect(
      screen.getByText('Dismissed: you sent a new message instead.')
    ).toBeVisible()
    expect(screen.queryByText('Flux Dev')).not.toBeInTheDocument()
  })

  it('shows a dismissed question as dismissed, without answer controls', () => {
    const message = askMessage()
    render(AgentMessage, {
      props: {
        message: {
          ...message,
          parts: message.parts.map((part) => ({ ...part, dismissed: true }))
        }
      },
      global: { plugins: [i18n] }
    })

    expect(
      screen.getByText('Dismissed: you sent a new message instead.')
    ).toBeVisible()
    expect(screen.queryByRole('radio')).not.toBeInTheDocument()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('renders the question card without a working spinner and forwards the answer', async () => {
    const { emitted } = render(AgentMessage, {
      props: { message: askMessage() },
      global: { plugins: [i18n] }
    })

    expect(screen.getByText('Which model should I use?')).toBeInTheDocument()
    expect(screen.queryByText('Working...')).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('radio', { name: 'Flux Dev' }))
    await userEvent.click(screen.getByRole('button', { name: 'Submit' }))

    expect(emitted().answerAsk).toEqual([
      ['turn-1:call-1', { selected: ['flux'] }]
    ])
  })

  it('keeps an in-progress answer when an earlier ask in the message resolves', async () => {
    const message = askMessage()
    const withApproval: AssistantMessage = {
      ...message,
      parts: [
        { type: 'runApproval', askId: 'turn-1:call-0', workflowName: 'Draft' },
        ...message.parts
      ]
    }
    const { rerender } = render(AgentMessage, {
      props: { message: withApproval },
      global: { plugins: [i18n] }
    })
    await userEvent.click(screen.getByRole('radio', { name: 'Flux Dev' }))

    await rerender({ message })

    expect(screen.getByRole('radio', { name: 'Flux Dev' })).toBeChecked()
  })

  it('disables the card while its answer is in flight', () => {
    render(AgentMessage, {
      props: {
        message: askMessage(),
        answeringAskIds: new Set(['turn-1:call-1'])
      },
      global: { plugins: [i18n] }
    })

    expect(screen.getByRole('button', { name: 'Submit' })).toBeDisabled()
  })
})

describe('AgentMessage delete approval', () => {
  type AskFrame = Parameters<typeof toAskOrNoticePart>[0]

  const deleteFrame = (frame: Partial<AskFrame> = {}): AskFrame => ({
    kind: 'delete_approval',
    ask_id: 'turn-2:call-4',
    prompt: 'Delete the 2 nodes you added?',
    options: [
      { id: 'delete', label: 'Delete' },
      { id: 'keep', label: 'Keep' }
    ],
    min_selections: 1,
    max_selections: 1,
    allow_other: false,
    context: {
      action: 'delete_nodes',
      nodes: [
        { id: '12', type: 'KSampler', title: 'Hero sampler' },
        { id: '13', type: 'VAEDecode', title: '' }
      ]
    },
    ...frame
  })

  const deleteMessage = (frame: Partial<AskFrame> = {}): AssistantMessage => ({
    id: toTurnId('msg-delete'),
    role: 'assistant',
    parts: [toAskOrNoticePart(deleteFrame(frame))],
    streaming: true,
    thinking: false
  })

  it('lists the nodes it would delete', () => {
    render(AgentMessage, {
      props: { message: deleteMessage() },
      global: { plugins: [i18n] }
    })

    expect(
      screen.getByText('Delete the 2 nodes you added?')
    ).toBeInTheDocument()
    const nodes = within(
      screen.getByRole('list', {
        name: 'Nodes the agent asked to delete'
      })
    )
    expect(
      nodes.getAllByRole('listitem').map((item) => item.textContent.trim())
    ).toEqual([
      expect.stringMatching(/^Hero sampler\s*#12$/),
      expect.stringMatching(/^VAEDecode\s*#13$/)
    ])
  })

  it.for([
    { button: 'Keep', selected: 'keep' },
    { button: 'Delete', selected: 'delete' }
  ])('answers $selected from $button', async ({ button, selected }) => {
    const { emitted } = render(AgentMessage, {
      props: { message: deleteMessage() },
      global: { plugins: [i18n] }
    })

    await userEvent.click(screen.getByRole('button', { name: button }))

    expect(emitted().answerAsk).toEqual([
      ['turn-2:call-4', { selected: [selected] }]
    ])
  })

  it('disables both buttons while the answer is in flight', () => {
    render(AgentMessage, {
      props: {
        message: deleteMessage(),
        answeringAskIds: new Set(['turn-2:call-4'])
      },
      global: { plugins: [i18n] }
    })

    expect(screen.getByRole('button', { name: 'Keep' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Delete' })).toBeDisabled()
  })

  it('says how many delete targets the list leaves out', () => {
    render(AgentMessage, {
      props: {
        message: deleteMessage({
          context: {
            action: 'delete_nodes',
            nodes: [{ id: '12', type: 'KSampler' }],
            hidden_node_count: 3
          }
        })
      },
      global: { plugins: [i18n] }
    })

    expect(screen.getByText('3 more nodes not listed')).toBeVisible()
  })

  const deleteCard: DeleteApprovalPart = {
    type: 'deleteApproval',
    askId: 'turn-2:call-4',
    prompt: 'Delete the 2 nodes you added?',
    nodes: [
      { id: '12', name: 'Hero sampler' },
      { id: '13', name: 'VAEDecode' }
    ],
    hiddenNodeCount: 0
  }

  const renderResolved = (part: DeleteApprovalPart) =>
    render(AgentMessage, {
      props: { message: { ...deleteMessage(), parts: [part] } },
      global: { plugins: [i18n] }
    })

  it('keeps a dismissed delete card showing as dismissed after another tab answers it', () => {
    renderResolved({
      ...deleteCard,
      dismissed: true,
      resolution: { status: 'answered', selected: ['delete'] }
    })

    expect(
      screen.getByText('Dismissed: you sent a new message instead.')
    ).toBeVisible()
    expect(screen.queryByText('Answered: delete them')).not.toBeInTheDocument()
  })

  it('shows a dismissed delete card as dismissed, without answer controls', () => {
    renderResolved({ ...deleteCard, dismissed: true })

    expect(
      screen.getByText('Dismissed: you sent a new message instead.')
    ).toBeVisible()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it.for<{ name: string; resolution: AskUserResolution; text: string }>([
    {
      name: 'delete',
      resolution: { status: 'answered', selected: ['delete'] },
      text: 'Answered: delete them'
    },
    {
      name: 'keep',
      resolution: { status: 'answered', selected: ['keep'] },
      text: 'Answered: keep them'
    },
    {
      name: 'an answer the server did not name',
      resolution: { status: 'answered', selected: [] },
      text: 'Answered'
    },
    {
      name: 'no answer',
      resolution: { status: 'closed' },
      text: 'This request was closed without an answer.'
    },
    {
      name: 'a local retirement',
      resolution: { status: 'retired' },
      text: 'This request is no longer open here.'
    },
    {
      name: 'an unconfirmed answer',
      resolution: { status: 'unconfirmed' },
      text: "We couldn't confirm your answer. Check the canvas before trying again."
    }
  ])(
    'reads back $name once resolved, with no buttons left',
    ({ resolution, text }) => {
      renderResolved({ ...deleteCard, resolution })

      expect(screen.getByRole('status').textContent.trim()).toBe(text)
      expect(
        screen.queryByRole('button', { name: 'Delete' })
      ).not.toBeInTheDocument()
      expect(
        screen.queryByRole('button', { name: 'Keep' })
      ).not.toBeInTheDocument()
    }
  )

  it.for([
    {
      name: 'one listed node',
      hiddenNodeCount: 0,
      text: 'Answered: delete it'
    },
    {
      name: 'one listed and two unlisted nodes',
      hiddenNodeCount: 2,
      text: 'Answered: delete them'
    }
  ])('reads back a delete of $name', ({ hiddenNodeCount, text }) => {
    renderResolved({
      ...deleteCard,
      nodes: [{ id: '12' }],
      hiddenNodeCount,
      resolution: { status: 'answered', selected: ['delete'] }
    })

    expect(screen.getByRole('status').textContent.trim()).toBe(text)
  })
})

describe('AgentMessage ask the panel cannot render', () => {
  it('shows the warning notice instead of a card, without a working spinner', () => {
    render(AgentMessage, {
      props: {
        message: {
          id: toTurnId('msg-unknown'),
          role: 'assistant',
          parts: [
            toAskOrNoticePart({
              kind: 'paused',
              ask_id: 'turn-2:call-4',
              prompt: 'Erase everything?',
              options: [{ id: 'yes', label: 'Yes' }],
              min_selections: 1,
              max_selections: 1,
              allow_other: false
            })
          ],
          streaming: true,
          thinking: false
        }
      },
      global: { plugins: [i18n] }
    })

    expect(
      screen.getByText("The agent is waiting on a step this panel can't show.")
    ).toBeInTheDocument()
    expect(screen.queryByText('Erase everything?')).not.toBeInTheDocument()
    expect(screen.queryByText('Working...')).not.toBeInTheDocument()
  })
})

describe('AgentMessage turn wait status', () => {
  it.for([
    { reason: 'turn_user_full', expected: 'Waiting to start…' },
    { reason: 'user_inflight', expected: 'Waiting to start…' },
    { reason: 'turn_queue_position', expected: 'Waiting to start…' },
    { reason: 'queue_position', expected: 'Waiting to start…' },
    { reason: 'queue_full', expected: 'Waiting to start…' },
    { reason: 'workspace_inflight', expected: 'Agent is busy. Starting soon…' },
    { reason: 'fleet_capacity', expected: 'Agent is busy. Starting soon…' },
    { reason: 'upstream_throttled', expected: 'Agent is busy. Starting soon…' },
    {
      reason: 'turn_capacity_unavailable',
      expected: 'Agent is busy. Starting soon…'
    },
    { reason: 'unexpected_reason', expected: 'Agent is busy. Starting soon…' }
  ])(
    'replaces Thinking with "$expected" for wait reason $reason',
    ({ reason, expected }) => {
      render(AgentMessage, {
        props: {
          message: {
            ...createAssistantMessage(toTurnId('msg-wait')),
            waitHint: { reason, position: 0, episode: 1 }
          }
        },
        global: { plugins: [i18n] }
      })

      expect(screen.getByText(expected)).toBeInTheDocument()
      expect(screen.queryByText('Thinking...')).not.toBeInTheDocument()
      expect(screen.queryByText('Working...')).not.toBeInTheDocument()
    }
  )

  it('replaces Working with the wait row after an earlier tool call finished', () => {
    render(AgentMessage, {
      props: {
        message: {
          ...createAssistantMessage(toTurnId('msg-midturn-wait')),
          parts: [
            {
              type: 'tool',
              callId: 'c-1',
              name: 'read_graph',
              state: 'done',
              ok: true
            }
          ],
          waitHint: { reason: 'fleet_capacity', position: 0, episode: 1 }
        }
      },
      global: { plugins: [i18n] }
    })

    expect(
      screen.getByText('Agent is busy. Starting soon…')
    ).toBeInTheDocument()
    expect(screen.queryByText('Working...')).not.toBeInTheDocument()
  })

  it('hides the wait row while an open ask card is visible', () => {
    const askPart: RunApprovalPart = {
      type: 'runApproval',
      askId: 'ask-1',
      workflowName: 'Portrait'
    }
    render(AgentMessage, {
      props: {
        message: {
          ...createAssistantMessage(toTurnId('msg-wait-ask')),
          parts: [askPart],
          waitHint: { reason: 'turn_user_full', position: 0, episode: 1 }
        }
      },
      global: { plugins: [i18n] }
    })

    expect(screen.queryByText('Waiting to start…')).not.toBeInTheDocument()
  })

  it('hides the wait row once the message finishes streaming', () => {
    render(AgentMessage, {
      props: {
        message: {
          ...createAssistantMessage(toTurnId('msg-wait-done')),
          streaming: false,
          parts: [{ type: 'text', text: 'Done.', state: 'done' }],
          waitHint: { reason: 'turn_user_full', position: 0, episode: 1 }
        }
      },
      global: { plugins: [i18n] }
    })

    expect(screen.queryByText('Waiting to start…')).not.toBeInTheDocument()
  })
})
