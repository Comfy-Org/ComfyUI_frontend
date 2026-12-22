import type { AugmentedResultItem } from '@comfyorg/api-client/results/resultItem'
import { filterPreviewableResults } from '@comfyorg/api-client/results/resultItem'
import { parseNodeOutput } from '@comfyorg/api-client/results/resultItemParsing'

import type { LGraphNode } from '@/lib/litegraph/src/litegraph'
import { useNodeOutputStore } from '@/stores/nodeOutputStore'
import { getImageFileUrl } from '@/utils/hdrFormatUtil'

function shownFileParams(node: LGraphNode): URLSearchParams | undefined {
  const { imgs } = node
  const image = imgs?.length === 1 ? imgs[0] : imgs?.at(node.imageIndex ?? 0)
  return image && getImageFileUrl(image).searchParams
}

function isFile(output: AugmentedResultItem, params: URLSearchParams) {
  return (
    output.filename === params.get('filename') &&
    output.subfolder === (params.get('subfolder') ?? '') &&
    (output.type ?? 'output') === (params.get('type') || 'output')
  )
}

/** The asset id of the output the node shows, or of its first one when that can't be told. */
export function shownOutputAssetId(node: LGraphNode): string | undefined {
  const outputs = filterPreviewableResults(
    parseNodeOutput(node.id, useNodeOutputStore().getNodeOutputs(node)),
  )
  const params = shownFileParams(node)
  const shown = params && outputs.find((output) => isFile(output, params))
  return (shown ?? outputs.find((output) => output.id))?.id
}
