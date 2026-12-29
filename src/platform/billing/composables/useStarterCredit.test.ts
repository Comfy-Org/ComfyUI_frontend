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
