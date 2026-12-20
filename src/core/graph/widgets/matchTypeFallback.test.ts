import type { InputSpec } from '@comfyorg/object-info-parser'
import { transformInputSpecV1ToV2 } from '@comfyorg/object-info-parser/migration'
import { describe, expect, it } from 'vitest'

import { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import { useLitegraphService } from '@/services/litegraphService'

function testNode() {
  const node = new LGraphNode('test')
  node.widgets = []
  return node as LGraphNode & Required<Pick<LGraphNode, 'widgets'>>
}

describe('malformed COMFY_MATCHTYPE_V3 spec', () => {
  it('still exposes the input instead of dropping it silently', () => {
    const { addNodeInput } = useLitegraphService()
    const graph = new LGraph()
    const node = testNode()
    graph.add(node)

    const malformed: InputSpec = [
      'COMFY_MATCHTYPE_V3',
      { template: { allowed_types: 'IMAGE' } },
    ]
    addNodeInput(
      node,
      transformInputSpecV1ToV2(malformed, { name: 'value', isOptional: false }),
    )

    expect(node.inputs.map((i) => i.name)).toEqual(['value'])
    expect(node.inputs[0].type).toBe('*')
    expect(console.warn).toHaveBeenCalledWith(
      expect.stringContaining('COMFY_MATCHTYPE_V3 spec for input "value"'),
      expect.anything(),
    )

    const source = testNode()
    source.addOutput('out', 'IMAGE')
    graph.add(source)
    source.connect(0, node, 0)

    expect(node.inputs[0].link).not.toBeNull()
  })
})
