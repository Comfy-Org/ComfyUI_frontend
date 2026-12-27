import type { AssetItem } from '@comfyorg/assets-core/schema'
import type { LineageInput } from '@comfyorg/ingest-types'

/** A place opened from the details of the file before it. */
export type LineageStep =
  | { kind: 'file'; asset: AssetItem }
  | { kind: 'copies'; assetId: string; input: LineageInput }

export type LineageCopiesStep = Extract<LineageStep, { kind: 'copies' }>

/** The file on show: the last one opened, or the one the dialog was opened with. */
export function shownAsset<T extends AssetItem | undefined>(
  root: T,
  trail: readonly LineageStep[],
): T | AssetItem {
  const opened = trail.flatMap((step) =>
    step.kind === 'file' ? [step.asset] : [],
  )
  return opened.at(-1) ?? root
}
