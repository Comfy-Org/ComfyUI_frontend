import {
  assert,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi
} from 'vitest'

import { LGraph, LGraphNode, LiteGraph } from '@/lib/litegraph/src/litegraph'

import { noteNodeExtension } from '@/extensions/core/noteNode'
import { createComfyApi } from '@/platform/nodeApi/v4/comfyApi'
import type { ComfyApiHost } from '@/platform/nodeApi/v4/comfyApi'
import { hostNodeDef } from '@/platform/nodeApi/v4/defs/__fixtures__/hostNodeTypes'
import { app } from '@/scripts/app'
import type {
  ComfyHandles,
  NodeDefBuilder,
  PackHandle
} from '@/platform/nodeApi/v4/types'
import { registerTestPack } from '@/platform/nodeApi/v4/__tests__/testPack'

vi.mock(import('@/scripts/app'))

const { widgetInputsExtension } = await import('@/extensions/core/widgetInputs')

class PackNote extends LGraphNode {
  static widgetsHoldUserContent = true
}

class WithAmount extends LGraphNode {
  constructor(title?: string) {
    super(title ?? 'WithAmount')
    this.addWidget('number', 'amount', 1, () => {})
  }
}

describe('saving widget values, declared per type', () => {
  let graph: LGraph
  let comfy: ComfyHandles
  let host: ComfyApiHost
  let packId: PackHandle

  beforeEach(async () => {
    await noteNodeExtension.registerCustomNodes?.(app)
    await widgetInputsExtension.registerCustomNodes?.(app)
    LiteGraph.registerNodeType('PackTest/Note', PackNote)
    graph = new LGraph()
    ;({ comfy, host } = createComfyApi({ getGraph: () => graph }))
    packId = registerTestPack({ comfy, host })
  })

  function announce(type: string, nodeClass?: typeof LGraphNode) {
    const registered = Object.hasOwn(LiteGraph.registered_node_types, type)
      ? LiteGraph.registered_node_types[type]
      : class extends LGraphNode {}
    const announced = nodeClass ?? registered
    host.nodeTypeHooks.beforeRegisterNodeDef(announced, hostNodeDef(type))
    LiteGraph.registerNodeType(type, announced)
  }

  function extend(type: string, apply: (builder: NodeDefBuilder) => void) {
    onTestFinished(comfy.defs.extend(packId, type, apply))
  }

  function added(type: string, target: LGraph = graph): LGraphNode {
    const node = LiteGraph.createNode(type)
    assert(node)
    target.add(node)
    return node
  }

  function refusalOf(type: string, apply: (builder: NodeDefBuilder) => void) {
    const refused: unknown[] = []
    extend(type, (builder) => {
      try {
        apply(builder)
      } catch (error) {
        refused.push(error)
      }
    })
    return String(refused[0])
  }

  it.for(['Note', 'MarkdownNote', 'PrimitiveNode', 'PackTest/Note'])(
    'refuses to stop saving them for a %s, whose type says its widget values are the user’s content',
    (type) => {
      announce(type)

      const refusal = refusalOf(type, (builder) =>
        builder.setSerializeWidgets(false)
      )
      extend(type, (builder) => builder.setSerializeWidgets(true))

      expect(refusal).toMatch(
        /setSerializeWidgets needs a type whose widget values are not the user’s content/
      )
      expect(added(type).serialize_widgets).toBe(true)
    }
  )

  it('sets each node of the type as it joins a graph, the last extension winning', () => {
    announce('PackTest/Plain')
    extend('PackTest/Plain', (builder) => builder.setSerializeWidgets(true))
    const first = added('PackTest/Plain')
    extend('PackTest/Plain', (builder) => builder.setSerializeWidgets(false))

    const second = added('PackTest/Plain')

    expect(first.serialize_widgets).toBe(true)
    expect(second.serialize_widgets).toBe(false)
  })

  it('makes a node save its widget values, and a loaded node save them again', () => {
    announce('PackTest/WithAmount', WithAmount)
    extend('PackTest/WithAmount', (builder) =>
      builder.setSerializeWidgets(true)
    )
    const node = added('PackTest/WithAmount')
    node.widgets![0].value = 7

    const loaded = new LGraph()
    loaded.configure(graph.serialize())
    const [restored] = loaded.nodes

    expect(node.serialize().widgets_values).toEqual([7])
    expect(restored.serialize().widgets_values).toEqual([7])
  })

  it('refuses a value that is not a boolean', () => {
    announce('PackTest/Plain')

    expect(
      refusalOf('PackTest/Plain', (builder) =>
        Reflect.apply(builder.setSerializeWidgets, builder, ['yes'])
      )
    ).toMatch(/setSerializeWidgets needs a boolean/)
  })

  it('leaves the node handle no setter for it', () => {
    announce('PackTest/Plain')
    const node = added('PackTest/Plain')

    expect(comfy.graph.node(String(node.id))).not.toHaveProperty(
      'setSerializeWidgets'
    )
  })
})
