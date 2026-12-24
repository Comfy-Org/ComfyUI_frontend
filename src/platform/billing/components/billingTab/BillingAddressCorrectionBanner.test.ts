import { useTelemetry } from '@comfyorg/telemetry'
import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { MockInstance } from 'vitest'
import { computed, nextTick, ref } from 'vue'
import { createI18n } from 'vue-i18n'

import { useToast } from '@/components/ui/toast/toastStore'
import { useFeatureFlags } from '@/composables/useFeatureFlags'
import enMessages from '@/locales/en/main.json'
import {
  FIXTURE_PROFILE_SESSION_URL,
  FIXTURE_SKIPPED_RELOAD_ID,
  FIXTURE_WORKSPACE_ID,
  fixtureBillingAddressPort,
} from '@/platform/billing/billingAddress/__fixtures__/billingAddressFixtures'
import type { BillingAddressStatusFixture } from '@/platform/billing/billingAddress/__fixtures__/billingAddressFixtures'
import type { BillingAddressRead } from '@/platform/billing/billingAddress/billingAddressCorrection'
import { billingAddressEditorWorkspaceId } from '@/platform/billing/billingAddress/billingAddressEditor'
import type {
  BillingAddressPort,
  ProfileSession,
} from '@/platform/billing/billingAddress/billingAddressPort'
import type * as BillingTabModule from '@/platform/billing/billingTab'
import type { BillingTab } from '@/platform/billing/billingTab'
import {
  autoTopUpCard,
  loadedAutoTopUp,
} from '@/platform/billing/composables/__mocks__/useBillingAutoTopUpCard'
import { useBillingAutoTopUpCard } from '@/platform/billing/composables/useBillingAutoTopUpCard'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'

import BillingAddressCorrectionBanner from './BillingAddressCorrectionBanner.vue'

const tab = vi.hoisted(() => ({
  reserve: vi.fn<() => BillingTab | null>(),
  navigate: vi.fn<(url: string) => void>(),
  close: vi.fn<() => void>(),
}))

vi.mock(import('@comfyorg/telemetry'))
vi.mock(import('@/composables/useFeatureFlags'))
vi.mock(import('@/platform/billing/composables/useBillingAutoTopUpCard'))
vi.mock(
  import('@/platform/billing/billingTab'),
  (): typeof BillingTabModule => ({
    reserveBillingTab: tab.reserve,
    openBillingUrl: vi.fn<(url: string) => boolean>(),
  }),
)

function setFlag(enabled: boolean) {
  vi.mocked(useFeatureFlags().flags).billingAddressCorrectionEnabled = enabled
}

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: { en: enMessages },
})

const TITLE = 'Update your billing address'
const ACTION = 'Update billing address'
const UPDATED = 'Your billing address is updated.'
const OPENED: ProfileSession = {
  kind: 'opened',
  url: FIXTURE_PROFILE_SESSION_URL,
}
const SERVER_ERROR: ProfileSession = {
  kind: 'refused',
  reason: 'server_error',
}

function setActiveWorkspace(id: string) {
  const store: ReturnType<typeof useTeamWorkspaceStore> & {
    activeWorkspaceId: string | null
  } = useTeamWorkspaceStore()
  store.activeWorkspaceId = id
}

function renderBanner(port: BillingAddressPort, shownSkippedReloadId?: string) {
  const readStatus = vi.spyOn(port, 'readStatus')
  const createProfileSession = vi.spyOn(port, 'createProfileSession')
  const { unmount } = render(BillingAddressCorrectionBanner, {
    props: { port, shownSkippedReloadId },
    global: { plugins: [i18n] },
  })
  return { readStatus, createProfileSession, unmount }
}

function serveSkip(
  id: string | null,
  action: 'update_billing_address' | null = 'update_billing_address',
) {
  vi.mocked(useFeatureFlags().flags).autoTopUpTaxNoticeEnabled = true
  const settingsWith = (skipId: string | null) =>
    loadedAutoTopUp('on', {
      last_skipped_reload: skipId && {
        id: skipId,
        skipped_at: '2027-01-14T08:00:00Z',
        reason: 'billing_address_missing',
        action,
      },
    })
  const state = ref(settingsWith(id))
  const isLoading = ref(false)
  const served = { id }
  const card = {
    ...autoTopUpCard(),
    state: computed(() => state.value),
    isReady: computed(() => !isLoading.value),
    reread: vi.fn(async () => {
      isLoading.value = true
      await new Promise((answered) => setTimeout(answered))
      state.value = settingsWith(served.id)
      isLoading.value = false
    }),
  }
  vi.mocked(useBillingAutoTopUpCard).mockReturnValue(card)
  return { card, served }
}

