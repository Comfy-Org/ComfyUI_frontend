import { useTelemetry } from '@comfyorg/telemetry'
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
      'Connect Comfy to Claude',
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
    const note = screen.queryByText('Desktop installs Comfy MCP for you.')
    if (note) expect(note).not.toBeVisible()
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
      'Connect Comfy to Claude',
    )
    expect(screen.queryByTestId('mcp-last-used')).not.toBeInTheDocument()
    expect(screen.getByTestId('mcp-setup-steps')).toBeVisible()
  })

  it('never shows the used state for ChatGPT', async () => {
    const user = userEvent.setup()
    renderPicker({ lastUsed: { chatgpt: twoHoursAgo() } })
    await user.click(screen.getByTestId('mcp-assistant-chatgpt'))
    expect(screen.getByTestId('mcp-card-title')).toHaveTextContent(
      'Connect Comfy to ChatGPT',
    )
    expect(screen.queryByTestId('mcp-last-used')).not.toBeInTheDocument()
  })

  describe('Steps', () => {
    function stepTexts() {
      return screen
        .getAllByTestId('mcp-step')
        .map((step) => step.textContent?.replace(/\s+/g, ' ').trim())
    }

    it('shows the header and numbered Comfy Cloud steps with the address inside its step', () => {
      renderPicker({ targets: 'cloud' })
      expect(screen.getByTestId('mcp-card-blurb')).toHaveTextContent(
        'Use Comfy in Claude on the web or in the Claude desktop app.',
      )
      expect(screen.getByTestId('mcp-steps-heading')).toHaveTextContent(
        'Or do it by hand',
      )
      const steps = screen.getAllByTestId('mcp-step')
      expect(steps).toHaveLength(3)
      expect(steps[1]).toHaveTextContent('2Paste this server URL')
      expect(steps[1]).toContainElement(screen.getByTestId('mcp-cloud-address'))
      const test = screen.getByTestId('mcp-test-step')
      expect(test).toHaveTextContent(
        'To test it, ask Claude: "List my Comfy workflows."',
      )
      expect(test.closest('ol')).toBeNull()
      expect(screen.queryByTestId('mcp-step-scope')).not.toBeInTheDocument()
    })

    it('splits both into two labelled lists that each start at 1', () => {
      renderPicker()
      expect(
        screen.getAllByRole('list').map((list) => ({
          name: document
            .getElementById(list.getAttribute('aria-labelledby')!)
            ?.textContent?.trim(),
          first: list.querySelector('li')?.textContent?.trim().slice(0, 1),
          count: list.querySelectorAll('li').length,
        })),
      ).toEqual([
        { name: 'Local (this computer)', first: '1', count: 3 },
        { name: 'Comfy Cloud', first: '1', count: 3 },
      ])
      const [, cloud] = screen.getAllByTestId('mcp-step-group')
      expect(cloud).toHaveTextContent(
        /^Comfy CloudAdd to Claude.*Or do it by hand1In Claude, open Plugins/,
      )
    })

    it('keeps numbering on for Other on both, with only the sign-in labelled Comfy Cloud', async () => {
      const user = userEvent.setup()
      renderPicker()
      await user.click(screen.getByTestId('mcp-assistant-other'))
      expect(stepTexts().map((t) => t?.slice(0, 1))).toEqual([
        '1',
        '2',
        '3',
        '4',
      ])
    })

    it('puts the test prompt after the list for every assistant and target', async () => {
      const user = userEvent.setup()
      for (const targets of ['both', 'local', 'cloud'] as const) {
        const { unmount } = renderPicker({ targets })
        for (const id of ['claude', 'cursor', 'claudeCode', 'other']) {
          await user.click(screen.getByTestId(`mcp-assistant-${id}`))
          const test = screen.getByTestId('mcp-test-step')
          expect(test.closest('ol')).toBeNull()
          const lists = screen.getAllByRole('list')
          expect(
            lists.at(-1)!.compareDocumentPosition(test) &
              Node.DOCUMENT_POSITION_FOLLOWING,
          ).toBeTruthy()
        }
        unmount()
      }
    })

    it('shows the Claude Code plugin step without the marketplace note', async () => {
      const user = userEvent.setup()
      renderPicker({ targets: 'cloud' })
      await user.click(screen.getByTestId('mcp-assistant-claudeCode'))
      expect(stepTexts()[0]).toMatch(
        /^1In Claude Code, run these commands\/plugin/,
      )
    })

    it('puts the install command first when Comfy MCP is not installed', () => {
      renderPicker({ targets: 'local', needsInstall: true })
      expect(stepTexts()[0]).toContain('Install Comfy MCP')
      expect(screen.getAllByTestId('mcp-setup-code')[0]).toHaveTextContent(
        'pip install',
      )
    })

    it('uses a quiet copy icon that keeps its label and tracks the copy', async () => {
      const trackLocalMcpEvent = vi.fn()
      vi.mocked(useTelemetry).mockReturnValue({
        trackLocalMcpEvent,
      } as unknown as ReturnType<typeof useTelemetry>)
      const user = userEvent.setup()
      renderPicker({ targets: 'cloud' })
      const button = screen.getByRole('button', { name: 'Copy server address' })
      expect(button.className).not.toContain('bg-foreground')
      expect(button).not.toHaveTextContent('Copy')
      await user.click(button)
      expect(trackLocalMcpEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          properties: expect.objectContaining({
            action: 'copy_address',
            assistant: 'claude',
          }),
        }),
      )
    })
  })

  describe('Add button', () => {
    function trackSpy() {
      const trackLocalMcpEvent = vi.fn()
      vi.mocked(useTelemetry).mockReturnValue({
        trackLocalMcpEvent,
      } as unknown as ReturnType<typeof useTelemetry>)
      return trackLocalMcpEvent
    }

    it('opens Claude with the address filled in, above the by-hand steps, and tracks it', async () => {
      const trackLocalMcpEvent = trackSpy()
      const user = userEvent.setup()
      renderPicker({ targets: 'cloud' })
      const button = screen.getByRole('link', { name: 'Add to Claude' })
      expect(button.getAttribute('href')).toContain(
        'connectorUrl=https%3A%2F%2Fcloud.comfy.org%2Fmcp',
      )
      expect(button).toHaveAttribute('target', '_blank')
      expect(screen.getByTestId('mcp-add-action')).toHaveTextContent(
        'It should be cloud.comfy.org.',
      )
      button.addEventListener('click', (e) => e.preventDefault())
      await user.click(button)
      expect(trackLocalMcpEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          properties: expect.objectContaining({
            action: 'open_add_to_assistant',
            assistant: 'claude',
          }),
        }),
      )
    })

    it('sits with the Comfy Cloud steps on both, not above the Local ones', () => {
      renderPicker()
      expect(screen.getByTestId('mcp-steps-heading')).toHaveTextContent('Steps')
      const [local, cloud] = screen.getAllByTestId('mcp-step-group')
      expect(local).not.toContainElement(screen.getByTestId('mcp-add-action'))
      expect(cloud).toContainElement(screen.getByTestId('mcp-add-action'))
      expect(cloud).toContainElement(screen.getByTestId('mcp-by-hand'))
    })

    it('is hidden for Local only', () => {
      renderPicker({ targets: 'local' })
      expect(screen.queryByTestId('mcp-add-action')).not.toBeInTheDocument()
    })

    it('opens the Comfy Cloud page in ChatGPT, with no note', async () => {
      const user = userEvent.setup()
      renderPicker()
      await user.click(screen.getByTestId('mcp-assistant-chatgpt'))
      expect(
        screen
          .getByRole('link', { name: 'Add to ChatGPT' })
          .getAttribute('href'),
      ).toContain('chatgpt.com/plugins/')
      expect(screen.getByTestId('mcp-add-action')).not.toHaveTextContent(
        'directory',
      )
      expect(screen.getByTestId('mcp-steps-heading')).toHaveTextContent(
        'Or do it by hand',
      )
      expect(screen.getAllByTestId('mcp-step')[0]).toHaveTextContent(
        'In ChatGPT, open Plugins and search for Comfy Cloud',
      )
    })

    it('has no button for ChatGPT on Local only', async () => {
      const user = userEvent.setup()
      renderPicker({ targets: 'local' })
      await user.click(screen.getByTestId('mcp-assistant-chatgpt'))
      expect(screen.queryByTestId('mcp-add-action')).not.toBeInTheDocument()
    })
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
