import type { WebSession } from '@comfyorg/account-core/webSession'
import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it, vi } from 'vitest'

import { stubFirebaseAuthHarness } from '@/platform/auth/__tests__/stubAccountIdentityPort'
import { useCloudWebSessionStore } from '@/platform/auth/session/cloudWebSessionStore'

import {
  currentCreditScope,
  fetchStarterCredit,
  readOffer,
  recordCreditMessage,
} from './useStarterCredit'
import type { CreditMessage } from './useStarterCredit'

const fixture = vi.hoisted(() => ({
  status: vi.fn(),
  owner: true,
  generation: 1,
  release: 'release',
}))
vi.mock('@/platform/billing/api/billingApi', () => ({
  billingApi: { getBillingStatus: fixture.status },
}))
vi.mock(import('firebase/auth'), { spy: true })
vi.mock('@/platform/distribution/types', () => ({ isCloud: true }))
vi.mock('@/platform/workspace/loadedRelease', () => ({
  loadedReleaseId: () => fixture.release,
}))
vi.mock('@/platform/workspace/ports/workspaceIdentity', () => ({
  useWorkspaceIdentity: () => ({
    activeWorkspaceId: 'workspace',
    isInPersonalWorkspace: true,
    activeWorkspace: { role: fixture.owner ? 'owner' : 'member' },
    identityGeneration: fixture.generation,
    workspaceTransitionGeneration: 0,
  }),
}))
const track = vi.hoisted(() => vi.fn())
vi.mock('@comfyorg/telemetry', async (original) => ({
  ...(await original<typeof import('@comfyorg/telemetry')>()),
  useTelemetry: () => ({ trackCustomDeploymentEvent: track }),
}))
vi.mock('@comfyorg/telemetry/reportError', () => ({ reportError: vi.fn() }))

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
  it('invalidates an in-flight read when the signed-in owner changes', () => {
    stubFirebaseAuthHarness()
    signIn('member')
    const original = currentCreditScope()
    expect(original?.userId).toBe('member')
    signIn('another')
    expect(currentCreditScope()?.key).not.toBe(original?.key)
    signIn('member')
    fixture.generation++
    expect(currentCreditScope()?.key).not.toBe(original?.key)
    fixture.owner = false
    expect(currentCreditScope()).toBeUndefined()
    fixture.owner = true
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
    { ...notice.offer, remaining_cents: 2 },
    { ...notice.offer, expires_at: '2099-01-01T00:00:00Z' },
    { ...notice.offer, state: 'exhausted' },
    {
      ...notice.offer,
      state: 'active',
      remaining_cents: 2,
      low_credit: true,
    },
  ])('rejects an unconfirmed offer %#', (offer) => {
    expect(readOffer({ deployment_trial: offer }, 'workspace')).toBeUndefined()
  })

  it('counts distinct stages and destinations once per offer', () => {
    recordCreditMessage(notice, 'eligible')
    recordCreditMessage(notice, 'shown')
    recordCreditMessage({ ...notice }, 'shown')
    recordCreditMessage(notice, 'clicked', 'plans')
    recordCreditMessage(notice, 'clicked', 'top_up')
    expect(
      track.mock.calls.map(([event]) => event.properties.event_id),
    ).toEqual([
      'workspace:offer:cloud_editor:ended_banner:expired:eligible:',
      'workspace:offer:cloud_editor:ended_banner:expired:shown:',
      'workspace:offer:cloud_editor:ended_banner:expired:clicked:plans',
      'workspace:offer:cloud_editor:ended_banner:expired:clicked:top_up',
    ])
  })
})
