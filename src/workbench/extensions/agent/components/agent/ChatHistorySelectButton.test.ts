import userEvent from '@testing-library/user-event'
import { render, screen, within } from '@testing-library/vue'
import { describe, expect, it } from 'vitest'
import { defineComponent } from 'vue'

import { i18n } from '@/i18n'

import ChatHistorySelectButton from './ChatHistorySelectButton.vue'

describe('ChatHistorySelectButton', () => {
  it('announces loading outside the disabled button and allows selection when ready', async () => {
    const { emitted, rerender } = render(ChatHistorySelectButton, {
      props: { title: 'Portrait chat', loading: true },
      global: { plugins: [i18n] }
    })
    const button = screen.getByRole('button', { name: 'Portrait chat' })

    expect(button).toBeDisabled()
    expect(button).toHaveAttribute('aria-busy', 'true')
    expect(within(button).queryByRole('status')).not.toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent(
      i18n.global.t('g.loading')
    )

    await rerender({ loading: false })

    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    expect(button).toBeEnabled()
    await userEvent.click(button)
    expect(emitted().select).toEqual([[]])
  })

  it('describes the failed chat with an external alert and clears it on retry', async () => {
    const { rerender } = render(ChatHistorySelectButton, {
      props: { title: 'Portrait chat', failed: true },
      global: { plugins: [i18n] }
    })
    const button = screen.getByRole('button', { name: 'Portrait chat' })

    expect(button).toHaveAccessibleDescription(
      i18n.global.t('agent.historyOpenFailed')
    )
    expect(within(button).queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent(
      i18n.global.t('agent.historyOpenFailed')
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
        `
      }),
      { global: { plugins: [i18n] } }
    )
    const first = screen.getByRole('button', { name: 'Portrait chat' })
    const second = screen.getByRole('button', { name: 'Landscape chat' })

    expect(first).toHaveAccessibleDescription(
      i18n.global.t('agent.historyOpenFailed')
    )
    expect(second).toHaveAccessibleDescription(
      i18n.global.t('agent.historyOpenFailed')
    )
    expect(first.getAttribute('aria-describedby')).not.toBe(
      second.getAttribute('aria-describedby')
    )

    await rerender({ firstFailed: false })

    expect(first).not.toHaveAccessibleDescription()
    expect(second).toHaveAccessibleDescription(
      i18n.global.t('agent.historyOpenFailed')
    )
  })
})

describe('ChatHistorySelectButton canvas chats', () => {
  const { t } = i18n.global
  function mount(props: Record<string, unknown>) {
    return render(ChatHistorySelectButton, {
      props: { title: 'Blurry faces', ...props },
      global: { plugins: [i18n] }
    })
  }

  it('names the node a canvas chat is about', () => {
    mount({ subtitle: 'CLIP Text Encode (Prompt) +1', status: 'seen' })

    expect(screen.getByTestId('chat-history-node')).toHaveTextContent(
      'CLIP Text Encode (Prompt) +1'
    )
    expect(
      screen.getByRole('button', {
        name: `Blurry faces, CLIP Text Encode (Prompt) +1, ${t('agent.canvas.status.seen')}`
      })
    ).toBeVisible()
  })

  it.for([
    { status: 'waiting', mark: 'bg-warning' },
    { status: 'done', mark: 'bg-success' },
    { status: 'failed', mark: 'bg-destructive' },
    { status: 'working', mark: 'motion-safe:animate-spin' }
  ] as const)(
    'shows and names the $status pin state on the row',
    ({ status, mark }) => {
      mount({ subtitle: 'KSampler', status })

      expect(
        screen.getByRole('button', {
          name: `Blurry faces, KSampler, ${t(`agent.canvas.status.${status}`)}`
        })
      ).toBeVisible()
      expect(screen.getByTestId('chat-history-status')).toHaveClass(mark)
    }
  )

  it('keeps a panel chat to its title', () => {
    mount({})

    expect(screen.queryByTestId('chat-history-node')).toBeNull()
    expect(screen.getByRole('button', { name: 'Blurry faces' })).toBeVisible()
  })

  it('names every node of a multi-node chat and uses the node icon', () => {
    render(ChatHistorySelectButton, {
      props: {
        title: 'Blurry faces',
        subtitle: 'KSampler +1',
        nodeList: 'KSampler, Load VAE (removed)'
      },
      global: { plugins: [i18n] }
    })

    expect(
      screen.getByRole('button', {
        name: 'Blurry faces, KSampler, Load VAE (removed)'
      })
    ).toBeInTheDocument()
    expect(screen.getByTestId('chat-history-node')).toHaveTextContent(
      'KSampler +1'
    )
    expect(screen.getByTestId('chat-history-node-icon')).toHaveClass(
      'icon-[comfy--node]'
    )
  })

  it('uses the workflow icon for a chat about the whole workflow', () => {
    render(ChatHistorySelectButton, {
      props: { title: 'Ideas', subtitle: 'Workflow', onWorkflow: true },
      global: { plugins: [i18n] }
    })

    expect(screen.getByTestId('chat-history-node-icon')).toHaveClass(
      'icon-[lucide--workflow]'
    )
  })
})
