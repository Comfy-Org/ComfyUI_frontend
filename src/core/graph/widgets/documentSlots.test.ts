import { describe, expect, it } from 'vitest'

import { LGraphNode } from '@/lib/litegraph/src/litegraph'

import {
  bindDocumentInputs,
  documentInputIndex,
  liveOutputSlot,
  placeholderInputSlot,
} from './documentSlots'

// https://github.com/Comfy-Org/ComfyUI_frontend/pull/26085#discussion_r5059431162
function nodeWithOutputs(names: (string | undefined)[]): LGraphNode {
  const node = new LGraphNode('source')
  for (const name of names) {
    const output = node.addOutput(name ?? '', 'LATENT')
    if (name === undefined) Reflect.deleteProperty(output, 'name')
  }
  return node
}

describe('liveOutputSlot', () => {
  it('keeps the empty-named output after an unnamed one apart once the node configures both as empty', () => {
    const node = nodeWithOutputs(['', ''])
    const documentNames = [undefined, '']

    expect(liveOutputSlot(node, documentNames, 0)).toBe(0)
    expect(liveOutputSlot(node, documentNames, 1)).toBe(1)
  })

  it('resolves the same output while the loader leaves the first output unnamed', () => {
    const node = nodeWithOutputs([undefined, ''])

    expect(liveOutputSlot(node, [undefined, ''], 1)).toBe(1)
  })

  it('still resolves named outputs by name and occurrence', () => {
    const node = nodeWithOutputs(['IMAGE', 'MASK', 'IMAGE'])
    const documentNames = ['MASK', 'IMAGE', 'IMAGE']

    expect(liveOutputSlot(node, documentNames, 0)).toBe(1)
    expect(liveOutputSlot(node, documentNames, 2)).toBe(2)
  })
})

// https://github.com/Comfy-Org/ComfyUI_frontend/pull/26085#pullrequestreview-6538103306
describe('bindDocumentInputs', () => {
  function shiftedNode(bind: boolean): LGraphNode {
    const node = new LGraphNode('sink')
    node.addInput('', '*')
    node.addInput('', '*')
    if (bind) bindDocumentInputs(node, [undefined, ''])
    node.removeInput(0)
    node.addInput('', '*')
    return node
  }

  it('keeps the second document input on the surviving input after the layout shifts', () => {
    const node = shiftedNode(true)

    expect(placeholderInputSlot(node, [undefined, ''], 1)).toBe(0)
    expect(placeholderInputSlot(node, [undefined, ''], 0)).toBe(-1)
    expect(documentInputIndex([undefined, ''], node.inputs[0], 0, node)).toBe(1)
    expect(
      documentInputIndex([undefined, ''], node.inputs[1], 1, node),
    ).toBeUndefined()
  })

  it('does not bind a node whose document inputs are all named', () => {
    const node = new LGraphNode('sink')
    node.addInput('a', '*')
    bindDocumentInputs(node, ['a'])

    expect(placeholderInputSlot(node, ['a'], 0)).toBeUndefined()
  })
})

// https://github.com/Comfy-Org/ComfyUI_frontend/pull/26085#discussion_r5081410254
describe('documentInputIndex with a captured layout', () => {
  it('finds no document input for a trailing input the document lacks', () => {
    const layout = [{ name: 'a' }, { name: 'b' }, { name: 'extra' }]

    expect(
      documentInputIndex(['a', 'b'], layout[2], 2, null, layout),
    ).toBeUndefined()
    expect(documentInputIndex(['a', 'b'], layout[0], 0, null, layout)).toBe(0)
  })
})
