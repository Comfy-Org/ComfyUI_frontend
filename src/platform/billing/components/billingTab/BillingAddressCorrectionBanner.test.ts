import { render, screen } from '@testing-library/vue'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { MockInstance } from 'vitest'
import { nextTick } from 'vue'
import { createI18n } from 'vue-i18n'

import { useToast } from '@/components/ui/toast/toastStore'
import enMessages from '@/locales/en/main.json'
import {
  FIXTURE_PROFILE_SESSION_URL,
  FIXTURE_WORKSPACE_ID,
  fixtureBillingAddressPort
} from '@/platform/billing/billingAddress/__fixtures__/billingAddressFixtures'
import type { BillingAddressStatusFixture } from '@/platform/billing/billingAddress/__fixtures__/billingAddressFixtures'
import type { BillingAddressStatus } from '@/platform/billing/billingAddress/billingAddressCorrection'
import type { BillingAddressPort } from '@/platform/billing/billingAddress/billingAddressPort'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'

import BillingAddressCorrectionBanner from './BillingAddressCorrectionBanner.vue'

const flags = vi.hoisted(() => ({ billingAddressCorrectionEnabled: true }))
const tab = vi.hoisted(() => ({
  reserve: vi.fn(),
  navigate: vi.fn(),
  close: vi.fn()
}))

vi.mock<unknown>(import('@/composables/useFeatureFlags'), () => ({
  useFeatureFlags: () => ({ flags })
}))
vi.mock<unknown>(import('@/platform/billing/billingTab'), () => ({
  reserveBillingTab: tab.reserve
}))

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: { en: enMessages }
})

const TITLE = 'Update your billing address'
const ACTION = 'Update billing address'
const UPDATED = 'Your billing address is updated.'

function setActiveWorkspace(id: string) {
  const store: ReturnType<typeof useTeamWorkspaceStore> & {
    activeWorkspaceId: string | null
  } = useTeamWorkspaceStore()
  store.activeWorkspaceId = id
}

function renderBanner(port: BillingAddressPort) {
  const readStatus = vi.spyOn(port, 'readStatus')
  const createProfileSession = vi.spyOn(port, 'createProfileSession')
  render(BillingAddressCorrectionBanner, {
    props: { port },
    global: { plugins: [i18n] }
  })
  return { readStatus, createProfileSession }
}

function fixtures(...statuses: BillingAddressStatusFixture[]) {
  return renderBanner(fixtureBillingAddressPort(statuses))
}

function returnToTab() {
  window.dispatchEvent(new Event('blur'))
  window.dispatchEvent(new Event('focus'))
}

function toastTitles() {
  return useToast().toasts.map((toast) => toast.title)
}

async function settled(readStatus: MockInstance, calls: number) {
  await vi.waitFor(() => expect(readStatus).toHaveBeenCalledTimes(calls))
  await nextTick()
  await nextTick()
}

