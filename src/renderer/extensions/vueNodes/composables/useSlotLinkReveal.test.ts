import {
  toOwningGraphId,
  toRootGraphId,
} from '@comfyorg/graph-model/graphScopeId'
import { toLinkId } from '@comfyorg/graph-model/linkId'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import { useLinkPresentationStore } from '@comfyorg/graph-state/linkPresentationStore'
import { useLinkStore } from '@comfyorg/graph-state/linkStore'
import {
  clearRootLinkReveals,
  isLinkRevealed,
} from '@comfyorg/litegraph/canvas/linkRevealState'
import { LGraph } from '@comfyorg/litegraph/litegraph'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope } from 'vue'

import { app } from '@/scripts/app'

import { useSlotLinkReveal } from './useSlotLinkReveal'

const SCOPE = {
  rootGraphId: toRootGraphId('root-a'),
  owningGraphId: toOwningGraphId('root-a'),
}

vi.mock(import('@/scripts/app'))

function addLink(
  id: number,
  originNode: number,
  originSlot: number,
  targetNode: number,
  targetSlot: number,
  hidden: boolean,
): void {
  const link = useLinkStore().registerLink(SCOPE, {
    id: toLinkId(id),
    graphId: SCOPE.owningGraphId,
    originNodeId: toNodeId(originNode),
    originSlot,
    targetNodeId: toNodeId(targetNode),
    targetSlot,
    type: 'MODEL',
  })
  if (!link) throw new Error('Failed to register slot link')
  if (hidden) {
    useLinkPresentationStore().patch(SCOPE, link.id, { hidden: true })
  }
}

function createReveal(options: Parameters<typeof useSlotLinkReveal>[0]) {
  const scope = effectScope()
  const reveal = scope.run(() => useSlotLinkReveal(options))
  if (!reveal) throw new Error('Failed to create slot link reveal')
  return { reveal, scope }
}

beforeEach(() => {
  const graph = new LGraph()
  graph.id = 'root-a'
  app.canvas.graph = graph
  clearRootLinkReveals(SCOPE.rootGraphId)
})

describe('useSlotLinkReveal', () => {
  it('reveals only hidden links on the hovered output slot', () => {
    addLink(1, 0, 0, 8, 0, true)
    addLink(2, 0, 0, 9, 0, false)
    addLink(3, 0, 1, 10, 0, true)
    addLink(4, 6, 0, 11, 0, true)
    addLink(5, 0, 0, 12, 0, true)

    const unconnected = createReveal({
      nodeId: toNodeId(8),
      index: 0,
      type: 'output',
    })
    unconnected.reveal.revealLinks()
    expect(isLinkRevealed(SCOPE.rootGraphId, toLinkId(1))).toBe(false)
    expect(app.canvas.setDirty).not.toHaveBeenCalled()
    unconnected.scope.stop()

    const { reveal, scope } = createReveal({
      nodeId: toNodeId(0),
      index: 0,
      type: 'output',
    })
    reveal.revealLinks()

    expect(isLinkRevealed(SCOPE.rootGraphId, toLinkId(1))).toBe(true)
    expect(isLinkRevealed(SCOPE.rootGraphId, toLinkId(2))).toBe(false)
    expect(isLinkRevealed(SCOPE.rootGraphId, toLinkId(3))).toBe(false)
    expect(isLinkRevealed(SCOPE.rootGraphId, toLinkId(4))).toBe(false)
    expect(isLinkRevealed(SCOPE.rootGraphId, toLinkId(5))).toBe(true)
    expect(app.canvas.setDirty).toHaveBeenCalledWith(false, true)
    scope.stop()
  })

  it('reveals only hidden links on the hovered input slot', () => {
    addLink(7, 1, 0, 5, 2, true)
    addLink(8, 2, 0, 5, 1, true)
    addLink(9, 3, 0, 6, 2, true)

    const unconnected = createReveal({
      nodeId: toNodeId(8),
      index: 0,
      type: 'input',
    })
    unconnected.reveal.revealLinks()
    expect(isLinkRevealed(SCOPE.rootGraphId, toLinkId(7))).toBe(false)
    expect(app.canvas.setDirty).not.toHaveBeenCalled()
    unconnected.scope.stop()

    const { reveal, scope } = createReveal({
      nodeId: toNodeId(5),
      index: 2,
      type: 'input',
    })
    reveal.revealLinks()

    expect(isLinkRevealed(SCOPE.rootGraphId, toLinkId(7))).toBe(true)
    expect(isLinkRevealed(SCOPE.rootGraphId, toLinkId(8))).toBe(false)
    expect(isLinkRevealed(SCOPE.rootGraphId, toLinkId(9))).toBe(false)
    scope.stop()
  })

  it('clears its owned revealed links when the slot scope is disposed', () => {
    addLink(10, 1, 0, 5, 2, true)
    const { reveal, scope } = createReveal({
      nodeId: toNodeId(5),
      index: 2,
      type: 'input',
    })
    reveal.revealLinks()
    expect(isLinkRevealed(SCOPE.rootGraphId, toLinkId(10))).toBe(true)
    vi.mocked(app.canvas.setDirty).mockClear()

    scope.stop()

    expect(isLinkRevealed(SCOPE.rootGraphId, toLinkId(10))).toBe(false)
    expect(app.canvas.setDirty).toHaveBeenCalledWith(false, true)
  })
})
