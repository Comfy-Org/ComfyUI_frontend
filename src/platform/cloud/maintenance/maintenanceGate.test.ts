import { screen } from '@testing-library/vue'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { nextTick } from 'vue'

import { startMaintenanceGate } from './maintenanceGate'
import { reportBackendResponse } from './maintenanceStore'

type FlagsListener = (
  flags: string[],
  variants: Record<string, string | boolean>,
  context?: { errorsLoading?: boolean },
) => void

const mocks = vi.hoisted(() => ({
  isCloud: true,
  flagListeners: [] as FlagsListener[],
  freshFlags: {} as Record<string, boolean>,
  reloadFeatureFlags: vi.fn(),
}))

vi.mock<unknown>(import('posthog-js'), () => ({
  default: {
    isFeatureEnabled: (flag: string, options?: { fresh?: boolean }) =>
      options?.fresh ? mocks.freshFlags[flag] : true,
    onFeatureFlags: (listener: FlagsListener) => {
      mocks.flagListeners.push(listener)
    },
    reloadFeatureFlags: mocks.reloadFeatureFlags,
  },
}))

vi.mock(import('@/platform/distribution/types'), () => ({
  get isCloud() {
    return mocks.isCloud
  },
  isDesktop: false,
}))

vi.mock(import('@/scripts/api'))

const TITLE = 'Comfy Cloud is down for scheduled maintenance'

function maintenanceRefusal(retryAfter?: string): Response {
  return new Response(null, {
    status: 503,
    headers: {
      'X-Comfy-Maintenance': '1',
      ...(retryAfter ? { 'Retry-After': retryAfter } : {}),
    },
  })
}

function answerFrom(path: string, status: number): Response {
  const response = new Response(null, { status })
  Object.defineProperty(response, 'url', {
    value: `https://cloud.example/api${path}`,
  })
  return response
}

function loadPageAt(search: string): void {
  window.history.replaceState(null, '', `/${search}`)
}

function mockBackendProbe() {
  return vi.mocked(fetch)
}

function probeThatNeverAnswers() {
  return mockBackendProbe().mockImplementation(
    (_input, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () =>
          reject(new DOMException('Aborted', 'AbortError')),
        )
      }),
  )
}

const recovered = () => answerFrom('/system_stats', 200)

function useFakeTimers(): void {
  vi.useFakeTimers()
  onTestFinished(() => {
    vi.useRealTimers()
  })
}

function startGate() {
  const gate = startMaintenanceGate()
  onTestFinished(gate.stop)
  return gate
}

async function deliverFlags(
  flags: Record<string, boolean>,
  context?: { errorsLoading?: boolean },
): Promise<void> {
  mocks.freshFlags = flags
  for (const listener of mocks.flagListeners) listener([], {}, context)
  await nextTick()
}

async function pollsPassWithFlagAnswer(
  polls: number,
  ...answer: Parameters<typeof deliverFlags>
): Promise<void> {
  for (let poll = 0; poll < polls; poll++) {
    await vi.advanceTimersByTimeAsync(60_000)
    await deliverFlags(...answer)
  }
}

async function backendAnswers(response: Response): Promise<void> {
  reportBackendResponse(response)
  await nextTick()
}

