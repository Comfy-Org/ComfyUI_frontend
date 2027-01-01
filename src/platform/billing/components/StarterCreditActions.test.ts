import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { createI18n } from 'vue-i18n'

import StarterCreditActions from './StarterCreditActions.vue'

const fixture = vi.hoisted(() => ({
  track: vi.fn(),
  plans: vi.fn(),
  topUp: vi.fn(),
}))
vi.mock<unknown>(
  import('@/platform/billing/composables/useBillingDialogs'),
  () => ({
    useBillingDialogs: () => ({
      showSubscriptionRequiredDialog: fixture.plans,
      showTopUpCreditsDialog: fixture.topUp,
    }),
  }),
)
vi.mock(import('@/platform/billing/composables/useStarterCredit'), () => ({
  recordCreditMessage: fixture.track,
}))

it('waits for a visible tab and on-screen actions before tracking the view', async () => {
  let show = (_ratio: number) => {}
  const state = vi
    .spyOn(document, 'visibilityState', 'get')
    .mockReturnValue('hidden')
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(
        readonly callback: (
          entries: Partial<IntersectionObserverEntry>[],
        ) => void,
      ) {}
      observe(target: Element) {
        show = (ratio) =>
          this.callback([
            { target, isIntersecting: true, intersectionRatio: ratio, time: 1 },
          ])
      }
      disconnect() {}
      unobserve() {}
    },
  )
  const user = userEvent.setup()
  const notice = {
    userId: 'member',
    offer: {
      workspace_id: 'team',
      offer_ref: 'offer',
      scope: 'shared',
      state: 'expired',
      remaining_cents: 0,
      amount_cents: 1000,
      expires_at: '2020-01-01T00:00:00Z',
    },
    message: 'ended_banner',
    reason: 'expired',
  } as const
  render(StarterCreditActions, {
    props: { notice },
    global: {
      plugins: [
        createI18n({
          legacy: false,
          locale: 'en',
          messages: {
            en: { starterCredit: { plans: 'Plans', add: 'Add credits' } },
          },
        }),
      ],
    },
  })
  await nextTick()
  show(1)
  await nextTick()
  expect(fixture.track).not.toHaveBeenCalled()
  show(0)
  state.mockReturnValue('visible')
  document.dispatchEvent(new Event('visibilitychange'))
  await nextTick()
  expect(fixture.track).not.toHaveBeenCalled()
  show(1)
  await nextTick()
  expect(fixture.track).toHaveBeenCalledExactlyOnceWith(notice, 'shown')
  const [add, plans] = screen.getAllByRole('button')
  expect(plans).toHaveAccessibleName('Plans')
  expect(add).toHaveAccessibleName('Add credits')
  await user.click(plans)
  await user.click(add)
  expect(fixture.plans).toHaveBeenCalledOnce()
  expect(fixture.topUp).toHaveBeenCalledOnce()
})
