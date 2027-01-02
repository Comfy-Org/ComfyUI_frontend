import { useReleaseStore } from '@/platform/updates/common/releaseStore'
beforeEach(() => {
  Object.assign(useReleaseStore(), {
    recentRelease: null as ReleaseNote | null,
  })
  Object.assign(useReleaseStore(), { shouldShowPopup: false })
  vi.mocked(useReleaseStore().handleWhatsNewSeen).mockReturnValue(undefined)
  vi.mocked(useReleaseStore().reportSurfaceShown).mockReturnValue(undefined)
  Object.assign(useReleaseStore(), { releases: [] as ReleaseNote[] })
  vi.mocked(useReleaseStore().fetchReleases).mockResolvedValue(undefined)
})
import Button from '@comfyorg/design-system/button/Button'
import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick, toValue } from 'vue'
import { createI18n } from 'vue-i18n'

import enMessages from '@/locales/en/main.json' with { type: 'json' }
import {
  gateWhatsNewDelivery,
  whatsNewDeliveryKey,
} from '@/platform/messaging/whatsNewDelivery'
import type { ReleaseNote } from '@/platform/updates/common/releaseService'

import WhatsNewPopup from './WhatsNewPopup.vue'

vi.hoisted(() => {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
})

// Mock dependencies
const mockTranslations: Record<string, string> = {
  'g.close': 'Close',
  'whatsNewPopup.later': 'Later',
  'whatsNewPopup.learnMore': 'Learn More',
  'whatsNewPopup.noReleaseNotes': 'No release notes available',
}
const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: { en: enMessages },
})

vi.mock<unknown>(import('@/i18n'), () => ({
  i18n: {
    global: {
      locale: {
        value: 'en',
      },
    },
  },
  t: (key: string, params?: Record<string, string>) => {
    return params
      ? `${mockTranslations[key] || key}:${JSON.stringify(params)}`
      : mockTranslations[key] || key
  },
  d: (date: Date) => date.toLocaleDateString(),
}))

vi.mock(import('@/utils/formatUtil'), () => ({
  formatVersionAnchor: vi.fn((version: string) => version.replace(/\./g, '')),
}))

vi.mock(import('@/utils/markdownRendererUtil'), () => ({
  renderMarkdownToHtml: vi.fn((content: string) => `<div>${content}</div>`),
}))

vi.mock(import('@/scripts/app'))

const delivery = vi.hoisted(() => ({
  confirmShown: vi.fn(),
  dismiss: vi.fn(),
  stop: vi.fn(),
}))

vi.mock(import('@/platform/messaging/whatsNewDelivery'), async () => {
  const { computed, toValue } = await import('vue')
  return {
    whatsNewDeliveryKey: vi.fn(({ version }: { version: string }) => version),
    defaultWhatsNewDeliveryDeps: vi.fn(),
    gateWhatsNewDelivery: vi.fn((wanted) => ({
      ...delivery,
      allowed: computed(() => toValue(wanted)),
    })),
  }
})

// Mock release store