describe('BillingAddressCorrectionBanner', () => {
  beforeEach(() => {
    setActiveWorkspace(FIXTURE_WORKSPACE_ID)
    flags.billingAddressCorrectionEnabled = true
    tab.navigate.mockReset()
    tab.close.mockReset()
    tab.reserve.mockReset()
    tab.reserve.mockReturnValue({ navigate: tab.navigate, close: tab.close })
  })

  it('shows the banner for an owner whose address the server confirms is missing or invalid', async () => {
    const { readStatus } = fixtures('ownerInvalid')

    expect(await screen.findByText(TITLE)).toBeInTheDocument()
    expect(readStatus).toHaveBeenCalledWith(FIXTURE_WORKSPACE_ID)
  })

  it.for<BillingAddressStatusFixture>([
    'member',
    'valid',
    'unconfirmed',
    'unavailable',
    'wrongWorkspace'
  ])('stays hidden for the %s fixture', async (fixture) => {
    const { readStatus } = fixtures(fixture)

    await settled(readStatus, 1)
    expect(screen.queryByText(TITLE)).not.toBeInTheDocument()
  })

  it('reads nothing with billing_address_correction_enabled off', async () => {
    flags.billingAddressCorrectionEnabled = false
    const { readStatus } = fixtures('ownerInvalid')
    await nextTick()

    expect(readStatus).not.toHaveBeenCalled()
    expect(screen.queryByText(TITLE)).not.toBeInTheDocument()
  })

  it('does not carry a shown banner into the next workspace', async () => {
    const port = fixtureBillingAddressPort(['ownerInvalid'])
    renderBanner(port)
    await screen.findByText(TITLE)

    setActiveWorkspace('ws-next')

    await vi.waitFor(() =>
      expect(screen.queryByText(TITLE)).not.toBeInTheDocument()
    )
  })

  it('ignores the previous workspace answer when it lands after the switch', async () => {
    const answers: Array<(status: BillingAddressStatus) => void> = []
    const port: BillingAddressPort = {
      readStatus: () => new Promise((resolve) => answers.push(resolve)),
      createProfileSession: async () => null
    }
    const { readStatus } = renderBanner(port)
    await vi.waitFor(() => expect(readStatus).toHaveBeenCalledTimes(1))

    setActiveWorkspace('ws-next')
    await vi.waitFor(() => expect(readStatus).toHaveBeenCalledTimes(2))
    answers[1]('not_required')
    answers[0]('correction_required')
    await nextTick()
    await nextTick()

    expect(screen.queryByText(TITLE)).not.toBeInTheDocument()
  })

  it('opens a fresh Stripe session for this workspace and shows success only once the server verifies the correction on return', async () => {
    const { createProfileSession, readStatus } = fixtures(
      'ownerInvalid',
      'verifiedAfterEdit'
    )
    await userEvent.click(await screen.findByRole('button', { name: ACTION }))

    expect(createProfileSession).toHaveBeenCalledWith(
      FIXTURE_WORKSPACE_ID,
      `${window.location.origin}/?settings=plan-credits&workspace=${FIXTURE_WORKSPACE_ID}`
    )
    expect(tab.navigate).toHaveBeenCalledWith(FIXTURE_PROFILE_SESSION_URL)
    expect(screen.getByText(TITLE)).toBeInTheDocument()

    returnToTab()

    await settled(readStatus, 2)
    expect(toastTitles()).toContain(UPDATED)
    expect(screen.queryByText(TITLE)).not.toBeInTheDocument()
  })

  it.for<{ name: string; onReturn: BillingAddressStatusFixture }>([
    { name: 'a canceled, failed or unchanged edit', onReturn: 'ownerInvalid' },
    { name: 'an unconfirmed check', onReturn: 'unconfirmed' },
    { name: 'an unavailable check', onReturn: 'unavailable' },
    { name: 'an answer about another workspace', onReturn: 'wrongWorkspace' }
  ])(
    'keeps the banner and shows no success after $name',
    async ({ onReturn }) => {
      const { readStatus } = fixtures('ownerInvalid', onReturn)
      await userEvent.click(await screen.findByRole('button', { name: ACTION }))

      returnToTab()

      await settled(readStatus, 2)
      expect(screen.getByText(TITLE)).toBeInTheDocument()
      expect(toastTitles()).not.toContain(UPDATED)
    }
  )

  it('closes the reserved tab, reports the failure and lets the owner retry when no session comes back', async () => {
    const { createProfileSession } = renderBanner(
      fixtureBillingAddressPort(['ownerInvalid'], { error: 'expired' })
    )
    await userEvent.click(await screen.findByRole('button', { name: ACTION }))

    expect(tab.close).toHaveBeenCalled()
    expect(tab.navigate).not.toHaveBeenCalled()
    await vi.waitFor(() => expect(toastTitles()).toContain('Error'))
    expect(toastTitles()).not.toContain(UPDATED)

    createProfileSession.mockResolvedValueOnce(FIXTURE_PROFILE_SESSION_URL)
    await userEvent.click(screen.getByRole('button', { name: ACTION }))

    expect(tab.navigate).toHaveBeenCalledWith(FIXTURE_PROFILE_SESSION_URL)
  })

  it('requests a new session on every click instead of reusing an expired link', async () => {
    const { createProfileSession } = fixtures('ownerInvalid')
    await userEvent.click(await screen.findByRole('button', { name: ACTION }))
    returnToTab()
    await userEvent.click(await screen.findByRole('button', { name: ACTION }))

    expect(createProfileSession).toHaveBeenCalledTimes(2)
  })

  it('does not open Stripe when the workspace switches while the session is requested', async () => {
    let resolveSession: (url: string) => void = () => {}
    const port = fixtureBillingAddressPort(['ownerInvalid'])
    const { createProfileSession } = renderBanner(port)
    createProfileSession.mockReturnValueOnce(
      new Promise((resolve) => (resolveSession = resolve))
    )
    await userEvent.click(await screen.findByRole('button', { name: ACTION }))

    setActiveWorkspace('ws-next')
    resolveSession(FIXTURE_PROFILE_SESSION_URL)

    await vi.waitFor(() => expect(tab.close).toHaveBeenCalled())
    expect(tab.navigate).not.toHaveBeenCalled()
    expect(toastTitles()).toEqual([])
  })
})
