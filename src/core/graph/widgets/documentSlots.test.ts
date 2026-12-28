import { describe, expect, it } from 'vitest'

import { LGraphNode } from '@/lib/litegraph/src/litegraph'

import { liveOutputSlot } from './documentSlots'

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
