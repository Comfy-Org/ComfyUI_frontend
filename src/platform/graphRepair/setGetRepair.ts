import {
  convertSetGetNodesToNamedLinks,
  hasConvertibleSetGetNodes,
} from '@/core/graph/namedOutputs/setGetMigration'
import { t } from '@/i18n'
import type { LGraph, LGraphCanvas } from '@/lib/litegraph/src/litegraph'

export function canvasSetGetRepair(canvas: LGraphCanvas, graph: LGraph) {
  const root = graph.rootGraph
  if (!hasConvertibleSetGetNodes(root)) return undefined
  return {
    id: 'convertAllSetGetNodes',
    label: t('setGetConversion.convertAll'),
    action: () => {
      if (
        canvas.graph?.rootGraph !== root ||
        canvas.state.readOnly ||
        canvas.selectOnly
      )
        return
      convertSetGetNodesToNamedLinks(canvas, root)
    },
  }
}
