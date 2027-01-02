import userEvent from '@testing-library/user-event'
import { render, screen, within } from '@testing-library/vue'
import { fromAny } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { createI18n } from 'vue-i18n'

import enMessages from '@/locales/en/main.json' with { type: 'json' }
import LocalMcpSidebarTab from '@/platform/localMcp/components/LocalMcpSidebarTab.vue'
import {
  getLocalMcpAddress,
  getLocalMcpClients,
  LOCAL_MCP_INSTALL_COMMAND,
} from '@/platform/localMcp/localMcpClients'
import { useLocalMcpStore } from '@/platform/localMcp/useLocalMcpStore'

const copyToClipboard = vi.hoisted(() => vi.fn())
vi.mock(import('@/composables/useCopyToClipboard'), () => ({
  useCopyToClipboard: () => ({ copied: ref(false), copyToClipboard }),
}))
vi.mock(import('@comfyorg/telemetry'))

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: { en: enMessages },
})

function renderTab() {
  return render(LocalMcpSidebarTab, {
    global: {
      plugins: [i18n],
      stubs: {
        SidebarTabTemplate: { template: '<div><slot name="body" /></div>' },
      },
    },
  })
}

describe('LocalMcpSidebarTab', () => {
  beforeEach(() => {
    localStorage.clear()
    copyToClipboard.mockReset()
    delete window.__comfyDesktop2
  })

  it('tracks the panel opening on mount', () => {
    const store = useLocalMcpStore()
    const trackOpened = vi.spyOn(store, 'trackOpened')
    renderTab()
    expect(trackOpened).toHaveBeenCalledOnce()
  })

  it('shows no connected banner at first', () => {
    renderTab()
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it.for(['claude_code', 'claude_desktop', 'cursor'])(
    'shows setup for %s',
    (id) => {
      renderTab()
      expect(screen.getByTestId(`local-mcp-client-${id}`)).toBeInTheDocument()
    },
  )

  it('shows the connected banner once an agent has connected', () => {
    useLocalMcpStore().connected = true
    renderTab()
    expect(screen.getByRole('status')).toHaveTextContent(/connected/i)
  })

  it('copies a client config and tracks the path chosen', async () => {
    const user = userEvent.setup()
    const store = useLocalMcpStore()
    const trackPathSelected = vi.spyOn(store, 'trackPathSelected')
    renderTab()

    await user.click(
      within(screen.getByTestId('local-mcp-client-cursor')).getByRole(
        'button',
        {
          name: /copy/i,
        },
      ),
    )

    const cursorConfig = getLocalMcpClients(
      getLocalMcpAddress(window.location),
    ).find((c) => c.id === 'cursor')!
    expect(copyToClipboard).toHaveBeenCalledWith(cursorConfig.config)
    expect(trackPathSelected).toHaveBeenCalledWith('cursor', 'copy_config')
  })

  it('copies the install command and tracks it', async () => {
    const user = userEvent.setup()
    const store = useLocalMcpStore()
    const trackPathSelected = vi.spyOn(store, 'trackPathSelected')
    renderTab()

    await user.click(screen.getByTestId('local-mcp-copy-install'))

    expect(copyToClipboard).toHaveBeenCalledWith(LOCAL_MCP_INSTALL_COMMAND)
    expect(trackPathSelected).toHaveBeenCalledWith(undefined, 'copy_install')
  })

  it('tracks opening the docs', async () => {
    const user = userEvent.setup()
    const store = useLocalMcpStore()
    const trackPathSelected = vi.spyOn(store, 'trackPathSelected')
    renderTab()

    await user.click(screen.getByTestId('local-mcp-docs'))

    expect(trackPathSelected).toHaveBeenCalledWith(undefined, 'open_docs')
  })

  describe('in Desktop', () => {
    const tools = {
      comfyMcp: '/install/ComfyUI/.venv/bin/comfy-mcp',
      comfy: '/install/ComfyUI/.venv/bin/comfy',
    }

    const settle = () => new Promise((resolve) => setTimeout(resolve))

    function withDesktopTools(
      getLocalMcpTools: () => Promise<typeof tools | null>,
    ) {
      window.__comfyDesktop2 = fromAny<
        NonNullable<Window['__comfyDesktop2']>,
        unknown
      >({
        getLocalMcpTools,
      })
    }

    it('shows configs with Desktop tool paths and no pip command', async () => {
      const trackDesktopToolsFailed = vi.spyOn(
        useLocalMcpStore(),
        'trackDesktopToolsFailed',
      )
      withDesktopTools(() => Promise.resolve(tools))
      renderTab()
      await settle()

      expect(trackDesktopToolsFailed).not.toHaveBeenCalled()

      expect(
        screen.getByTestId('local-mcp-desktop-installed'),
      ).toBeInTheDocument()
      expect(screen.queryByTestId('local-mcp-install')).not.toBeInTheDocument()
      expect(screen.getByTestId('local-mcp-client-cursor')).toHaveTextContent(
        tools.comfyMcp,
      )
    })

    it('shows progress while Desktop installs the tools', async () => {
      withDesktopTools(() => new Promise(() => {}))
      renderTab()
      await settle()

      expect(
        screen.getByTestId('local-mcp-desktop-installing'),
      ).toBeInTheDocument()
      expect(screen.queryByTestId('local-mcp-install')).not.toBeInTheDocument()
      const cursor = screen.getByTestId('local-mcp-client-cursor')
      expect(within(cursor).queryByRole('button')).not.toBeInTheDocument()
      expect(cursor).not.toHaveTextContent('comfy-mcp')
    })

    it.for<{
      name: string
      result: () => Promise<typeof tools | null>
      reason: 'unavailable' | 'rejected'
    }>([
      {
        name: 'returns null',
        result: () => Promise.resolve(null),
        reason: 'unavailable',
      },
      {
        name: 'fails',
        result: () => Promise.reject(new Error('install failed')),
        reason: 'rejected',
      },
    ])(
      'falls back to the pip command when Desktop $name',
      async ({ result, reason }) => {
        const trackDesktopToolsFailed = vi.spyOn(
          useLocalMcpStore(),
          'trackDesktopToolsFailed',
        )
        withDesktopTools(result)
        renderTab()
        await settle()

        expect(trackDesktopToolsFailed).toHaveBeenCalledExactlyOnceWith(reason)
        expect(screen.getByTestId('local-mcp-install')).toBeInTheDocument()
        expect(
          screen.getByTestId('local-mcp-client-cursor'),
        ).not.toHaveTextContent(tools.comfyMcp)
      },
    )
  })
})
