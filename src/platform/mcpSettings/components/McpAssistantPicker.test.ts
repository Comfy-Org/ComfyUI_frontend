import userEvent from '@testing-library/user-event'
import { render, screen, waitFor } from '@testing-library/vue'
import { describe, expect, it, vi } from 'vitest'
import type { ComponentProps } from 'vue-component-type-helpers'
import { createI18n } from 'vue-i18n'

import en from '@/locales/en/main.json'

import McpAssistantPicker from './McpAssistantPicker.vue'

vi.mock(import('@comfyorg/telemetry'))
vi.mock(import('@/composables/useCopyToClipboard'), () => ({
  useCopyToClipboard: () => ({ copyToClipboard: vi.fn() }),
}))

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: { en },
})

function twoHoursAgo() {
  return Date.now() - 2 * 60 * 60 * 1000
}

function expectStepsHidden() {
  const steps = screen.queryByTestId('mcp-setup-steps')
  if (steps) expect(steps).not.toBeVisible()
}

type Props = ComponentProps<typeof McpAssistantPicker>

function renderPicker(props: Partial<Props> = {}) {
  return render(McpAssistantPicker, {
    props: { targets: 'both', ...props },
    global: { plugins: [i18n] },
  })
}

describe('McpAssistantPicker', () => {
  it('shows the full setup and no status for an assistant not used yet', () => {
    renderPicker({ lastUsed: { cursor: twoHoursAgo() } })
    expect(screen.getByTestId('mcp-card-title')).toHaveTextContent(
      'Add Comfy to Claude',
    )
    expect(screen.queryByTestId('mcp-last-used')).not.toBeInTheDocument()
    expect(screen.queryByTestId('mcp-steps-toggle')).not.toBeInTheDocument()
    expect(screen.getByTestId('mcp-setup-steps')).toBeVisible()
    expect(screen.getByTestId('mcp-disconnect-toggle')).toBeVisible()
  })

  it('shows a used assistant with its last use and the steps collapsed', () => {
    renderPicker({ lastUsed: { claude: twoHoursAgo() } })
    expect(screen.getByTestId('mcp-card-title')).toHaveTextContent(
      'Comfy in Claude',
    )
    expect(screen.getByTestId('mcp-last-used')).toHaveTextContent(
      'Last used 2 hours ago',
    )
    expectStepsHidden()
    expect(screen.getByTestId('mcp-disconnect-toggle')).toBeVisible()
    expect(screen.queryByText(/connected/i)).not.toBeInTheDocument()
  })

  it('opens and closes the setup steps of a used assistant', async () => {
    const user = userEvent.setup()
    renderPicker({ lastUsed: { claude: twoHoursAgo() } })
    const toggle = screen.getByTestId('mcp-steps-toggle')
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(toggle).toHaveTextContent('Setup steps')

    await user.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByTestId('mcp-setup-steps')).toBeVisible()
    expect(screen.getByTestId('mcp-disconnect-toggle')).toBeVisible()

    await user.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expectStepsHidden()
  })

  it('never shows the used state for Comfy Cloud only', () => {
    renderPicker({ targets: 'cloud', lastUsed: { claude: twoHoursAgo() } })
    expect(screen.getByTestId('mcp-card-title')).toHaveTextContent(
      'Add Comfy to Claude',
    )
    expect(screen.queryByTestId('mcp-last-used')).not.toBeInTheDocument()
    expect(screen.getByTestId('mcp-setup-steps')).toBeVisible()
  })

  it('never shows the used state for ChatGPT', async () => {
    const user = userEvent.setup()
    renderPicker({ lastUsed: { chatgpt: twoHoursAgo() } })
    await user.click(screen.getByTestId('mcp-assistant-chatgpt'))
    expect(screen.getByTestId('mcp-card-title')).toHaveTextContent(
      'Add Comfy to ChatGPT',
    )
    expect(screen.queryByTestId('mcp-last-used')).not.toBeInTheDocument()
  })

  describe('Disconnect section', () => {
    function expectDisconnectClosed() {
      expect(screen.getByTestId('mcp-disconnect-toggle')).toHaveAttribute(
        'aria-expanded',
        'false',
      )
      const content = screen.queryByTestId('mcp-disconnect-content')
      if (content) expect(content).not.toBeVisible()
    }

    it('is collapsed by default in used and not used cards', () => {
      renderPicker({ lastUsed: { claude: twoHoursAgo() } })
      expect(screen.getByTestId('mcp-disconnect-toggle')).toHaveTextContent(
        'Disconnect',
      )
      expectDisconnectClosed()
    })

    it('opens and closes', async () => {
      const user = userEvent.setup()
      renderPicker()
      const toggle = screen.getByTestId('mcp-disconnect-toggle')
      await user.click(toggle)
      expect(toggle).toHaveAttribute('aria-expanded', 'true')
      expect(screen.getByTestId('mcp-disconnect-content')).toBeVisible()
      expect(screen.getAllByTestId('mcp-disconnect-line')).toHaveLength(2)
      await user.click(toggle)
      expectDisconnectClosed()
    })

    it('collapses again when switching assistant', async () => {
      const user = userEvent.setup()
      renderPicker()
      await user.click(screen.getByTestId('mcp-disconnect-toggle'))
      await user.click(screen.getByTestId('mcp-assistant-claudeCode'))
      expectDisconnectClosed()
    })

    it('collapses again when Set up for changes', async () => {
      const user = userEvent.setup()
      const { rerender } = renderPicker()
      await user.click(screen.getByTestId('mcp-disconnect-toggle'))
      await rerender({ targets: 'local' })
      await waitFor(expectDisconnectClosed)
    })

    it('shows the Claude Code commands to copy, without a white button', async () => {
      const user = userEvent.setup()
      renderPicker()
      await user.click(screen.getByTestId('mcp-assistant-claudeCode'))
      await user.click(screen.getByTestId('mcp-disconnect-toggle'))
      const blocks = screen.getAllByTestId('mcp-disconnect-code')
      expect(blocks).toHaveLength(2)
      expect(blocks[0]).toHaveTextContent('claude mcp remove comfy-mcp')
      expect(blocks[1]).toHaveTextContent(
        'claude plugin uninstall comfy-cloud@comfy-skills',
      )
      for (const block of blocks)
        expect(block.querySelector('button')?.className).not.toContain(
          'bg-foreground',
        )
    })

    it('has no section for ChatGPT on Local only', async () => {
      const user = userEvent.setup()
      renderPicker({ targets: 'local' })
      await user.click(screen.getByTestId('mcp-assistant-chatgpt'))
      expect(screen.queryByTestId('mcp-disconnect')).not.toBeInTheDocument()
    })
  })
})
