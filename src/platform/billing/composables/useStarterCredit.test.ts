import type { WebSession } from '@comfyorg/account-core/webSession'
import { fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { safeLocalStorage } from '@/base/storage/safeStorage'
import { stubFirebaseAuthHarness } from '@/platform/auth/__tests__/stubAccountIdentityPort'
import { useCloudWebSessionStore } from '@/platform/auth/session/cloudWebSessionStore'

import { selectBanner } from './creditBanner'
import {
  currentCreditScope,
  fetchStarterCredit,
  readOffer,
  recordCreditMessage,
} from './useStarterCredit'
import type { CreditMessage } from './useStarterCredit'

const fixture = vi.hoisted(() => ({
  status: vi.fn(),
  generation: 1,
  release: 'release',
}))
vi.mock<unknown>(import('@/platform/billing/api/billingApi'), () => ({
  billingApi: { getBillingStatus: fixture.status },
}))
vi.mock(import('firebase/auth'), { spy: true })
vi.mock(import('@/platform/distribution/types'), () => ({ isCloud: true }))
vi.mock(import('@/platform/workspace/loadedRelease'), () => ({
  loadedReleaseId: () => fixture.release,
}))
vi.mock<unknown>(
  import('@/platform/workspace/ports/workspaceIdentity'),
  () => ({
    useWorkspaceIdentity: () => ({
      activeWorkspaceId: 'workspace',
      identityGeneration: fixture.generation,
      workspaceTransitionGeneration: 0,
    }),
  }),
)
const track = vi.hoisted(() => vi.fn())
vi.mock<unknown>(import('@comfyorg/telemetry'), () => ({
  useTelemetry: () => ({ trackCustomDeploymentEvent: track }),
}))
vi.mock(import('@comfyorg/telemetry/reportError'), () => ({
  reportError: vi.fn(),
}))

function signIn(id: string) {
  useCloudWebSessionStore().state = {
    phase: 'signed_in',
    session: fromPartial<WebSession>({ user: { id } }),
  }
}

const notice: CreditMessage = {
  userId: 'member',
  offer: {
    workspace_id: 'workspace',
    offer_ref: 'offer',
    scope: 'dev_platform',
    state: 'expired',
    remaining_cents: 0,
    amount_cents: 1000,
    expires_at: '2020-01-01T00:00:00Z',
  },
  message: 'ended_banner',
  reason: 'expired',
}

describe('starter credit messages', () => {
  beforeEach(() => {
    fixture.generation = 1
    fixture.release = 'release'
    track.mockClear()
    safeLocalStorage.asStorage().clear()
  })

  it('invalidates an in-flight read when the signed-in user changes', () => {
    stubFirebaseAuthHarness()
    signIn('member')
    const original = currentCreditScope()
    expect(original?.userId).toBe('member')
    signIn('another')
    expect(currentCreditScope()?.key).not.toBe(original?.key)
    signIn('member')
    fixture.generation++
    expect(currentCreditScope()?.key).not.toBe(original?.key)
    fixture.release = ''
    expect(currentCreditScope()).toBeUndefined()
    fixture.release = 'release'
  })

  it('uses the billing client and fails closed if it is unavailable', async () => {
    fixture.status.mockResolvedValueOnce({ deployment_trial: notice.offer })
    expect(await fetchStarterCredit('workspace')).toEqual(notice.offer)
    fixture.status.mockRejectedValueOnce(new Error('offline'))
    expect(await fetchStarterCredit('workspace')).toBeUndefined()
  })

  it('only reads a confirmed offer for the current workspace', () => {
    const body = { deployment_trial: notice.offer }
    expect(readOffer(body, 'workspace')).toEqual(notice.offer)
    expect(readOffer(body, 'another')).toBeUndefined()
  })

  it.for([
    undefined,
    {},
    { ...notice.offer, state: 'failed' },
    { ...notice.offer, offer_ref: '' },
    { ...notice.offer, remaining_cents: undefined },
    { ...notice.offer, remaining_cents: -1 },
    { ...notice.offer, expires_at: undefined },
    { ...notice.offer, amount_cents: 0 },
  ])('rejects an unconfirmed offer %#', (offer) => {
    expect(readOffer({ deployment_trial: offer }, 'workspace')).toBeUndefined()
  })

  it.for([
    { state: 'expired', remaining_cents: 1, reason: 'expired' },
    { state: 'exhausted', remaining_cents: 1, reason: 'exhausted' },
    { state: 'active', remaining_cents: 0, low_credit: true, reason: 'low' },
  ])(
    'uses the reported $state state independently of balance',
    ({ reason, ...fields }) => {
      const body = { deployment_trial: { ...notice.offer, ...fields } }
      const offer = readOffer(body, 'workspace')
      const copy = { low: 'Low', ended: 'Ended' }
      expect(offer && selectBanner(offer, 'member', copy)?.reason).toBe(reason)
    },
  )

  it('uses the confirmed state and amount even with a skewed clock', () => {
    const updated = {
      ...notice.offer,
      amount_cents: 500,
      expires_at: '2099-01-01T00:00:00Z',
    }
    expect(readOffer({ deployment_trial: updated }, 'workspace')).toEqual(
      updated,
    )
  })

  it('uses the low flag even when the local clock is past expiry', () => {
    const active = {
      ...notice.offer,
      state: 'active',
      remaining_cents: 1,
      low_credit: true,
    } as const
    expect(selectBanner(active, 'member', { low: 'Low' })?.message).toBe(
      'low_banner',
    )
  })

  it('counts distinct stages and destinations once per offer', () => {
    recordCreditMessage({ ...notice, message: 'run_payment' }, 'refused')
    recordCreditMessage(notice, 'shown')
    recordCreditMessage({ ...notice }, 'shown')
    recordCreditMessage(notice, 'clicked', 'plans')
    recordCreditMessage(notice, 'clicked', 'top_up')
    expect(
      track.mock.calls.map(([event]) => event.properties.event_id),
    ).toEqual([
      'workspace:offer:cloud_editor:run_payment:expired:refused:',
      'workspace:offer:cloud_editor:ended_banner:expired:shown:',
      'workspace:offer:cloud_editor:ended_banner:expired:clicked:plans',
      'workspace:offer:cloud_editor:ended_banner:expired:clicked:top_up',
    ])
  })
})