describe('WhatsNewPopup', () => {
  const renderComponent = (props = {}) => {
    return render(WhatsNewPopup, {
      global: {
        plugins: [i18n],
        components: { Button },
        stubs: {
          'i-lucide-x': true,
          'i-lucide-external-link': true,
        },
      },
      props,
    })
  }

  beforeEach(() => {
    Object.assign(useReleaseStore(), { recentRelease: null })
    Object.assign(useReleaseStore(), { shouldShowPopup: false })
    useReleaseStore().releases = []
    useReleaseStore().handleWhatsNewSeen = vi.fn()
    useReleaseStore().fetchReleases = vi.fn()
    delivery.dismiss.mockClear()
  })

  it('does not render when shouldShow is false', () => {
    Object.assign(useReleaseStore(), { shouldShowPopup: false })
    const { container } = renderComponent()
    // oxlint-disable-next-line testing-library/no-container, testing-library/no-node-access
    expect(container.querySelector('.whats-new-popup')).toBeNull()
  })

  it('reports the popup only when it is visible', async () => {
    Object.assign(useReleaseStore(), { shouldShowPopup: true })
    Object.assign(useReleaseStore(), {
      recentRelease: {
        id: 1,
        project: 'comfyui',
        version: '1.2.3',
        content: '# Test Release',
        published_at: '2023-12-01T00:00:00Z',
        attention: 'high',
      } satisfies ReleaseNote,
    })

    const { rerender } = renderComponent({ isVisible: false })
    expect(screen.queryByText(/Test Release/)).not.toBeInTheDocument()
    expect(useReleaseStore().reportSurfaceShown).not.toHaveBeenCalled()

    await rerender({ isVisible: true })
    expect(screen.getByText(/Test Release/)).toBeInTheDocument()
    expect(
      useReleaseStore().reportSurfaceShown,
    ).toHaveBeenCalledExactlyOnceWith('whats_new_popup', '1.2.3')
  })

  it('asks for the delivery slot only once visible and keeps it while hidden after showing', async () => {
    Object.assign(useReleaseStore(), { shouldShowPopup: true })
    Object.assign(useReleaseStore(), {
      recentRelease: {
        id: 1,
        project: 'comfyui',
        version: '1.2.3',
        content: '# Test Release',
        published_at: '2023-12-01T00:00:00Z',
        attention: 'high',
      } satisfies ReleaseNote,
    })

    const { rerender } = renderComponent({ isVisible: false })
    const [wanted] = vi.mocked(gateWhatsNewDelivery).mock.lastCall!
    expect(toValue(wanted)).toBeNull()

    await rerender({ isVisible: true })
    expect(toValue(wanted)).toBe('1.2.3')

    await rerender({ isVisible: false })
    expect(screen.queryByText(/Test Release/)).not.toBeInTheDocument()
    expect(toValue(wanted)).toBe('1.2.3')
  })

  it('waits until visible before asking for a second note of the same version', async () => {
    vi.mocked(whatsNewDeliveryKey).mockImplementation(
      ({ version, document_id }) =>
        document_id ? `${version}:${document_id}` : version,
    )
    Object.assign(useReleaseStore(), { shouldShowPopup: true })
    Object.assign(useReleaseStore(), {
      recentRelease: {
        id: 1,
        version: '1.2.3',
        document_id: 'doc-general',
        content: '# General note',
      } as ReleaseNote,
    })

    const { rerender } = renderComponent({ isVisible: true })
    const [wanted] = vi.mocked(gateWhatsNewDelivery).mock.lastCall!
    expect(toValue(wanted)).toBe('1.2.3:doc-general')

    await rerender({ isVisible: false })
    Object.assign(useReleaseStore(), {
      recentRelease: {
        id: 2,
        version: '1.2.3',
        document_id: 'doc-team',
        content: '# Team note',
      } as ReleaseNote,
    })
    await nextTick()
    expect(toValue(wanted)).toBeNull()

    await rerender({ isVisible: true })
    expect(toValue(wanted)).toBe('1.2.3:doc-team')
    expect(screen.getByText(/Team note/)).toBeInTheDocument()
  })

  it('calls handleWhatsNewSeen when close button is clicked', async () => {
    Object.assign(useReleaseStore(), { shouldShowPopup: true })
    Object.assign(useReleaseStore(), {
      recentRelease: {
        version: '1.2.3',
        content: '# Test Release',
      } as ReleaseNote,
    })

    const user = userEvent.setup()
    renderComponent()

    await user.click(screen.getByRole('button', { name: /close/i }))

    expect(useReleaseStore().handleWhatsNewSeen).toHaveBeenCalledWith('1.2.3')
    expect(delivery.dismiss).toHaveBeenCalledOnce()
  })

  it('confirms the pushed slot once the popup is on screen', async () => {
    Object.assign(useReleaseStore(), { shouldShowPopup: true })
    Object.assign(useReleaseStore(), {
      recentRelease: {
        version: '1.2.3',
        content: '# Test Release',
      } as ReleaseNote,
    })
    delivery.confirmShown.mockClear()

    renderComponent()
    await nextTick()

    expect(screen.getByText(/Test Release/)).toBeInTheDocument()
    expect(delivery.confirmShown).toHaveBeenCalledOnce()
  })

  it('generates correct changelog URL', () => {
    Object.assign(useReleaseStore(), { shouldShowPopup: true })
    Object.assign(useReleaseStore(), {
      recentRelease: {
        version: '1.2.3',
        content: '# Test Release',
      } as ReleaseNote,
    })

    renderComponent()

    const learnMoreLink = screen.getByRole('link')
    expect(learnMoreLink.getAttribute('href')).toContain(
      'docs.comfy.org/changelog',
    )
  })

  it('handles missing release content gracefully', () => {
    Object.assign(useReleaseStore(), { shouldShowPopup: true })
    Object.assign(useReleaseStore(), {
      recentRelease: {
        version: '1.2.3',
        content: '',
      } as ReleaseNote,
    })

    const { container } = renderComponent()

    // oxlint-disable-next-line testing-library/no-container, testing-library/no-node-access
    expect(container.querySelector('.content-text')).not.toBeNull()
  })

  it('emits whats-new-dismissed event when popup is closed', async () => {
    Object.assign(useReleaseStore(), { shouldShowPopup: true })
    Object.assign(useReleaseStore(), {
      recentRelease: {
        version: '1.2.3',
        content: '# Test Release',
      } as ReleaseNote,
    })

    const onDismissed = vi.fn()
    const user = userEvent.setup()
    renderComponent({ 'onWhats-new-dismissed': onDismissed })

    await user.click(screen.getByRole('button', { name: /close/i }))

    expect(onDismissed).toHaveBeenCalled()
  })

  it('shows again when a different note arrives after being closed', async () => {
    Object.assign(useReleaseStore(), { shouldShowPopup: true })
    Object.assign(useReleaseStore(), {
      recentRelease: {
        id: 1,
        version: '1.2.3',
        content: '# General note',
      } as ReleaseNote,
    })

    const user = userEvent.setup()
    renderComponent()
    await user.click(screen.getByRole('button', { name: /close/i }))
    expect(screen.queryByRole('button', { name: /close/i })).toBeNull()

    Object.assign(useReleaseStore(), {
      recentRelease: {
        id: 2,
        version: '1.2.3',
        content: '# Targeted note',
      } as ReleaseNote,
    })

    expect(await screen.findByRole('button', { name: /close/i })).toBeTruthy()
  })

  it('keeps a note that arrives while the previous close is being saved', async () => {
    Object.assign(useReleaseStore(), { shouldShowPopup: true })
    Object.assign(useReleaseStore(), {
      recentRelease: {
        id: 1,
        version: '1.2.3',
        document_id: 'doc-general',
        content: '# General note',
      } as ReleaseNote,
    })
    useReleaseStore().handleWhatsNewSeen = vi.fn(() => {
      Object.assign(useReleaseStore(), {
        recentRelease: {
          id: 2,
          version: '1.2.3',
          document_id: 'doc-team',
          content: '# Team note',
        } as ReleaseNote,
      })
    })

    const user = userEvent.setup()
    renderComponent()
    await user.click(screen.getByRole('button', { name: /close/i }))

    expect(await screen.findByText(/Team note/)).toBeInTheDocument()
  })

  it('reports a new note of the same version while the popup stays open', async () => {
    Object.assign(useReleaseStore(), { shouldShowPopup: true })
    Object.assign(useReleaseStore(), {
      recentRelease: {
        id: 1,
        version: '1.2.3',
        document_id: 'doc-general',
        content: '# General note',
      } as ReleaseNote,
    })
    renderComponent()

    Object.assign(useReleaseStore(), {
      recentRelease: {
        id: 2,
        version: '1.2.3',
        document_id: 'doc-team',
        content: '# Targeted note',
      } as ReleaseNote,
    })
    await nextTick()

    expect(useReleaseStore().reportSurfaceShown).toHaveBeenCalledTimes(2)
  })

  it('fetches releases on mount when not already loaded', async () => {
    Object.assign(useReleaseStore(), { shouldShowPopup: true })
    useReleaseStore().releases = []

    renderComponent()

    expect(useReleaseStore().fetchReleases).toHaveBeenCalled()
  })

  it('does not fetch releases when already loaded', async () => {
    Object.assign(useReleaseStore(), { shouldShowPopup: true })
    useReleaseStore().releases = [{ version: '1.0.0' } as ReleaseNote]

    renderComponent()

    expect(useReleaseStore().fetchReleases).not.toHaveBeenCalled()
  })

  it('processes markdown content correctly', async () => {
    const mockMarkdownRendererModule = (await vi.importMock(
      '@/utils/markdownRendererUtil',
    )) as { renderMarkdownToHtml: ReturnType<typeof vi.fn> }
    const mockMarkdownRenderer = vi.mocked(
      mockMarkdownRendererModule.renderMarkdownToHtml,
    )
    mockMarkdownRenderer.mockReturnValue('<h1>Processed Content</h1>')

    Object.assign(useReleaseStore(), { shouldShowPopup: true })
    Object.assign(useReleaseStore(), {
      recentRelease: {
        version: '1.2.3',
        content: '# Original Title\n\nContent',
      } as ReleaseNote,
    })

    renderComponent()

    expect(mockMarkdownRenderer).toHaveBeenCalledWith(
      '# Original Title\n\nContent',
    )
  })
})
