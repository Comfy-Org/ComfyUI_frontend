import { vi } from 'vitest'

import { LGraphNode } from '@/lib/litegraph/src/litegraph'
import type { LGraph } from '@/lib/litegraph/src/litegraph'

export function stubTileContext(ctx: CanvasRenderingContext2D | null) {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
    (() => ctx) as typeof HTMLCanvasElement.prototype.getContext
  )
}

export const WIRES_ON_SCREEN = 60

/** Adds linked node pairs across the default view; returns the first source. */
export function addLinkedPairs(graph: LGraph, count: number): LGraphNode {
  const sources: LGraphNode[] = []
  for (let index = 0; index < count; index++) {
    const x = (index % 10) * 70
    const y = Math.floor(index / 10) * 90
    const source = new LGraphNode('Source')
    source.pos = [x, y]
    source.size = [30, 30]
    source.addOutput('out', 'STRING')
    graph.add(source)
    const target = new LGraphNode('Target')
    target.pos = [x + 35, y + 40]
    target.size = [30, 30]
    target.addInput('in', 'STRING')
    graph.add(target)
    source.connect(0, target, 0)
    sources.push(source)
  }
  return sources[0]
}