describe('maintenance gate', () => {
  beforeEach(() => {
    mocks.isCloud = true
    mocks.flagListeners = []
    mocks.freshFlags = {}
    localStorage.clear()
    loadPageAt('')
  })

  it('shows nothing while the flag is absent and the backend answers', async () => {
    const gate = startGate()
    await gate.watchFlag()
    await deliverFlags({})
    await backendAnswers(new Response(null, { status: 200 }))

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('shows the page with a status link while the flag is on, and leaves when it turns off', async () => {
    const gate = startGate()
    await gate.watchFlag()

    await deliverFlags({ 'maintenance-page': true })

    expect(screen.getByRole('heading', { name: TITLE })).toBeVisible()
    expect(
      screen.getByRole('link', { name: 'Check the status page' }),
    ).toHaveAttribute('href', expect.stringContaining('status.comfy.org'))

    await deliverFlags({ 'maintenance-page': false })

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('ignores a flag value that this page session did not load from the server', async () => {
    const gate = startGate()
    await gate.watchFlag()

    await deliverFlags({})

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('keeps the page when a flag reload fails', async () => {
    const gate = startGate()
    await gate.watchFlag()
    await deliverFlags({ 'maintenance-page': true })

    await deliverFlags({}, { errorsLoading: true })

    expect(screen.getByRole('heading', { name: TITLE })).toBeVisible()
  })

  it('asks PostHog again at each poll while the flag holds the page', async () => {
    useFakeTimers()
    const probe = mockBackendProbe()
    const gate = startGate()
    await gate.watchFlag()
    await deliverFlags({ 'maintenance-page': true })

    await vi.advanceTimersByTimeAsync(60_000)

    expect(mocks.reloadFeatureFlags).toHaveBeenCalledOnce()
    expect(probe).not.toHaveBeenCalled()
  })

  it('shows the page for a 503 that carries the maintenance header, without PostHog', async () => {
    startGate()

    await backendAnswers(maintenanceRefusal())

    expect(screen.getByRole('heading', { name: TITLE })).toBeVisible()
  })

  it('shows nothing for a 503 without the maintenance header', async () => {
    startGate()

    await backendAnswers(new Response(null, { status: 503 }))

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('shows nothing off Cloud', async () => {
    mocks.isCloud = false
    startGate()

    await backendAnswers(maintenanceRefusal())

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('asks the backend again after Retry-After and leaves once it answers', async () => {
    useFakeTimers()
    const probe = mockBackendProbe()
      .mockResolvedValueOnce(maintenanceRefusal('30'))
      .mockResolvedValueOnce(answerFrom('/system_stats', 401))
    startGate()
    await backendAnswers(maintenanceRefusal('30'))

    await vi.advanceTimersByTimeAsync(29_000)
    expect(probe).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(1_000)
    expect(probe).toHaveBeenCalledOnce()
    expect(screen.getByRole('heading', { name: TITLE })).toBeVisible()

    await vi.advanceTimersByTimeAsync(30_000)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    await vi.advanceTimersByTimeAsync(300_000)
    expect(probe).toHaveBeenCalledTimes(2)
  })

  it('keeps the page and keeps asking when the backend cannot be reached', async () => {
    useFakeTimers()
    const probe = mockBackendProbe().mockRejectedValue(new TypeError('offline'))
    startGate()
    await backendAnswers(maintenanceRefusal('30'))

    await vi.advanceTimersByTimeAsync(60_000)

    expect(probe).toHaveBeenCalledTimes(2)
    expect(screen.getByRole('heading', { name: TITLE })).toBeVisible()
  })

  it('shows the page on a fresh load where the features read succeeds and the next request is refused', async () => {
    startGate()
    await backendAnswers(answerFrom('/features', 200))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    await backendAnswers(maintenanceRefusal())
    expect(screen.getByRole('heading', { name: TITLE })).toBeVisible()

    await backendAnswers(answerFrom('/features', 200))
    expect(screen.getByRole('heading', { name: TITLE })).toBeVisible()
  })

  it.for(['?maintenance=skip', '?maintenance=skip&other=1'])(
    'shows nothing for either trigger when the page loads with %s',
    async (search) => {
      loadPageAt(search)
      const gate = startGate()
      await gate.watchFlag()

      await deliverFlags({ 'maintenance-page': true })
      await backendAnswers(maintenanceRefusal())

      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    },
  )

  it('keeps skipping the page on later loads in the same browser', async () => {
    loadPageAt('?maintenance=skip')
    startMaintenanceGate().stop()
    loadPageAt('')
    startGate()

    await backendAnswers(maintenanceRefusal())

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('shows the page again after a load with ?maintenance=show', async () => {
    loadPageAt('?maintenance=skip')
    startMaintenanceGate().stop()
    loadPageAt('?maintenance=show')
    startMaintenanceGate().stop()
    loadPageAt('')
    startGate()

    await backendAnswers(maintenanceRefusal())

    expect(screen.getByRole('heading', { name: TITLE })).toBeVisible()
  })

  it('stays when another request succeeds after a refusal, and asks the backend early', async () => {
    useFakeTimers()
    const probe = mockBackendProbe().mockResolvedValue(maintenanceRefusal())
    startGate()
    await backendAnswers(maintenanceRefusal())

    await backendAnswers(answerFrom('/queue', 200))
    expect(screen.getByRole('heading', { name: TITLE })).toBeVisible()
    expect(probe).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(2_000)
    expect(probe).toHaveBeenCalledOnce()
    expect(screen.getByRole('heading', { name: TITLE })).toBeVisible()
  })

  it('leaves early once the backend confirms what another request hinted', async () => {
    useFakeTimers()
    mockBackendProbe().mockResolvedValue(recovered())
    startGate()
    await backendAnswers(maintenanceRefusal())

    await backendAnswers(answerFrom('/queue', 200))
    await vi.advanceTimersByTimeAsync(2_000)

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('asks the backend once for a burst of successful requests', async () => {
    useFakeTimers()
    const probe = mockBackendProbe().mockResolvedValue(maintenanceRefusal())
    startGate()
    await backendAnswers(maintenanceRefusal())

    await backendAnswers(answerFrom('/queue', 200))
    await vi.advanceTimersByTimeAsync(500)
    await backendAnswers(answerFrom('/history', 200))
    await vi.advanceTimersByTimeAsync(500)
    await backendAnswers(answerFrom('/queue', 200))
    await vi.advanceTimersByTimeAsync(2_000)

    expect(probe).toHaveBeenCalledOnce()
  })

  it('covers the app again for a late refusal until the backend confirms it is back', async () => {
    useFakeTimers()
    mockBackendProbe().mockResolvedValue(recovered())
    startGate()
    await backendAnswers(maintenanceRefusal())
    await vi.advanceTimersByTimeAsync(60_000)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    await backendAnswers(maintenanceRefusal())
    expect(screen.getByRole('heading', { name: TITLE })).toBeVisible()

    await backendAnswers(answerFrom('/queue', 200))
    await vi.advanceTimersByTimeAsync(2_000)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('stays while the flag is on even after the backend answers', async () => {
    useFakeTimers()
    const probe = mockBackendProbe().mockResolvedValue(recovered())
    const gate = startGate()
    await gate.watchFlag()
    await deliverFlags({ 'maintenance-page': true })
    await backendAnswers(maintenanceRefusal())

    await vi.advanceTimersByTimeAsync(70_000)

    expect(probe).toHaveBeenCalledOnce()
    expect(screen.getByRole('heading', { name: TITLE })).toBeVisible()
  })

  it('gives up on a backend probe that does not answer in ten seconds and asks again', async () => {
    useFakeTimers()
    const probe = probeThatNeverAnswers()
    startGate()
    await backendAnswers(maintenanceRefusal('30'))

    await vi.advanceTimersByTimeAsync(30_000)
    expect(probe).toHaveBeenCalledOnce()

    await vi.advanceTimersByTimeAsync(9_000)
    expect(probe.mock.calls[0][1]?.signal?.aborted).toBe(false)

    await vi.advanceTimersByTimeAsync(1_000)
    expect(probe.mock.calls[0][1]?.signal?.aborted).toBe(true)

    await vi.advanceTimersByTimeAsync(30_000)
    expect(probe).toHaveBeenCalledTimes(2)
    expect(screen.getByRole('heading', { name: TITLE })).toBeVisible()
  })

  it('cancels a pending backend probe when the gate stops', async () => {
    useFakeTimers()
    const probe = probeThatNeverAnswers()
    const gate = startGate()
    await backendAnswers(maintenanceRefusal('30'))
    await vi.advanceTimersByTimeAsync(30_000)

    gate.stop()

    expect(probe.mock.calls[0][1]?.signal?.aborted).toBe(true)
    await vi.advanceTimersByTimeAsync(300_000)
    expect(probe).toHaveBeenCalledOnce()
  })

  it('sends no backend probe once the gate stops while it waits for PostHog', async () => {
    useFakeTimers()
    const probe = mockBackendProbe().mockResolvedValue(recovered())
    const gate = startGate()
    await gate.watchFlag()
    await backendAnswers(maintenanceRefusal('30'))
    await vi.advanceTimersByTimeAsync(31_000)

    gate.stop()
    await vi.advanceTimersByTimeAsync(300_000)

    expect(probe).not.toHaveBeenCalled()
  })

  it('asks the backend at the pace of the latest refusal', async () => {
    useFakeTimers()
    const probe = mockBackendProbe().mockResolvedValue(
      maintenanceRefusal('300'),
    )
    startGate()
    await backendAnswers(maintenanceRefusal('15'))
    await vi.advanceTimersByTimeAsync(5_000)

    await backendAnswers(maintenanceRefusal('300'))

    await vi.advanceTimersByTimeAsync(299_000)
    expect(probe).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1_000)
    expect(probe).toHaveBeenCalledOnce()
  })

  it('keeps the same page when the pace changes', async () => {
    startGate()
    await backendAnswers(maintenanceRefusal('15'))
    const page = screen.getByRole('dialog')

    await backendAnswers(maintenanceRefusal('300'))

    expect(screen.getByRole('dialog')).toBe(page)
  })

  it('asks PostHog at a poll the backend alone started, and keeps the page when the flag turns out to be on', async () => {
    useFakeTimers()
    const probe = mockBackendProbe().mockResolvedValue(recovered())
    const gate = startGate()
    await gate.watchFlag()
    await backendAnswers(maintenanceRefusal('30'))

    await vi.advanceTimersByTimeAsync(30_000)
    expect(mocks.reloadFeatureFlags).toHaveBeenCalledOnce()
    expect(probe).not.toHaveBeenCalled()

    await deliverFlags({ 'maintenance-page': true })
    await vi.advanceTimersByTimeAsync(0)

    expect(probe).toHaveBeenCalledOnce()
    expect(screen.getByRole('heading', { name: TITLE })).toBeVisible()
  })

  it('asks the backend after three seconds when PostHog does not answer', async () => {
    useFakeTimers()
    const probe = mockBackendProbe().mockResolvedValue(recovered())
    const gate = startGate()
    await gate.watchFlag()
    await backendAnswers(maintenanceRefusal('30'))

    await vi.advanceTimersByTimeAsync(32_000)
    expect(probe).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(1_000)
    expect(probe).toHaveBeenCalledOnce()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  describe('when PostHog stops answering while the flag holds the page', () => {
    async function holdPageByFlag() {
      useFakeTimers()
      const reload = vi.spyOn(window.location, 'reload').mockReturnValue()
      const gate = startGate()
      await gate.watchFlag()
      await deliverFlags({ 'maintenance-page': true })
      return reload
    }

    it('reloads the tab after three polls in a row go unanswered', async () => {
      const reload = await holdPageByFlag()

      await vi.advanceTimersByTimeAsync(180_000)
      expect(reload).not.toHaveBeenCalled()

      await vi.advanceTimersByTimeAsync(60_000)
      expect(reload).toHaveBeenCalledOnce()
    })

    it('does not reload while PostHog keeps answering', async () => {
      const reload = await holdPageByFlag()

      await pollsPassWithFlagAnswer(6, { 'maintenance-page': true })

      expect(reload).not.toHaveBeenCalled()
    })

    it('counts a failed flag load as unanswered', async () => {
      const reload = await holdPageByFlag()

      await pollsPassWithFlagAnswer(4, {}, { errorsLoading: true })

      expect(reload).toHaveBeenCalledOnce()
    })

    it('does not reload while the backend is refusing', async () => {
      mockBackendProbe().mockResolvedValue(maintenanceRefusal())
      const reload = await holdPageByFlag()
      await backendAnswers(maintenanceRefusal())

      await vi.advanceTimersByTimeAsync(600_000)

      expect(reload).not.toHaveBeenCalled()
    })

    it('does not reload while the browser is offline', async () => {
      vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
      const reload = await holdPageByFlag()

      await vi.advanceTimersByTimeAsync(600_000)

      expect(reload).not.toHaveBeenCalled()
    })

    it('reloads the same tab again only after ten minutes', async () => {
      const reload = await holdPageByFlag()
      await vi.advanceTimersByTimeAsync(240_000)
      expect(reload).toHaveBeenCalledOnce()

      await vi.advanceTimersByTimeAsync(540_000)
      expect(reload).toHaveBeenCalledOnce()

      await vi.advanceTimersByTimeAsync(60_000)
      expect(reload).toHaveBeenCalledTimes(2)
    })
  })

  it('takes focus and makes the covered app inert, and gives both back on leaving', async () => {
    const appRoot = document.body.appendChild(document.createElement('div'))
    const field = appRoot.appendChild(document.createElement('input'))
    field.focus()
    const gate = startGate()
    await gate.watchFlag()

    await deliverFlags({ 'maintenance-page': true })

    expect(screen.getByRole('dialog', { name: TITLE })).toHaveFocus()
    expect(appRoot).toHaveAttribute('inert')

    await deliverFlags({ 'maintenance-page': false })

    expect(appRoot).not.toHaveAttribute('inert')
    expect(field).toHaveFocus()
  })
})
