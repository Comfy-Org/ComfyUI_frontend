import type {
  AssetLineageResponse,
  LineageGroup,
  LineageInput,
} from '@comfyorg/ingest-types'

/** One input as the Sources card shows it; an unknown server state reads as `unavailable`. */
export type SourceRow =
  | { kind: 'file'; key: string; assetId: string; group?: LineageGroup }
  | { kind: 'copies'; key: string; input: LineageInput }
  | {
      kind: 'missing'
      key: string
      why: 'deleted' | 'cantMatch' | 'unavailable'
    }

export interface LineageSources {
  recorded: boolean
  partial: boolean
  rows: SourceRow[]
  /** Inputs of a batch, exactly one of which made this file. */
  batch: SourceRow[]
  uncheckedCount: number
}

function toSourceRow(input: LineageInput): SourceRow {
  const key = JSON.stringify([input.node_id, input.slot, input.item_index])
  const { state, asset_id: assetId, groups, reason } = input
  if ((state === 'ok' || state === 'external') && assetId) {
    return { kind: 'file', key, assetId, group: groups.at(0) }
  }
  if (state === 'ambiguous') return { kind: 'copies', key, input }
  if (state === 'deleted') return { kind: 'missing', key, why: 'deleted' }
  const isFromScan = state === 'unavailable' && reason === 'not_recorded'
  const why = isFromScan ? 'cantMatch' : 'unavailable'
  return { kind: 'missing', key, why }
}

/** Undefined when there is no readable run, so nothing can be said about its inputs. */
export function describeSources(
  lineage: AssetLineageResponse,
): LineageSources | undefined {
  if (!lineage.job) return undefined
  const { inputs, inputs_recorded: recorded } = lineage
  const checked = inputs.filter((input) => input.reason !== 'too_many_inputs')
  const inBatch = (input: LineageInput) => input.reason === 'graph_removed'
  return {
    recorded,
    partial: recorded && !lineage.inputs_complete,
    rows: checked.filter((input) => !inBatch(input)).map(toSourceRow),
    batch: checked.filter(inBatch).map(toSourceRow),
    uncheckedCount: inputs.length - checked.length,
  }
}

interface LineageCopy {
  assetId: string
  group: LineageGroup
}

export function copiesIn(groups: LineageGroup[]): LineageCopy[] {
  return groups.flatMap((group) =>
    group.asset_ids.map((assetId) => ({ assetId, group })),
  )
}

export function countRecords(groups: LineageGroup[]) {
  return groups.reduce((total, group) => total + group.count, 0)
}
