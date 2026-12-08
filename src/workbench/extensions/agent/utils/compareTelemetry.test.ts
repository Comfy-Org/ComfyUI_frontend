import type { TelemetryDispatcher } from '@comfyorg/telemetry/types'
import { fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { ComparePair } from '@/workbench/extensions/agent/types/comparePair'

const telemetry = vi.hoisted(() => ({
  trackAgentCompareShown: vi.fn(),
  trackAgentCompareDragged: vi.fn()
}))

vi.mock(import('@comfyorg/telemetry'), () => ({
  useTelemetry: () => fromPartial<TelemetryDispatcher>(telemetry)
}))
vi.mock(import('@/platform/distribution/types'), () => ({ isCloud: true }))

const pair: ComparePair = {
  v: 1,
  kind: 'upscale',
  align: 'exact',
  job_id: 'job-1',
  job_started_at: '2026-12-04T10:00:00Z',
  before: { filename: 'photo.png', subfolder: '', type: 'input' },
  after: {
    node_id: '9',
    filename: 'up_00001_.png',
    subfolder: '',
    type: 'output'
  }
}

describe('comparison tile telemetry', () => {
  beforeEach(() => {
    vi.resetModules()
    sessionStorage.clear()
  })

  it('counts distinct outputs of one node and deduplicates repeats across reload', async () => {
    const otherOutput: ComparePair = {
      ...pair,
      after: { ...pair.after, filename: 'up_00002_.png' }
    }
    const { trackCompareTile } = await import('./compareTelemetry')
    for (const output of [pair, otherOutput, pair]) {
      trackCompareTile(output, 'shown')
      trackCompareTile(output, 'dragged')
    }

    vi.resetModules()
    const reloaded = await import('./compareTelemetry')
    reloaded.trackCompareTile(otherOutput, 'shown')
    reloaded.trackCompareTile(otherOutput, 'dragged')

    const metadata = { kind: 'upscale', surface: 'chat' }
    expect(telemetry.trackAgentCompareShown.mock.calls).toEqual([
      [metadata],
      [metadata]
    ])
    expect(telemetry.trackAgentCompareDragged.mock.calls).toEqual([
      [metadata],
      [metadata]
    ])
  })
})
