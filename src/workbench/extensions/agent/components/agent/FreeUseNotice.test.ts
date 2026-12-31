import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { computed, nextTick, ref } from 'vue'

import { i18n } from '@/i18n'
import { useCurrentUser } from '@/platform/auth/composables/useCurrentUser'
import {
  setStorageAccountSubject,
  StorageKeys,
} from '@/platform/workflow/persistence/base/storageKeys'

import FreeUseNotice from './FreeUseNotice.vue'

const distribution = vi.hoisted(() => ({ isCloud: false }))
vi.mock(import('@/platform/distribution/types'), () => distribution)
vi.mock(import('@/platform/auth/composables/useCurrentUser'))

function onDistribution(isCloud: boolean) {
  distribution.isCloud = isCloud
  onTestFinished(() => {
    distribution.isCloud = false
    setStorageAccountSubject(undefined)
  })
}

function onCloud() {
  onDistribution(true)
}

/**
 * `Learn more` is a real `target="_blank"` anchor, and happy-dom honors the
 * click by navigating a detached frame to the live docs page with its own
 * fetcher — so `vitest.network.setup.ts`, which guards `globalThis.fetch`, and
 * a `window.open` spy, which happy-dom's anchor handler does not call, both
 * miss it. Canceling the default action is what stops the request; the click
 * still propagates, so the component's own handler runs.
 */
function withoutNavigation() {
  const cancel = (event: Event) => event.preventDefault()
  document.addEventListener('click', cancel, { capture: true })
  onTestFinished(() =>
    document.removeEventListener('click', cancel, { capture: true }),
  )
}

function mount() {
  return render(FreeUseNotice, {
    global: { plugins: [i18n] },
  })
}

describe('FreeUseNotice', () => {
  it('carries the bounded copy and an explainer link', () => {
    mount()

    expect(screen.getByRole('note')).toHaveTextContent(
      'Try your first chat for free!',
    )
    const link = screen.getByRole('link', { name: 'Learn more' })
    expect(link).toHaveAttribute('target', '_blank')
    expect(link).toHaveAttribute(
      'href',
      'https://docs.comfy.org/agent-tools/in-app-agent?utm_source=comfyui_local&utm_medium=product&utm_campaign=agent_panel#what-it-costs',
    )
  })

  it('reports a learn-more click', async () => {
    withoutNavigation()
    const { emitted } = mount()

    await userEvent.click(screen.getByRole('link', { name: 'Learn more' }))

    expect(emitted('notice')).toEqual([
      [{ action: 'shown', placement: 'near-composer' }],
      [{ action: 'learn_more_clicked', placement: 'near-composer' }],
    ])
  })

  it('hides itself and stays dismissed across a remount', async () => {
    const first = mount()

    await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }))

    expect(screen.queryByRole('note')).toBeNull()
    expect(first.emitted('notice')).toEqual([
      [{ action: 'shown', placement: 'near-composer' }],
      [{ action: 'dismissed', placement: 'near-composer' }],
    ])
    first.unmount()

    const { emitted } = mount()

    expect(screen.queryByRole('note')).toBeNull()
    expect(emitted('notice')).toBeUndefined()
  })

  it.for([
    { distributionName: 'Cloud', isCloud: true },
    { distributionName: 'Local', isCloud: false },
  ])(
    'keeps a dismissal to the $distributionName account that made it',
    async ({ isCloud }) => {
      onDistribution(isCloud)
      setStorageAccountSubject('first-user')
      const first = mount()
      await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
      first.unmount()

      setStorageAccountSubject('second-user')
      const { emitted } = mount()

      expect(screen.getByRole('note')).toBeInTheDocument()
      expect(emitted('notice')).toEqual([
        [{ action: 'shown', placement: 'near-composer' }],
      ])
    },
  )

  it('renders after auth settles, for a late user who had not dismissed it', async () => {
    onCloud()
    const authInitialized = ref(false)
    vi.mocked(useCurrentUser).mockReturnValue({
      ...useCurrentUser(),
      isAuthInitialized: computed(() => authInitialized.value),
    })
    localStorage.setItem(
      StorageKeys.agentFreeUseNoticeDismissed('dismissed-user:personal'),
      'true',
    )

    const { emitted } = mount()

    expect(screen.queryByRole('note')).toBeNull()
    expect(emitted('notice')).toBeUndefined()
    expect(
      localStorage.getItem(StorageKeys.agentFreeUseNoticeDismissed('personal')),
      'no default planted under the key in use before sign-in',
    ).toBeNull()

    setStorageAccountSubject('dismissed-user')
    authInitialized.value = true
    await nextTick()

    expect(screen.queryByRole('note')).toBeNull()
    expect(emitted('notice')).toBeUndefined()

    setStorageAccountSubject('fresh-user')

    expect(await screen.findByRole('note')).toBeInTheDocument()
    expect(emitted('notice')).toEqual([
      [{ action: 'shown', placement: 'near-composer' }],
    ])
  })
})
