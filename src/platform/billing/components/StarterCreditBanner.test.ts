import userEvent from '@testing-library/user-event'
import { render, screen, waitFor } from '@testing-library/vue'
import { expect, it, vi } from 'vitest'
import { createI18n } from 'vue-i18n'

import StarterCreditBanner from './StarterCreditBanner.vue'

const fixture = vi.hoisted(() => ({
  userId: 'alice',
  read: vi.fn(),
  track: vi.fn(),
}))
vi.mock('@/platform/billing/composables/useStarterCredit', () => ({
  currentCreditScope: () => ({
    key: fixture.userId,
    userId: fixture.userId,
    workspaceId: 'workspace',
  }),
  fetchStarterCredit: fixture.read,
  recordCreditMessage: fixture.track,
}))
vi.mock('@/scripts/api', () => ({ api: new EventTarget() }))
vi.mock('@/platform/billing/composables/useBillingDialogs', () => ({
  useBillingDialogs: () => ({}),
}))

it('keeps a dismissed warning hidden on remount without hiding the end', async () => {
  const offer = {
    workspace_id: 'workspace',
    offer_ref: 'example',
    state: 'active',
    low_credit: true,
    remaining_cents: 1,
    expires_at: new Date(Date.now() + 60000).toISOString(),
  }
  fixture.read.mockResolvedValue(offer)
  function openBanner() {
    return render(StarterCreditBanner, {
      props: { low: 'Low', ended: 'Ended' },
      global: {
        plugins: [
          createI18n({
            legacy: false,
            locale: 'en',
            messages: { en: { g: { close: 'Close' } } },
          }),
        ],
        stubs: { StarterCreditActions: true },
      },
    })
  }
  const user = userEvent.setup()
  const first = openBanner()
  await screen.findByText('Low')
  screen.getByRole('button', { name: 'Close' }).focus()
  await user.keyboard('{Enter}')
  expect(screen.queryByText('Low')).toBeNull()
  first.unmount()
  const reopened = openBanner()
  await waitFor(() => expect(fixture.track).toHaveBeenCalledTimes(3))
  expect(screen.queryByText('Low')).toBeNull()
  reopened.unmount()
  fixture.userId = 'bob'
  const another = openBanner()
  await screen.findByText('Low')
  another.unmount()
  fixture.userId = 'alice'
  fixture.read.mockResolvedValue({
    ...offer,
    state: 'exhausted',
    remaining_cents: 0,
  })
  const last = openBanner()
  await screen.findByText('Ended')
  last.unmount()
})
