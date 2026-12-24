import { toNodeId } from '@comfyorg/graph-model/nodeId'
import { describe, expect, it, onTestFinished } from 'vitest'

import {
  isNodeExcludedFromCulling,
  registerNodeCullingOptOut,
} from '@/services/vueNodeCullingService'
import { createUuidv4 } from '@/utils/uuid'

describe('vueNodeCullingService', () => {
  it('excludes a node of one graph while at least one registration holds', () => {
    const graphId = createUuidv4()
    const otherGraphId = createUuidv4()
    const nodeId = toNodeId(12)
    const first = registerNodeCullingOptOut(graphId, nodeId)
    onTestFinished(first)
    const second = registerNodeCullingOptOut(graphId, nodeId)
    onTestFinished(second)

    first()
    first()
    expect(isNodeExcludedFromCulling(graphId, nodeId)).toBe(true)
    expect(isNodeExcludedFromCulling(graphId, toNodeId(13))).toBe(false)
    expect(isNodeExcludedFromCulling(otherGraphId, nodeId)).toBe(false)

    second()
    expect(isNodeExcludedFromCulling(graphId, nodeId)).toBe(false)
  })
})
