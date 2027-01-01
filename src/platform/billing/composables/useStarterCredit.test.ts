import { describe, expect, it, vi } from 'vitest'

import { readOffer, recordCreditMessage } from './useStarterCredit'
import type { CreditMessage } from './useStarterCredit'

const track = vi.hoisted(() => vi.fn())
vi.mock('@comfyorg/telemetry', () => ({
  useTelemetry: () => ({ trackCustomDeploymentEvent: track }),
}))
vi.mock('@comfyorg/telemetry/reportError', () => ({ reportError: vi.fn() }))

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
  it('only reads a confirmed offer for the current workspace', () => {
    const body = { deployment_trial: notice.offer }
    expect(readOffer(body, 'workspace')).toEqual(notice.offer)
    expect(readOffer(body, 'another')).toBeUndefined()
    for (const offer of [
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
    ])
      expect(
        readOffer({ deployment_trial: offer }, 'workspace'),
      ).toBeUndefined()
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
