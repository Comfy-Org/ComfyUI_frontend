import type { AssetLineageResponse, LineageInput } from '@comfyorg/ingest-types'
import { useTelemetry } from '@comfyorg/telemetry'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useFeatureFlags } from '@/composables/useFeatureFlags'
import {
  trackLineageExportEnded,
  trackLineageInputsViewed,
  trackLineagePanelOpened,
  trackLineagePinViewed,
} from '@/platform/assets/lineage/lineageTelemetry'

vi.mock(import('@comfyorg/telemetry'))
vi.mock(import('@/composables/useFeatureFlags'))

function sent() {
  return vi
    .mocked(useTelemetry()!.trackLineageEvent)
    .mock.calls.map(([event]) => event)
}

function input(state: string, reason: string | null = null): LineageInput {
  return {
    asset_id: 'asset-secret',
    digest: 'blake3:secret',
    groups: [],
    item_index: 0,
    match: 'digest',
    node_id: 'node-secret',
    reason,
    slot: 'slot-secret',
    slot_ref: 'ref-secret',
    state,
    truncated: false,
    via: 'upload',
  }
}

const viewed: Pick<AssetLineageResponse, 'inputs' | 'inputs_recorded'> = {
  inputs: [
    input('ok'),
    input('ok'),
    input('ambiguous'),
    input('deleted'),
    input('external'),
    input('unavailable'),
    input('unavailable', 'too_many_inputs'),
    input('state_from_a_newer_server'),
  ],
  inputs_recorded: true,
}

beforeEach(() => {
  Object.assign(useFeatureFlags().flags, { lineagePanelEnabled: true })
})

describe('lineage telemetry events', () => {
  it('counts every input once by state, with an unknown state as unavailable', () => {
    trackLineageInputsViewed(viewed)

    expect(sent()).toEqual([
      {
        name: 'lineage:inputs_viewed',
        properties: {
          recorded: true,
          ok_count: 2,
          ambiguous_count: 1,
          deleted_count: 1,
          external_count: 1,
          unavailable_count: 3,
        },
      },
    ])
  })

  it('reports zeros for a run that recorded no inputs', () => {
    trackLineageInputsViewed({ inputs: [], inputs_recorded: false })

    expect(sent()).toEqual([
      {
        name: 'lineage:inputs_viewed',
        properties: {
          recorded: false,
          ok_count: 0,
          ambiguous_count: 0,
          deleted_count: 0,
          external_count: 0,
          unavailable_count: 0,
        },
      },
    ])
  })

  it.for([
    { pin: 'verified', version: 3, reported: 'verified', hasVersion: true },
    { pin: 'mismatch', version: 3, reported: 'mismatch', hasVersion: true },
    { pin: 'none', version: null, reported: 'none', hasVersion: false },
    { pin: null, version: null, reported: 'unavailable', hasVersion: false },
    { pin: 'later', version: 3, reported: 'unavailable', hasVersion: true },
  ])(
    'reports pin $pin at version $version as $reported',
    ({ pin, version, reported, hasVersion }) => {
      trackLineagePinViewed({ pin, version })

      expect(sent()).toEqual([
        {
          name: 'lineage:pin_viewed',
          properties: { pin: reported, has_version: hasVersion },
        },
      ])
    },
  )

  it('sends nothing while the flag is off', () => {
    Object.assign(useFeatureFlags().flags, { lineagePanelEnabled: false })

    trackLineagePanelOpened(true)
    trackLineageInputsViewed(viewed)
    trackLineagePinViewed({ pin: 'verified', version: 3 })
    trackLineageExportEnded('downloaded')

    expect(sent()).toEqual([])
  })
})
