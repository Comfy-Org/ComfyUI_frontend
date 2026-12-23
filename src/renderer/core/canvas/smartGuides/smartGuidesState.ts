import type { Axis } from '@comfyorg/graph-model/arrange/arrange'
import type { SmartGuide } from '@comfyorg/graph-model/arrange/snapSolver'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import type { LGraph } from '@comfyorg/litegraph/litegraph'
import { shallowRef } from 'vue'

export const activeGuides = shallowRef<readonly SmartGuide[]>([])

interface DistributeSession {
  axis: Axis
  graph: LGraph
  lanes: NodeId[][]
  selectionSize: number
}

/** Lanes of nodes left evenly spaced by the last distribute, in order; their gaps show drag handles. */
export const distributeSession = shallowRef<DistributeSession | null>(null)