function deferred<T>() {
  let resolve: (value: T) => void = () => {}
  const promise = new Promise<T>((done) => (resolve = done))
  return { promise, resolve }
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
    setFlag(true)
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

  it.for([
    {
      name: 'only asks for the address',
      shownSkippedReloadId: undefined,
      body: 'We need a valid billing address to calculate tax on your next invoice.',
    },
    {
      name: 'also explains a skipped auto top-up',
      shownSkippedReloadId: 'skip_fixture',
      body: 'We need a valid billing address to calculate tax. We skipped your auto top-up, so you weren’t charged.',
    },
  ])(
    '$name and opens the same Stripe session',
    async ({ shownSkippedReloadId, body }) => {
      const { createProfileSession } = renderBanner(
        fixtureBillingAddressPort(['ownerInvalid']),
        shownSkippedReloadId,
      )
      const fix = await screen.findByRole('button', { name: ACTION })

      expect(screen.getByText(TITLE)).toBeInTheDocument()
      expect(screen.getByText(body)).toBeInTheDocument()

      await userEvent.click(fix)

      expect(createProfileSession).toHaveBeenCalledExactlyOnceWith(
        FIXTURE_WORKSPACE_ID,
        `${window.location.origin}/?settings=plan-credits&workspace=${FIXTURE_WORKSPACE_ID}`,
        undefined,
      )
      expect(
        useTelemetry()?.trackBillingAddressCorrectionClicked,
      ).toHaveBeenCalledExactlyOnceWith({ workspace_id: FIXTURE_WORKSPACE_ID })
    },
  )

  it.for<BillingAddressStatusFixture>([
    'member',
    'valid',
    'unconfirmed',
    'unavailable',
    'wrongWorkspace',
  ])('stays hidden for the %s fixture', async (fixture) => {
    const { readStatus } = fixtures(fixture)

    await settled(readStatus, 1)
    expect(screen.queryByText(TITLE)).not.toBeInTheDocument()
  })

  describe('offering the editor to other Billing notices', () => {
    it('offers this workspace’s editor while the banner shows and withdraws it on unmount', async () => {
      const { unmount } = fixtures('ownerInvalid')
      await screen.findByText(TITLE)

      expect(billingAddressEditorWorkspaceId.value).toBe(FIXTURE_WORKSPACE_ID)

      unmount()
      expect(billingAddressEditorWorkspaceId.value).toBeNull()
    })

    it.for<BillingAddressStatusFixture>(['member', 'valid', 'wrongWorkspace'])(
      'offers no editor for the %s fixture',
      async (fixture) => {
        const { readStatus } = fixtures(fixture)

        await settled(readStatus, 1)
        expect(billingAddressEditorWorkspaceId.value).toBeNull()
      },
    )

    it('withdraws the editor when the flag turns off or the workspace switches', async () => {
      fixtures('ownerInvalid')
      await screen.findByText(TITLE)

      setFlag(false)
      await nextTick()
      expect(billingAddressEditorWorkspaceId.value).toBeNull()

      setFlag(true)
      await vi.waitFor(() =>
        expect(billingAddressEditorWorkspaceId.value).toBe(
          FIXTURE_WORKSPACE_ID,
        ),
      )
      setActiveWorkspace('ws-next')
      await nextTick()
      expect(billingAddressEditorWorkspaceId.value).toBeNull()
    })
  })

  describe('when only a skipped auto top-up authorizes the correction', () => {
    it('offers the editor for the skip on screen and sends its ID', async () => {
      const { card } = serveSkip(FIXTURE_SKIPPED_RELOAD_ID)
      const { createProfileSession } = renderBanner(
        fixtureBillingAddressPort(['ownerSkipOnly']),
        FIXTURE_SKIPPED_RELOAD_ID,
      )
      await userEvent.click(await screen.findByRole('button', { name: ACTION }))

      expect(createProfileSession).toHaveBeenCalledExactlyOnceWith(
        FIXTURE_WORKSPACE_ID,
        expect.any(String),
        FIXTURE_SKIPPED_RELOAD_ID,
      )
      expect(card.reread).not.toHaveBeenCalled()
    })

    it.for<{
      name: string
      onScreen: string | null
      action?: 'update_billing_address' | null
    }>([
      { name: 'another skip is on screen', onScreen: 'skip_newer' },
      { name: 'no skip is on screen', onScreen: null },
      {
        name: 'billing permits no fix for the skip on screen',
        onScreen: FIXTURE_SKIPPED_RELOAD_ID,
        action: null,
      },
    ])(
      'offers nothing while $name, reading both once more per return',
      async ({ onScreen, action }) => {
        const { card } = serveSkip(onScreen, action)
        const { readStatus } = renderBanner(
          fixtureBillingAddressPort(['ownerSkipOnly']),
          onScreen ?? undefined,
        )

        await vi.waitFor(() => expect(card.reread).toHaveBeenCalledTimes(1))
        await settled(readStatus, 2)
        expect(screen.queryByText(TITLE)).not.toBeInTheDocument()
        expect(billingAddressEditorWorkspaceId.value).toBeNull()
        expect(
          useTelemetry()?.trackBillingAddressCorrectionShown,
        ).not.toHaveBeenCalled()

        returnToTab()
        await vi.waitFor(() => expect(card.reread).toHaveBeenCalledTimes(2))
        await settled(readStatus, 4)
        expect(screen.queryByText(TITLE)).not.toBeInTheDocument()
      },
    )

    it('offers the editor once the settings catch up with the skip', async () => {
      const { card, served } = serveSkip(null)
      served.id = FIXTURE_SKIPPED_RELOAD_ID
      const { rerender } = render(BillingAddressCorrectionBanner, {
        props: { port: fixtureBillingAddressPort(['ownerSkipOnly']) },
        global: { plugins: [i18n] },
      })
      await vi.waitFor(() => expect(card.reread).toHaveBeenCalledOnce())

      await rerender({ shownSkippedReloadId: FIXTURE_SKIPPED_RELOAD_ID })

      expect(screen.getByRole('button', { name: ACTION })).toBeInTheDocument()
    })

    it('offers nothing and reads nothing more while the skip notice flag is off', async () => {
      const { card } = serveSkip(FIXTURE_SKIPPED_RELOAD_ID)
      vi.mocked(useFeatureFlags().flags).autoTopUpTaxNoticeEnabled = false
      const { readStatus } = renderBanner(
        fixtureBillingAddressPort(['ownerSkipOnly']),
      )

      await settled(readStatus, 1)
      expect(screen.queryByText(TITLE)).not.toBeInTheDocument()
      expect(card.reread).not.toHaveBeenCalled()
    })
  })

  it('re-reads the auto top-up settings after a 409 refusal', async () => {
    const { card } = serveSkip(FIXTURE_SKIPPED_RELOAD_ID)
    const { readStatus } = renderBanner(
      fixtureBillingAddressPort(['ownerSkipOnly', 'valid'], {
        status: 409,
        body: { code: 'ELIGIBILITY_CHANGED', message: 'Refresh' },
      }),
      FIXTURE_SKIPPED_RELOAD_ID,
    )
    await userEvent.click(await screen.findByRole('button', { name: ACTION }))

    await vi.waitFor(() => expect(card.reread).toHaveBeenCalledOnce())
    expect(readStatus).toHaveBeenCalledTimes(2)
    expect(screen.queryByText(TITLE)).not.toBeInTheDocument()
  })

  it('reads the auto top-up settings only after the address status on return from Stripe', async () => {
    const { card } = serveSkip(FIXTURE_SKIPPED_RELOAD_ID)
    const afterEdit = deferred<BillingAddressRead>()
    const { readStatus } = renderBanner(
      fixtureBillingAddressPort(['ownerSkipOnly']),
      FIXTURE_SKIPPED_RELOAD_ID,
    )
    await userEvent.click(await screen.findByRole('button', { name: ACTION }))
    await nextTick()
    expect(card.holdReturnRefresh).toHaveBeenLastCalledWith(true)

    readStatus.mockReturnValueOnce(afterEdit.promise)
    returnToTab()
    await settled(readStatus, 2)
    expect(card.reread).not.toHaveBeenCalled()

    afterEdit.resolve({ status: 'verified' })
    await vi.waitFor(() => expect(card.reread).toHaveBeenCalledOnce())
    expect(toastTitles()).toContain(UPDATED)
    expect(billingAddressEditorWorkspaceId.value).toBe(FIXTURE_WORKSPACE_ID)
    expect(card.holdReturnRefresh).toHaveBeenLastCalledWith(false)
  })

  it.for<{ name: string; authorizedBy: BillingAddressStatusFixture }>([
    { name: 'the skip', authorizedBy: 'ownerSkipOnly' },
    { name: 'a review', authorizedBy: 'ownerInvalid' },
  ])(
    'stops speaking for a newer skip after verifying a correction authorized by $name',
    async ({ authorizedBy }) => {
      serveSkip(FIXTURE_SKIPPED_RELOAD_ID)
      const { rerender } = render(BillingAddressCorrectionBanner, {
        props: {
          port: fixtureBillingAddressPort([authorizedBy, 'verifiedAfterEdit']),
          shownSkippedReloadId: FIXTURE_SKIPPED_RELOAD_ID,
        },
        global: { plugins: [i18n] },
      })
      await userEvent.click(await screen.findByRole('button', { name: ACTION }))
      returnToTab()
      await vi.waitFor(() => expect(toastTitles()).toContain(UPDATED))
      expect(billingAddressEditorWorkspaceId.value).toBe(FIXTURE_WORKSPACE_ID)

      await rerender({ shownSkippedReloadId: 'skip_newer' })

      expect(billingAddressEditorWorkspaceId.value).toBeNull()
    },
  )

  it('offers a review-based correction whatever fix billing permits for the skip', async () => {
    serveSkip(FIXTURE_SKIPPED_RELOAD_ID, null)
    renderBanner(
      fixtureBillingAddressPort(['ownerInvalid']),
      FIXTURE_SKIPPED_RELOAD_ID,
    )

    expect(
      await screen.findByRole('button', { name: ACTION }),
    ).toBeInTheDocument()
  })

  it('reads nothing with billing_address_correction_enabled off', async () => {
    setFlag(false)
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
      expect(screen.queryByText(TITLE)).not.toBeInTheDocument(),
    )
  })

  it('ignores the previous workspace answer when it lands after the switch', async () => {
    const answers: Array<(read: BillingAddressRead) => void> = []
    const port: BillingAddressPort = {
      readStatus: () => new Promise((resolve) => answers.push(resolve)),
      createProfileSession: async () => SERVER_ERROR,
    }
    const { readStatus } = renderBanner(port)
    await vi.waitFor(() => expect(readStatus).toHaveBeenCalledTimes(1))

    setActiveWorkspace('ws-next')
    await vi.waitFor(() => expect(readStatus).toHaveBeenCalledTimes(2))
    answers[1]({ status: 'not_required' })
    answers[0]({ status: 'correction_required' })
    await nextTick()
    await nextTick()

    expect(screen.queryByText(TITLE)).not.toBeInTheDocument()
  })

  it('opens a fresh Stripe session for this workspace and shows success only once the server verifies the correction on return', async () => {
    const { createProfileSession, readStatus } = fixtures(
      'ownerInvalid',
      'verifiedAfterEdit',
    )
    await userEvent.click(await screen.findByRole('button', { name: ACTION }))

    expect(createProfileSession).toHaveBeenCalledWith(
      FIXTURE_WORKSPACE_ID,
      `${window.location.origin}/?settings=plan-credits&workspace=${FIXTURE_WORKSPACE_ID}`,
      undefined,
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
    { name: 'an answer about another workspace', onReturn: 'wrongWorkspace' },
  ])(
    'keeps the banner and shows no success after $name',
    async ({ onReturn }) => {
      const { readStatus } = fixtures('ownerInvalid', onReturn)
      await userEvent.click(await screen.findByRole('button', { name: ACTION }))

      returnToTab()

      await settled(readStatus, 2)
      expect(screen.getByText(TITLE)).toBeInTheDocument()
      expect(toastTitles()).not.toContain(UPDATED)
    },
  )

  it('closes the reserved tab, reports the failure and lets the owner retry when no session comes back', async () => {
    const { createProfileSession } = renderBanner(
      fixtureBillingAddressPort(['ownerInvalid'], {
        status: 200,
        body: { error: 'expired' },
      }),
    )
    await userEvent.click(await screen.findByRole('button', { name: ACTION }))

    expect(tab.close).toHaveBeenCalled()
    expect(tab.navigate).not.toHaveBeenCalled()
    await vi.waitFor(() => expect(toastTitles()).toContain('Error'))
    expect(toastTitles()).not.toContain(UPDATED)

    createProfileSession.mockResolvedValueOnce(OPENED)
    await userEvent.click(screen.getByRole('button', { name: ACTION }))

    expect(tab.navigate).toHaveBeenCalledWith(FIXTURE_PROFILE_SESSION_URL)
  })

  it.for<{
    refusal: string
    status: number
    reason: string
    afterRefusal: BillingAddressStatusFixture
    bannerShown: boolean
  }>([
    {
      refusal: '403 forbidden',
      status: 403,
      reason: 'forbidden',
      afterRefusal: 'member',
      bannerShown: false,
    },
    {
      refusal: '409 workspace mismatch or no longer eligible',
      status: 409,
      reason: 'conflict',
      afterRefusal: 'valid',
      bannerShown: false,
    },
    {
      refusal: '409 while the correction is still required',
      status: 409,
      reason: 'conflict',
      afterRefusal: 'ownerInvalid',
      bannerShown: true,
    },
    {
      refusal: '503 server failure',
      status: 503,
      reason: 'server_error',
      afterRefusal: 'ownerInvalid',
      bannerShown: true,
    },
  ])(
    'reports a $refusal session refusal and re-reads the address status',
    async ({ status, reason, afterRefusal, bannerShown }) => {
      const { readStatus } = renderBanner(
        fixtureBillingAddressPort(['ownerInvalid', afterRefusal], {
          status,
          body: { error: 'refused' },
        }),
      )
      await userEvent.click(await screen.findByRole('button', { name: ACTION }))

      await settled(readStatus, 2)
      expect(tab.close).toHaveBeenCalled()
      expect(tab.navigate).not.toHaveBeenCalled()
      expect(toastTitles()).toContain('Error')
      expect(toastTitles()).not.toContain(UPDATED)
      expect(screen.queryByText(TITLE) !== null).toBe(bannerShown)
      expect(
        useTelemetry()?.trackBillingAddressCorrectionSessionFailed,
      ).toHaveBeenCalledExactlyOnceWith({
        workspace_id: FIXTURE_WORKSPACE_ID,
        reason,
      })
    },
  )

  describe('telemetry', () => {
    it('reports the banner once per appearance and each click for the active workspace', async () => {
      const { readStatus } = fixtures('ownerInvalid')
      await screen.findByText(TITLE)
      returnToTab()
      await settled(readStatus, 2)

      expect(
        useTelemetry()?.trackBillingAddressCorrectionShown,
      ).toHaveBeenCalledExactlyOnceWith({ workspace_id: FIXTURE_WORKSPACE_ID })

      await userEvent.click(screen.getByRole('button', { name: ACTION }))

      expect(
        useTelemetry()?.trackBillingAddressCorrectionClicked,
      ).toHaveBeenCalledExactlyOnceWith({ workspace_id: FIXTURE_WORKSPACE_ID })
      expect(
        useTelemetry()?.trackBillingAddressCorrectionSessionFailed,
      ).not.toHaveBeenCalled()
    })

    it('reports nothing when the server does not ask for a correction', async () => {
      const { readStatus } = fixtures('member')
      await settled(readStatus, 1)

      expect(
        useTelemetry()?.trackBillingAddressCorrectionShown,
      ).not.toHaveBeenCalled()
    })

    it.for<{ after: BillingAddressStatusFixture; status: string }>([
      { after: 'verifiedAfterEdit', status: 'verified' },
      { after: 'ownerInvalid', status: 'correction_required' },
      { after: 'unconfirmed', status: 'unconfirmed' },
      { after: 'unavailable', status: 'unconfirmed' },
    ])(
      'reports $status when the return read answers $after',
      async ({ after, status }) => {
        const { readStatus } = fixtures('ownerInvalid', after)
        await userEvent.click(
          await screen.findByRole('button', { name: ACTION }),
        )
        returnToTab()
        await settled(readStatus, 2)

        expect(
          useTelemetry()?.trackBillingAddressCorrectionReturned,
        ).toHaveBeenCalledExactlyOnceWith({
          workspace_id: FIXTURE_WORKSPACE_ID,
          status,
        })
      },
    )

    it('reports no return for a status read before the editor opened', async () => {
      const { readStatus } = fixtures('ownerInvalid')
      await screen.findByText(TITLE)
      returnToTab()
      await settled(readStatus, 2)

      expect(
        useTelemetry()?.trackBillingAddressCorrectionReturned,
      ).not.toHaveBeenCalled()
    })
  })

  describe('after an email link whose workspace switch was refused', () => {
    it('shows nothing for an answer about the linked workspace and opens no session', async () => {
      const { readStatus, createProfileSession } = fixtures('wrongWorkspace')

      await settled(readStatus, 1)
      expect(readStatus).toHaveBeenCalledWith(FIXTURE_WORKSPACE_ID)
      expect(screen.queryByRole('button', { name: ACTION })).toBeNull()
      expect(createProfileSession).not.toHaveBeenCalled()
    })

    it('starts a correction only for the workspace that stayed active', async () => {
      const { createProfileSession } = fixtures('ownerInvalid')
      await userEvent.click(await screen.findByRole('button', { name: ACTION }))

      expect(createProfileSession).toHaveBeenCalledOnce()
      expect(createProfileSession).toHaveBeenCalledWith(
        FIXTURE_WORKSPACE_ID,
        `${window.location.origin}/?settings=plan-credits&workspace=${FIXTURE_WORKSPACE_ID}`,
        undefined,
      )
    })
  })

  it('requests a new session on every click instead of reusing an expired link', async () => {
    const { createProfileSession } = fixtures('ownerInvalid')
    await userEvent.click(await screen.findByRole('button', { name: ACTION }))
    returnToTab()
    await userEvent.click(await screen.findByRole('button', { name: ACTION }))

    expect(createProfileSession).toHaveBeenCalledTimes(2)
  })

  it('does not open Stripe when the workspace switches while the session is requested', async () => {
    let resolveSession: (session: ProfileSession) => void = () => {}
    const port = fixtureBillingAddressPort(['ownerInvalid'])
    const { createProfileSession } = renderBanner(port)
    createProfileSession.mockReturnValueOnce(
      new Promise((resolve) => (resolveSession = resolve)),
    )
    await userEvent.click(await screen.findByRole('button', { name: ACTION }))

    setActiveWorkspace('ws-next')
    resolveSession(OPENED)

    await vi.waitFor(() => expect(tab.close).toHaveBeenCalled())
    expect(tab.navigate).not.toHaveBeenCalled()
    expect(toastTitles()).toEqual([])
  })

  it('does not take a status read that started before the editor opened as the verification', async () => {
    const early = deferred<BillingAddressRead>()
    const port = fixtureBillingAddressPort(['ownerInvalid'])
    const { readStatus } = renderBanner(port)
    await screen.findByText(TITLE)

    readStatus.mockReturnValueOnce(early.promise)
    returnToTab()
    await vi.waitFor(() => expect(readStatus).toHaveBeenCalledTimes(2))
    await userEvent.click(screen.getByRole('button', { name: ACTION }))
    expect(tab.navigate).toHaveBeenCalledWith(FIXTURE_PROFILE_SESSION_URL)

    early.resolve({ status: 'verified' })
    await nextTick()
    await nextTick()

    expect(toastTitles()).not.toContain(UPDATED)
    expect(screen.getByText(TITLE)).toBeInTheDocument()
  })

  it('does not let an older status read undo a newer verified correction', async () => {
    const afterFailure = deferred<BillingAddressRead>()
    const port = fixtureBillingAddressPort(['ownerInvalid'])
    const { readStatus, createProfileSession } = renderBanner(port)
    createProfileSession.mockResolvedValueOnce(SERVER_ERROR)
    readStatus.mockReturnValueOnce(afterFailure.promise)
    await userEvent.click(await screen.findByRole('button', { name: ACTION }))
    await vi.waitFor(() => expect(readStatus).toHaveBeenCalledTimes(2))

    await userEvent.click(screen.getByRole('button', { name: ACTION }))
    readStatus.mockResolvedValueOnce({ status: 'verified' })
    returnToTab()
    await vi.waitFor(() => expect(toastTitles()).toContain(UPDATED))

    afterFailure.resolve({ status: 'correction_required' })
    await nextTick()
    await nextTick()

    expect(screen.queryByText(TITLE)).not.toBeInTheDocument()
  })

  it('closes the reserved tab when the workspace switches away and back before the session arrives', async () => {
    const session = deferred<ProfileSession>()
    const { createProfileSession } = fixtures('ownerInvalid')
    createProfileSession.mockReturnValueOnce(session.promise)
    await userEvent.click(await screen.findByRole('button', { name: ACTION }))

    setActiveWorkspace('ws-next')
    await nextTick()
    setActiveWorkspace(FIXTURE_WORKSPACE_ID)
    await nextTick()
    session.resolve(OPENED)

    await vi.waitFor(() => expect(tab.close).toHaveBeenCalled())
    expect(tab.navigate).not.toHaveBeenCalled()
  })

  it('closes the reserved tab and stays silent when Billing settings closes before the session arrives', async () => {
    const session = deferred<ProfileSession>()
    const { createProfileSession, unmount } = fixtures('ownerInvalid')
    createProfileSession.mockReturnValueOnce(session.promise)
    await userEvent.click(await screen.findByRole('button', { name: ACTION }))

    unmount()
    expect(tab.close).toHaveBeenCalledTimes(1)

    session.resolve(OPENED)
    await nextTick()
    await nextTick()

    expect(tab.close).toHaveBeenCalledTimes(1)
    expect(tab.navigate).not.toHaveBeenCalled()
    expect(toastTitles()).toEqual([])
  })

  it('closes the first reserved tab when the banner returns and a second launch starts before the first session arrives', async () => {
    const first = deferred<ProfileSession>()
    const firstTab = { navigate: vi.fn(), close: vi.fn() }
    const { createProfileSession, readStatus } = fixtures('ownerInvalid')
    createProfileSession.mockReturnValueOnce(first.promise)
    tab.reserve.mockReturnValueOnce(firstTab)
    await userEvent.click(await screen.findByRole('button', { name: ACTION }))

    readStatus.mockResolvedValueOnce({ status: 'not_required' })
    returnToTab()
    await settled(readStatus, 2)
    readStatus.mockResolvedValueOnce({ status: 'correction_required' })
    returnToTab()
    await settled(readStatus, 3)

    await userEvent.click(await screen.findByRole('button', { name: ACTION }))
    expect(firstTab.close).toHaveBeenCalledTimes(1)

    first.resolve(OPENED)
    await nextTick()
    await nextTick()

    expect(firstTab.navigate).not.toHaveBeenCalled()
    expect(firstTab.close).toHaveBeenCalledTimes(1)
    expect(tab.navigate).toHaveBeenCalledWith(FIXTURE_PROFILE_SESSION_URL)
  })

  it('closes the reserved tab when a return read hides the banner before the session arrives', async () => {
    const session = deferred<ProfileSession>()
    const { createProfileSession, readStatus } = fixtures('ownerInvalid')
    createProfileSession.mockReturnValueOnce(session.promise)
    await userEvent.click(await screen.findByRole('button', { name: ACTION }))

    readStatus.mockResolvedValueOnce({ status: 'not_required' })
    returnToTab()
    await settled(readStatus, 2)
    expect(screen.queryByText(TITLE)).not.toBeInTheDocument()

    session.resolve(OPENED)

    await vi.waitFor(() => expect(tab.close).toHaveBeenCalled())
    expect(tab.navigate).not.toHaveBeenCalled()
    expect(toastTitles()).toEqual([])
  })

  it('withdraws the banner and any pending launch when the flag turns off, and reads again when it turns back on', async () => {
    const session = deferred<ProfileSession>()
    const { createProfileSession, readStatus } = fixtures('ownerInvalid')
    createProfileSession.mockReturnValueOnce(session.promise)
    await userEvent.click(await screen.findByRole('button', { name: ACTION }))

    setFlag(false)
    await nextTick()
    session.resolve(OPENED)

    await vi.waitFor(() => expect(tab.close).toHaveBeenCalled())
    expect(tab.navigate).not.toHaveBeenCalled()
    expect(screen.queryByText(TITLE)).not.toBeInTheDocument()

    setFlag(true)
    await settled(readStatus, 2)
    expect(screen.getByText(TITLE)).toBeInTheDocument()
  })
})
