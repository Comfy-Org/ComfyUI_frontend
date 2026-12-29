import { describe, expect, it } from 'vitest'

import { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'

import {
  bindDocumentInputs,
  documentInputBindingSlots,
  documentInputIndex,
  ensureDocumentInputBinding,
  liveOutputSlot,
  placeholderInputSlot,
  restoreDocumentInputBinding,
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

// https://github.com/Comfy-Org/ComfyUI_frontend/pull/26085#discussion_r5085307234
describe('ensureDocumentInputBinding', () => {
  const DOCUMENT = [undefined, '']

  function existingNode(): LGraphNode {
    const node = new LGraphNode('sink')
    node.addInput('', '*')
    node.addInput('', '*')
    return node
  }

  function shift(node: LGraphNode): void {
    node.removeInput(0)
    node.addInput('', '*')
  }

  it('binds an existing node so a later shift keeps the surviving input', () => {
    const node = existingNode()
    ensureDocumentInputBinding(node, DOCUMENT)
    shift(node)

    expect(placeholderInputSlot(node, DOCUMENT, 1)).toBe(0)
    expect(documentInputIndex(DOCUMENT, node.inputs[0], 0, node)).toBe(1)
  })

  it('keeps a binding that still holds instead of rebinding the shifted layout', () => {
    const node = existingNode()
    ensureDocumentInputBinding(node, DOCUMENT)
    shift(node)
    ensureDocumentInputBinding(node, DOCUMENT)

    expect(placeholderInputSlot(node, DOCUMENT, 1)).toBe(0)
  })

  it('binds nothing while the live inputs do not line up with the document', () => {
    const node = new LGraphNode('sink')
    node.addInput('a', '*')
    ensureDocumentInputBinding(node, DOCUMENT)
    ensureDocumentInputBinding(node, null)

    expect(placeholderInputSlot(node, DOCUMENT, 1)).toBeUndefined()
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

// https://github.com/Comfy-Org/ComfyUI_frontend/pull/26085#discussion_r5087334597
describe('a node rebuilt from a state recorded after a shift', () => {
  const DOCUMENT = [undefined, '']

  // Remove input 0 and append a blank input: the layout still reads
  // ['', ''], the same as before the shift.
  function shiftedNode(): LGraphNode {
    const node = new LGraphNode('sink')
    node.addInput('', '*')
    node.addInput('', '*')
    bindDocumentInputs(node, DOCUMENT)
    node.removeInput(0)
    node.addInput('', '*')
    return node
  }

  function rebuilt(): LGraphNode {
    const node = new LGraphNode('sink')
    node.addInput('', '*')
    node.addInput('', '*')
    return node
  }

  it('records the surviving input on document slot 1 and the appended one on none', () => {
    expect(documentInputBindingSlots(shiftedNode(), DOCUMENT)).toEqual([1, -1])
  })

  it('records nothing for a node that holds no binding, without binding it', () => {
    const node = rebuilt()

    expect(documentInputBindingSlots(node, DOCUMENT)).toBeUndefined()
    expect(documentInputBindingSlots(node, DOCUMENT)).toBeUndefined()
  })

  it('rebinds the rebuilt node to the recorded slots instead of lining it up', () => {
    const node = rebuilt()

    expect(restoreDocumentInputBinding(node, DOCUMENT, [1, -1])).toBe(true)
    expect(placeholderInputSlot(node, DOCUMENT, 1)).toBe(0)
    expect(placeholderInputSlot(node, DOCUMENT, 0)).toBe(-1)
    expect(documentInputIndex(DOCUMENT, node.inputs[0], 0, node)).toBe(1)
    expect(
      documentInputIndex(DOCUMENT, node.inputs[1], 1, node),
    ).toBeUndefined()
  })

  it('refuses a record that does not fit the rebuilt inputs', () => {
    const node = rebuilt()
    node.removeInput(1)

    expect(restoreDocumentInputBinding(node, DOCUMENT, [1, -1])).toBe(false)
    expect(documentInputBindingSlots(node, DOCUMENT)).toBeUndefined()
  })

  function linkedInto(slot: number): { node: LGraphNode; linkId: number } {
    const graph = new LGraph()
    const source = new LGraphNode('source')
    source.addOutput('LATENT', 'LATENT')
    const node = rebuilt()
    graph.add(source)
    graph.add(node)
    const link = source.connect(0, node, slot)
    if (!link) throw new Error('connect failed')
    return { node, linkId: Number(link.id) }
  }

  it('binds a linked input to the slot the document puts its link on', () => {
    const { node, linkId } = linkedInto(0)
    ensureDocumentInputBinding(node, DOCUMENT, (id) =>
      id === linkId ? 1 : undefined,
    )

    expect(documentInputBindingSlots(node, DOCUMENT)).toEqual([1, -1])
  })

  it('lines up as before when the document agrees with the linked input', () => {
    const { node, linkId } = linkedInto(1)
    ensureDocumentInputBinding(node, DOCUMENT, (id) =>
      id === linkId ? 1 : undefined,
    )

    expect(documentInputBindingSlots(node, DOCUMENT)).toEqual([0, 1])
  })
})
