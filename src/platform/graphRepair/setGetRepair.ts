import { t } from '@/i18n'
import {
  convertSetGetNodesToNamedLinks,
  hasConvertibleSetGetNodes
} from '@/core/graph/namedOutputs/setGetMigration'
import type { LGraph, LGraphCanvas } from '@/lib/litegraph/src/litegraph'

export function canvasSetGetRepair(canvas: LGraphCanvas, graph: LGraph) {
  const root = graph.rootGraph
  if (!hasConvertibleSetGetNodes(root)) return undefined
  return {
    id: 'convertAllSetGetNodes',
    label: t('setGetConversion.convertAll'),
    action: () => {
      convertSetGetNodesToNamedLinks(canvas, root)
    }
  }
}
