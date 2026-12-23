import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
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
    expect(screen.getByTestId('mcp-disconnect')).toBeVisible()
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
    expect(screen.getByTestId('mcp-disconnect')).toBeVisible()
    expect(screen.queryByText(/connected/i)).not.toBeInTheDocument()
  })

  it('opens and closes the setup steps of a used assistant', async () => {
    const user = userEvent.setup()
    renderPicker({ lastUsed: { claude: twoHoursAgo() } })
    const toggle = screen.getByTestId('mcp-steps-toggle')
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(toggle).toHaveTextContent('Show setup steps')

    await user.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(toggle).toHaveTextContent('Hide setup steps')
    expect(screen.getByTestId('mcp-setup-steps')).toBeVisible()
    expect(screen.getByTestId('mcp-disconnect')).toBeVisible()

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
})
