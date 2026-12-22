import { transformInputSpecV1ToV2 } from '@comfyorg/object-info-parser/migration'
import { describe, expect, test } from 'vitest'

import { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import { useLitegraphService } from '@/services/litegraphService'

function createSwitch(graph: LGraph) {
  const { addNodeInput } = useLitegraphService()
  const node = new LGraphNode('switch')
  ;(node.constructor as { nodeData: unknown }).nodeData = {
    name: 'ComfySwitchAny',
    output_matchtypes: ['a'],
  }
  node.addOutput('out', '*')
  graph.add(node)
  for (const name of ['on_true', 'on_false'])
    addNodeInput(
      node,
      transformInputSpecV1ToV2(
        [
          'COMFY_MATCHTYPE_V3',
          { template: { allowed_types: '*', template_id: 'a' } },
        ],
        { name, isOptional: false },
      ),
    )
  return node
}

function createSource(graph: LGraph, type: string) {
  const node = new LGraphNode('source')
  node.addOutput('out', type)
  graph.add(node)
  return node
}

// A saved or agent-applied graph can hold two links of different types in one
// MatchType group (an INT and a FLOAT on one switch): on load the inputs are
// still wildcards, so litegraph accepts both. Resolving that group must not
// throw and must not half-update the node.
describe('MatchType group whose links disagree', () => {
  function conflictingSwitch() {
    const graph = new LGraph()
    const node = createSwitch(graph)
    const int = createSource(graph, 'INT')
    const float = createSource(graph, 'FLOAT')
    int.connect(0, node, 0)
    // As on load, before the group's types are resolved.
    node.inputs[1].type = '*'
    expect(() => float.connect(0, node, 1)).not.toThrow()
    return { graph, node }
  }

  test('keeps both links and does not half-update input or output types', () => {
    const { node } = conflictingSwitch()

    expect(node.inputs.every((input) => input.link != null)).toBe(true)
    expect(node.inputs.map((input) => input.type)).toEqual(['*', '*'])
    expect(node.outputs[0].type).toBe('INT')
  })

  test('resolves normally once the conflicting link is replaced', () => {
    const { graph, node } = conflictingSwitch()

    createSource(graph, 'INT').connect(0, node, 1)

    expect(node.inputs.map((input) => input.type)).toEqual(['INT', 'INT'])
    expect(node.outputs[0].type).toBe('INT')
  })
})
