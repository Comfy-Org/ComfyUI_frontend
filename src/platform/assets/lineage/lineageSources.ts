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
  workflowGone: boolean
  rows: SourceRow[]
  uncheckedCount: number
}

function onlyGroup({ groups, truncated }: LineageInput) {
  return groups.length === 1 && !truncated ? groups[0] : undefined
}

function toSourceRow(input: LineageInput): SourceRow {
  const key = JSON.stringify([input.node_id, input.slot, input.item_index])
  const { state, asset_id: assetId, groups, reason } = input
  if ((state === 'ok' || state === 'external') && assetId) {
    return { kind: 'file', key, assetId, group: groups.at(0) }
  }
  if (state === 'ambiguous') {
    const group = onlyGroup(input)
    const copyId = group?.asset_ids.at(0)
    return copyId
      ? { kind: 'file', key, assetId: copyId, group }
      : { kind: 'copies', key, input }
  }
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
  return {
    recorded,
    partial: recorded && !lineage.inputs_complete,
    workflowGone: lineage.stored_graph === 'removed',
    rows: checked.map(toSourceRow),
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
