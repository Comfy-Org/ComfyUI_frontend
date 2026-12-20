import type { LGraph } from '@/lib/litegraph/src/litegraph'
import { isGraphLoading } from '@/core/graph/graphLoadState'

import { useTelemetry } from '@comfyorg/telemetry'
import { getCurrentNodeAddSource } from './nodeAddSource'

export function installNodeAddedTelemetry(graph: LGraph): void {
  graph.events.addEventListener('node:added', ({ detail: { node } }) => {
    if (isGraphLoading(graph)) return
    useTelemetry()?.trackNodeAdded({
      node_type: node.type,
      source: getCurrentNodeAddSource(),
    })
  })
}
