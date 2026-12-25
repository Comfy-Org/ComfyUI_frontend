import { describe, expect, it } from 'vitest'

import { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'

import { getNodeInputOnPos, isOverNodeInput } from './measureSlots'

function createNodeWithNamelessInput() {
  const graph = new LGraph()
  const node = new LGraphNode('target')
  node.addInput('image', 'IMAGE')
  node.addInput('mask', 'MASK')
  node.pos = [100, 100]
  graph.add(node)
  // Saved workflows from some custom nodes carry input slots without a name.
  Reflect.deleteProperty(node.inputs[1], 'name')
  return node
}

describe('getNodeInputOnPos', () => {
  it('hit-tests an input slot that has no name instead of throwing', () => {
    const node = createNodeWithNamelessInput()
    const [x, y] = node.getInputPos(1)

    expect(getNodeInputOnPos(node, x, y)?.index).toBe(1)
  })

  it('skips a nameless input that is not under the pointer', () => {
    const node = createNodeWithNamelessInput()
    const [x, y] = node.getInputPos(0)

    expect(isOverNodeInput(node, x, y)).toBe(0)
    expect(isOverNodeInput(node, x + 500, y + 500)).toBe(-1)
  })
})
