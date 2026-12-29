import userEvent from '@testing-library/user-event'
import { render, screen, within } from '@testing-library/vue'
import { describe, expect, it } from 'vitest'
import { defineComponent } from 'vue'

import { i18n } from '@/i18n'
import { WORKFLOW_STATUS_I18N_KEYS } from '@/stores/executionStore'

import ChatHistorySelectButton from './ChatHistorySelectButton.vue'

describe('ChatHistorySelectButton', () => {
  it('announces loading outside the disabled button and allows selection when ready', async () => {
    const { emitted, rerender } = render(ChatHistorySelectButton, {
      props: { title: 'Portrait chat', loading: true },
      global: { plugins: [i18n] },
    })
    const button = screen.getByRole('button', { name: 'Portrait chat' })

    expect(button).toBeDisabled()
    expect(button).toHaveAttribute('aria-busy', 'true')
    expect(within(button).queryByRole('status')).not.toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent(
      i18n.global.t('g.loading'),
    )

    await rerender({ loading: false })

    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    expect(button).toBeEnabled()
    await userEvent.click(button)
    expect(emitted().select).toEqual([[]])
  })

  it('describes a result row with its preview, date, current marker and workflow', () => {
    render(ChatHistorySelectButton, {
      props: {
        title: 'Weekly plan',
        preview: 'Help me plan the week',
        date: 'Sep 9',
        current: true,
        workflowName: 'Portrait flow',
      },
      global: { plugins: [i18n] },
    })

    const button = screen.getByRole('button', { name: 'Weekly plan' })

    expect(button).toHaveAccessibleDescription(
      expect.stringMatching(
        /Help me plan the week.*Sep 9.*Current chat.*Portrait flow/,
      ),
    )
  })

  it('keeps a dense row described by nothing but its own error', () => {
    render(ChatHistorySelectButton, {
      props: { title: 'Portrait chat' },
      global: { plugins: [i18n] },
    })

    expect(
      screen.getByRole('button', { name: 'Portrait chat' }),
    ).not.toHaveAccessibleDescription()
  })

  it('describes the failed chat with an external alert and clears it on retry', async () => {
    const { rerender } = render(ChatHistorySelectButton, {
      props: { title: 'Portrait chat', failed: true },
      global: { plugins: [i18n] },
    })
    const button = screen.getByRole('button', { name: 'Portrait chat' })

    expect(button).toHaveAccessibleDescription(
      i18n.global.t('agent.historyOpenFailed'),
    )
    expect(within(button).queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent(
      i18n.global.t('agent.historyOpenFailed'),
    )
    expect(button).toBeEnabled()

    await rerender({ failed: false, loading: true })

    expect(button).not.toHaveAccessibleDescription()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(button).toBeDisabled()
  })

  it('keeps each failed row associated with its own error', async () => {
    const { rerender } = render(
      defineComponent({
        components: { ChatHistorySelectButton },
        props: { firstFailed: { type: Boolean, default: true } },
        template: `
          <ChatHistorySelectButton title="Portrait chat" :failed="firstFailed" />
          <ChatHistorySelectButton title="Landscape chat" failed />
        `,
      }),
      { global: { plugins: [i18n] } },
    )
    const first = screen.getByRole('button', { name: 'Portrait chat' })
    const second = screen.getByRole('button', { name: 'Landscape chat' })

    expect(first).toHaveAccessibleDescription(
      i18n.global.t('agent.historyOpenFailed'),
    )
    expect(second).toHaveAccessibleDescription(
      i18n.global.t('agent.historyOpenFailed'),
    )
    expect(first.getAttribute('aria-describedby')).not.toBe(
      second.getAttribute('aria-describedby'),
    )

    await rerender({ firstFailed: false })

    expect(first).not.toHaveAccessibleDescription()
    expect(second).toHaveAccessibleDescription(
      i18n.global.t('agent.historyOpenFailed'),
    )
  })

  it('renders the workflow subtitle while keeping the button accessible name equal to the title', () => {
    render(ChatHistorySelectButton, {
      props: { title: 'Portrait chat', subtitle: 'Portrait retouch' },
      global: { plugins: [i18n] },
    })

    expect(screen.getByRole('button', { name: 'Portrait chat' })).toBeVisible()
    expect(screen.getByText('Portrait retouch')).toBeVisible()
  })

  it.for([
    ['waiting', 'g.agentNeedsApproval'],
    ['failed', WORKFLOW_STATUS_I18N_KEYS.failed],
    ['busy', 'g.agentWorking'],
    ['unseen', 'g.agentFinishedUnseen'],
  ] as const)(
    'renders the %s tab status icon in the leading slot',
    ([kind, labelKey]) => {
      render(ChatHistorySelectButton, {
        props: {
          title: 'Portrait chat',
          status: { kind, labelKey },
        },
        global: { plugins: [i18n] },
      })

      const icon = screen.getByTestId('workflow-tab-status')
      expect(icon).toHaveAttribute('data-status', kind)
      expect(icon).toHaveAttribute('aria-label', i18n.global.t(labelKey))
    },
  )

  it('reserves leading space without rendering an icon when status is absent', () => {
    render(ChatHistorySelectButton, {
      props: { title: 'Portrait chat' },
      global: { plugins: [i18n] },
    })

    expect(screen.getByTestId('workflow-tab-status-slot')).toHaveAttribute(
      'aria-hidden',
      'true',
    )
    expect(screen.queryByTestId('workflow-tab-status')).toBeNull()
  })
})
