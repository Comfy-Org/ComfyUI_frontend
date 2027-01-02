import { useTelemetry } from '@comfyorg/telemetry'
import userEvent from '@testing-library/user-event'
import { render, screen, within } from '@testing-library/vue'
import { describe, expect, it, vi } from 'vitest'
import { createI18n } from 'vue-i18n'

import en from '@/locales/en/main.json'
import McpSettingsPanel from '@/platform/mcpSettings/components/McpSettingsPanel.vue'

vi.mock(import('@comfyorg/telemetry'))

const copyToClipboard = vi.fn(async () => true)
vi.mock(import('@/composables/useCopyToClipboard'), () => ({
  useCopyToClipboard: () => ({ copyToClipboard }),
}))

function renderPanel() {
  const i18n = createI18n({ legacy: false, locale: 'en', messages: { en } })
  render(McpSettingsPanel, { global: { plugins: [i18n] } })
  return userEvent.setup()
}

function card() {
  return within(screen.getByTestId('mcp-assistant-card'))
}

function step(index: number) {
  return within(card().getAllByTestId('mcp-step')[index])
}

function trackedEvent(assistant: string, action: string) {
  return {
    name: 'app:mcp_settings_action_taken',
    properties: { assistant, action },
  }
}

describe('McpSettingsPanel', () => {
  it.for([
    {
      tile: 'Claude',
      title: 'Connect Comfy to Claude',
      buttons: ['Add to Claude'],
      heading: 'Or do it by hand',
      steps: 4,
    },
    {
      tile: 'ChatGPT',
      title: 'Connect Comfy to ChatGPT',
      buttons: ['Add to ChatGPT'],
      heading: 'Or do it by hand',
      steps: 2,
    },
    {
      tile: 'Grok Build (Cursor)',
      title: 'Connect Comfy to Grok Build (Cursor)',
      buttons: ['Add to Grok Build'],
      heading: 'Or do it by hand',
      steps: 4,
    },
    {
      tile: 'Claude Code',
      title: 'Connect Comfy to Claude Code',
      buttons: [],
      heading: 'Steps',
      steps: 4,
    },
    {
      tile: 'Other',
      title: 'Connect Comfy to your assistant',
      buttons: [],
      heading: 'Steps',
      steps: 3,
    },
  ])(
    'shows the $tile card with its own numbered steps',
    async ({ tile, title, buttons, heading, steps }) => {
      const user = renderPanel()
      await user.click(screen.getByRole('button', { name: tile }))

      expect(card().getByRole('heading', { name: title })).toBeVisible()
      expect(
        card()
          .queryAllByRole('link', { name: /^Add to/ })
          .map((l) => l.textContent.trim()),
      ).toEqual(buttons)
      expect(
        within(card().getByRole('list', { name: heading })).getAllByRole(
          'listitem',
        ),
      ).toHaveLength(steps)
    },
  )

  it('opens Claude with the address filled in and tracks the click', async () => {
    const user = renderPanel()
    const button = card().getByRole('link', { name: 'Add to Claude' })
    expect(button).toHaveAttribute(
      'href',
      expect.stringContaining(
        'connectorUrl=https%3A%2F%2Fcloud.comfy.org%2Fmcp',
      ),
    )
    expect(button).toHaveAttribute('target', '_blank')
    expect(
      card().getByText(/Claude will ask you to check the address/),
    ).toBeVisible()

    button.addEventListener('click', (event) => event.preventDefault())
    await user.click(button)

    expect(
      useTelemetry()!.trackMcpSettingsEvent,
    ).toHaveBeenCalledExactlyOnceWith(
      trackedEvent('claude', 'open_add_to_assistant'),
    )
  })

  it('copies the server address from inside its step and tracks it', async () => {
    const user = renderPanel()
    expect(step(1).getByText('Paste this server URL')).toBeVisible()
    expect(
      step(2).getByText('Click Continue, name it Comfy, then click Add'),
    ).toBeVisible()
    expect(
      step(3).getByText(
        'Sign in to Comfy in your browser and choose a workspace',
      ),
    ).toBeVisible()
    expect(step(1).getByText('https://cloud.comfy.org/mcp')).toBeVisible()

    await user.click(
      card().getByRole('button', { name: 'Copy server address' }),
    )

    expect(copyToClipboard).toHaveBeenCalledExactlyOnceWith(
      'https://cloud.comfy.org/mcp',
    )
    expect(
      useTelemetry()!.trackMcpSettingsEvent,
    ).toHaveBeenCalledExactlyOnceWith(trackedEvent('claude', 'copy_address'))
  })

  it('does not track a copy that fails', async () => {
    copyToClipboard.mockResolvedValueOnce(false)
    const user = renderPanel()

    await user.click(
      card().getByRole('button', { name: 'Copy server address' }),
    )

    expect(copyToClipboard).toHaveBeenCalledOnce()
    expect(useTelemetry()!.trackMcpSettingsEvent).not.toHaveBeenCalled()
  })

  it('opens Grok Build with an install link for the same server entry', async () => {
    const user = renderPanel()
    await user.click(
      screen.getByRole('button', { name: 'Grok Build (Cursor)' }),
    )
    const button = card().getByRole('link', { name: 'Add to Grok Build' })
    const href = button.getAttribute('href')!
    const link = new URL(href)

    expect(`${link.protocol}//${link.host}${link.pathname}`).toBe(
      'cursor://anysphere.cursor-deeplink/mcp/install',
    )
    expect(link.searchParams.get('name')).toBe('comfy-cloud')
    expect(JSON.parse(atob(link.searchParams.get('config')!))).toEqual({
      url: 'https://cloud.comfy.org/mcp',
    })
    expect(href).toBe(
      'cursor://anysphere.cursor-deeplink/mcp/install?name=comfy-cloud&config=eyJ1cmwiOiJodHRwczovL2Nsb3VkLmNvbWZ5Lm9yZy9tY3AifQ%3D%3D',
    )
    expect(button).not.toHaveAttribute('target')
    expect(
      card().getByText(
        'Opens Grok Build. Click Install, then connect comfy-cloud, sign in to Comfy and choose a workspace.',
      ),
    ).toBeVisible()

    button.addEventListener('click', (event) => event.preventDefault())
    await user.click(button)

    expect(
      useTelemetry()!.trackMcpSettingsEvent,
    ).toHaveBeenCalledExactlyOnceWith(
      trackedEvent('cursor', 'open_add_to_assistant'),
    )
  })

  it('opens ChatGPT at the Comfy Cloud plugin and tracks the click', async () => {
    const user = renderPanel()
    await user.click(screen.getByRole('button', { name: 'ChatGPT' }))
    const button = card().getByRole('link', { name: 'Add to ChatGPT' })
    expect(button).toHaveAttribute(
      'href',
      'https://chatgpt.com/plugins/plugin_asdk_app_6ae24f703c9081919dd9866d417a1c2b?open_in_app',
    )
    expect(button).toHaveAttribute('target', '_blank')

    button.addEventListener('click', (event) => event.preventDefault())
    await user.click(button)

    expect(
      useTelemetry()!.trackMcpSettingsEvent,
    ).toHaveBeenCalledExactlyOnceWith(
      trackedEvent('chatgpt', 'open_add_to_assistant'),
    )
  })

  it('copies the Grok Build config with only the address and tracks it', async () => {
    const user = renderPanel()
    await user.click(
      screen.getByRole('button', { name: 'Grok Build (Cursor)' }),
    )

    await user.click(card().getByRole('button', { name: 'Copy config' }))

    expect(copyToClipboard).toHaveBeenCalledExactlyOnceWith(
      JSON.stringify(
        {
          mcpServers: { 'comfy-cloud': { url: 'https://cloud.comfy.org/mcp' } },
        },
        null,
        2,
      ),
    )
    expect(
      useTelemetry()!.trackMcpSettingsEvent,
    ).toHaveBeenCalledExactlyOnceWith(trackedEvent('cursor', 'copy_config'))
  })

  it.for([
    {
      button: 'Copy marketplace command',
      command: '/plugin marketplace add Comfy-Org/comfy-skills',
      action: 'copy_add_marketplace',
    },
    {
      button: 'Copy install command',
      command: '/plugin install comfy-cloud@comfy-skills',
      action: 'copy_install_plugin',
    },
  ])(
    'gives Claude Code one command per step: $button',
    async ({ button, command, action }) => {
      const user = renderPanel()
      await user.click(screen.getByRole('button', { name: 'Claude Code' }))

      await user.click(card().getByRole('button', { name: button }))

      expect(copyToClipboard).toHaveBeenCalledExactlyOnceWith(command)
      expect(
        useTelemetry()!.trackMcpSettingsEvent,
      ).toHaveBeenCalledExactlyOnceWith(trackedEvent('claude_code', action))
    },
  )

  it('names Grok Build in full in the title, then plainly', async () => {
    const user = renderPanel()
    await user.click(
      screen.getByRole('button', { name: 'Grok Build (Cursor)' }),
    )

    expect(step(1).getByText('Restart Grok Build')).toBeVisible()
    expect(
      step(3).getByText('Sign in to Comfy and choose a workspace'),
    ).toBeVisible()
    expect(card().queryByText(/API key/)).not.toBeInTheDocument()
    expect(
      card().getByText(
        'To test it, ask Grok Build: "List my Comfy workflows."',
      ),
    ).toBeVisible()
    await user.click(card().getByRole('button', { name: 'Disconnect' }))
    expect(card().getByText(/from Grok Build's mcp\.json/)).toBeVisible()
  })

  it('tracks the API key link for other assistants', async () => {
    const user = renderPanel()
    await user.click(screen.getByRole('button', { name: 'Other' }))

    const link = card().getByRole('link', { name: 'Comfy Cloud API key' })
    link.addEventListener('click', (event) => event.preventDefault())
    await user.click(link)

    expect(
      useTelemetry()!.trackMcpSettingsEvent,
    ).toHaveBeenCalledExactlyOnceWith(trackedEvent('other', 'create_api_key'))
  })

  it('puts the test prompt after the steps, outside the list', () => {
    renderPanel()
    const prompt = card().getByText(
      'To test it, ask Claude: "List my Comfy workflows."',
    )
    expect(
      within(card().getByRole('list')).queryByText(/To test it/),
    ).not.toBeInTheDocument()
    expect(prompt).toBeVisible()
  })

  describe('Disconnect', () => {
    it('starts closed and opens to show how to remove Comfy', async () => {
      const user = renderPanel()
      const toggle = card().getByRole('button', { name: 'Disconnect' })
      expect(toggle).toHaveAttribute('aria-expanded', 'false')

      await user.click(toggle)

      expect(toggle).toHaveAttribute('aria-expanded', 'true')
      expect(
        card().getByText('In Claude, open Plugins and remove Comfy.'),
      ).toBeVisible()
    })

    it('gives Claude Code a command to copy and tracks it apart from setup', async () => {
      const user = renderPanel()
      await user.click(screen.getByRole('button', { name: 'Claude Code' }))
      await user.click(card().getByRole('button', { name: 'Disconnect' }))
      await user.click(card().getByRole('button', { name: 'Copy command' }))

      expect(copyToClipboard).toHaveBeenCalledExactlyOnceWith(
        'claude plugin uninstall comfy-cloud@comfy-skills',
      )
      expect(
        useTelemetry()!.trackMcpSettingsEvent,
      ).toHaveBeenCalledExactlyOnceWith(
        trackedEvent('claude_code', 'copy_disconnect_command'),
      )
    })

    it('closes again when another assistant is chosen', async () => {
      const user = renderPanel()
      await user.click(card().getByRole('button', { name: 'Disconnect' }))
      await user.click(
        screen.getByRole('button', { name: 'Grok Build (Cursor)' }),
      )

      expect(
        card().getByRole('button', { name: 'Disconnect' }),
      ).toHaveAttribute('aria-expanded', 'false')
    })
  })
})
