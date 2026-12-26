import Button from '@comfyorg/design-system/button/Button'
import { render, screen } from '@testing-library/vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { createI18n } from 'vue-i18n'

import enMessages from '@/locales/en/main.json' with { type: 'json' }
import { createAttemptTracker } from '@/platform/messaging/messageLifecycle'
import type { LifecycleEvent } from '@/platform/messaging/messageLifecycle'
import { createTabLocalLocks } from '@/platform/messaging/pushedSlot'
import type { BudgetStore, DailyBudget } from '@/platform/messaging/pushedSlot'
import { defaultWhatsNewDeliveryDeps } from '@/platform/messaging/whatsNewDelivery'
import type { ReleaseNote } from '@/platform/updates/common/releaseService'
import { useReleaseStore } from '@/platform/updates/common/releaseStore'

import WhatsNewPopup from './WhatsNewPopup.vue'

vi.hoisted(() => {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
})

vi.mock(import('@/scripts/app'))

vi.mock(import('@/platform/messaging/whatsNewDelivery'), { spy: true })

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: { en: enMessages },
})

const general: ReleaseNote = {
  id: 1,
  project: 'cloud',
  version: '1.2.3',
  document_id: 'doc-general',
  content: '# General note',
  published_at: '2026-12-01T00:00:00Z',
  attention: 'high',
}

const targeted: ReleaseNote = {
  ...general,
  id: 2,
  document_id: 'doc-team',
  targeted: true,
  content: '# Team note',
}

function memoryStore(): BudgetStore {
  let value: DailyBudget | null = null
  return {
    read: () => value,
    write: (next) => {
      value = next
    },
  }
}

const day = { value: '2026-12-08' }
let events: LifecycleEvent[] = []

async function settle() {
  await vi.advanceTimersByTimeAsync(0)
  await nextTick()
  await nextTick()
}

function showNote(note: ReleaseNote) {
  Object.assign(useReleaseStore(), { recentRelease: note })
}

function renderPopup() {
  return render(WhatsNewPopup, {
    global: {
      plugins: [i18n],
      components: { Button },
      stubs: { 'i-lucide-x': true, 'i-lucide-external-link': true },
    },
  })
}

describe('WhatsNewPopup with the real delivery gate', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 11, 8, 12))
    day.value = '2026-12-08'
    events = []
    let id = 0
    const store = memoryStore()
    vi.mocked(defaultWhatsNewDeliveryDeps).mockImplementation(() => ({
      locks: createTabLocalLocks(),
      store,
      tracker: createAttemptTracker(
        { installId: 'install-1' },
        (event) => {
          events.push(event)
        },
        () => `id-${++id}`,
      ),
      today: () => day.value,
      now: () => Date.now(),
    }))
    Object.assign(useReleaseStore(), { shouldShowPopup: true, releases: [] })
    useReleaseStore().fetchReleases = vi.fn()
    useReleaseStore().reportSurfaceShown = vi.fn()
  })

  const shownCount = () =>
    events.filter((event) => event.kind === 'shown').length

  it('does not swap in a targeted note of the same version on the same day', async () => {
    showNote(general)
    renderPopup()
    await settle()
    expect(screen.getByText(/General note/)).toBeInTheDocument()
    expect(shownCount()).toBe(1)

    showNote(targeted)
    await settle()

    expect(screen.queryByText(/Team note/)).not.toBeInTheDocument()
    expect(shownCount()).toBe(1)
    expect(useReleaseStore().reportSurfaceShown).toHaveBeenCalledTimes(1)
  })

  it('shows the targeted note on the next day', async () => {
    showNote(general)
    const first = renderPopup()
    await settle()
    first.unmount()

    vi.setSystemTime(new Date(2026, 11, 9, 12))
    day.value = '2026-12-09'
    showNote(targeted)
    renderPopup()
    await settle()

    expect(screen.getByText(/Team note/)).toBeInTheDocument()
    expect(shownCount()).toBe(2)
  })
})
