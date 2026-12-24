import type {
  AssetLineageResponse,
  LineageCapture,
} from '@comfyorg/ingest-types'
import { useTelemetry } from '@comfyorg/telemetry'
import type {
  LineageExportOutcome,
  LineagePin,
  LineageTelemetryEvent,
} from '@comfyorg/telemetry/types'
import { countBy } from 'es-toolkit'

import { useFeatureFlags } from '@/composables/useFeatureFlags'

const PINS = ['verified', 'mismatch', 'none'] as const satisfies LineagePin[]

function send(event: LineageTelemetryEvent): void {
  if (!useFeatureFlags().flags.lineagePanelEnabled) return
  useTelemetry()?.trackLineageEvent(event)
}

export function trackLineagePanelOpened(isUpload: boolean): void {
  send({ name: 'lineage:panel_opened', properties: { is_upload: isUpload } })
}

/** Counts every input by state; an unknown state counts as `unavailable`. */
export function trackLineageInputsViewed({
  inputs,
  inputs_recorded: recorded,
}: Pick<AssetLineageResponse, 'inputs' | 'inputs_recorded'>): void {
  const {
    ok = 0,
    ambiguous = 0,
    deleted = 0,
    external = 0,
  } = countBy(inputs, ({ state }) => state)
  send({
    name: 'lineage:inputs_viewed',
    properties: {
      recorded,
      ok_count: ok,
      ambiguous_count: ambiguous,
      deleted_count: deleted,
      external_count: external,
      unavailable_count: inputs.length - ok - ambiguous - deleted - external,
    },
  })
}

/** Reports a missing or unknown pin as `unavailable`. */
export function trackLineagePinViewed({
  pin,
  version,
}: Pick<NonNullable<LineageCapture>, 'pin' | 'version'>): void {
  send({
    name: 'lineage:pin_viewed',
    properties: {
      pin: PINS.find((known) => known === pin) ?? 'unavailable',
      has_version: typeof version === 'number',
    },
  })
}

export function trackLineageExportEnded(outcome: LineageExportOutcome): void {
  send({ name: 'lineage:export_created', properties: { outcome } })
}
