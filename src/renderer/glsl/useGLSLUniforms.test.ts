import { computed } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { promotedInputWidget } from '@/core/graph/subgraph/promotedInputWidget'
import { promoteValueWidgetViaSubgraphInput } from '@/core/graph/subgraph/promotionUtils'
import type { LGraph } from '@/lib/litegraph/src/litegraph'
import { LGraphNode } from '@/lib/litegraph/src/litegraph'
import {
  createTestRootGraph,
  createTestSubgraph,
  createTestSubgraphNode
} from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'
import type { GLSLShaderView } from '@/renderer/glsl/useGLSLUniforms'
import { toNumber, useGLSLUniforms } from '@/renderer/glsl/useGLSLUniforms'
import { app } from '@/scripts/app'
import { useWidgetValueStore } from '@/stores/widgetValueStore'
import { LGraphEventMode } from '@comfyorg/graph-model/globalEnums'
import { widgetId } from '@comfyorg/graph-model/widgetId'
import type { WidgetValue } from '@comfyorg/graph-model/widgetValue'

vi.mock(import('@/scripts/app'))
vi.mock(import('@/services/litegraphService'))

const rendererConfig = {
  maxInputs: 5,
  maxFloatUniforms: 20,
  maxIntUniforms: 20,
  maxBoolUniforms: 10,
  maxCurves: 4
}

function addNode(graph: LGraph, type: string): LGraphNode {
  const node = new LGraphNode(type)
  node.type = type
  graph.add(node)
  return node
}

function setWidget(node: LGraphNode, name: string, value: WidgetValue) {
  const graphId = node.graph?.rootGraph.id
  if (!graphId) throw new Error('node is not in a graph')
  useWidgetValueStore().registerWidget(widgetId(graphId, node.id, name), {
    type: 'number',
    value,
    options: {}
  })
}

function addPrimitiveFloat(graph: LGraph, value: number) {
  const primitive = addNode(graph, 'PrimitiveFloat')
  primitive.addOutput('FLOAT', 'FLOAT')
  setWidget(primitive, 'value', value)
  return primitive
}

function addShader(graph: LGraph, inputs: Record<string, string>) {
  const shader = addNode(graph, 'GLSLShader')
  for (const [name, type] of Object.entries(inputs)) shader.addInput(name, type)
  return shader
}

function uniformsOf(view: GLSLShaderView) {
  return useGLSLUniforms(
    computed(() => view),
    computed(() => rendererConfig)
  )
}

beforeEach(() => {
  app.canvas.graph = null
})

describe('useGLSLUniforms', () => {
  it('reads a Custom Combo index as the position of its choice among its options', () => {
    const graph = createTestRootGraph()
    const combo = addNode(graph, 'CustomCombo')
    combo.addOutput('STRING', 'STRING')
    combo.addOutput('INDEX', 'INT')
    setWidget(combo, 'choice', 'blur')
    setWidget(combo, 'option1', 'sharpen')
    setWidget(combo, 'option2', 'edge')
    setWidget(combo, 'option3', 'blur')
    const shader = addShader(graph, { 'ints.u_int0': 'INT' })
    combo.connect(1, shader, 0)

    const { intValues } = uniformsOf({
      node: shader,
      renderedNodeId: shader.id
    })

    expect(intValues.value).toEqual([2])
  })

  it('reads a uniform through a bypassed node and keeps later uniforms at their own index', () => {
    const graph = createTestRootGraph()
    const strength = addPrimitiveFloat(graph, 0.25)
    const bypassed = addNode(graph, 'FloatPassthrough')
    bypassed.addInput('x', 'FLOAT')
    bypassed.addOutput('x', 'FLOAT')
    bypassed.mode = LGraphEventMode.BYPASS
    const radius = addPrimitiveFloat(graph, 0.75)
    const shader = addShader(graph, {
      'floats.u_float0': 'FLOAT',
      'floats.u_float1': 'FLOAT'
    })
    strength.connect(0, bypassed, 0)
    bypassed.connect(0, shader, 0)
    radius.connect(0, shader, 1)

    const { floatValues } = uniformsOf({
      node: shader,
      renderedNodeId: shader.id
    })

    expect(floatValues.value).toEqual([0.25, 0.75])
  })

  it('reads a float from a legacy Primitive node with a control after generate widget', () => {
    const graph = createTestRootGraph()
    const primitive = addNode(graph, 'PrimitiveNode')
    primitive.isVirtualNode = true
    primitive.addOutput('FLOAT', 'FLOAT')
    setWidget(primitive, 'value', 0.25)
    useWidgetValueStore().registerWidget(
      widgetId(graph.id, primitive.id, 'control_after_generate'),
      { type: 'combo', value: 'fixed', options: {} }
    )
    const shader = addShader(graph, { 'floats.u_float0': 'FLOAT' })
    primitive.connect(0, shader, 0)

    const { floatValues } = uniformsOf({
      node: shader,
      renderedNodeId: shader.id
    })

    expect(floatValues.value).toEqual([0.25])
  })

  describe('inside a subgraph whose float is promoted to the host', () => {
    function promotedFloat() {
      const rootGraph = createTestRootGraph()
      const host = createTestSubgraphNode(createTestSubgraph({ rootGraph }))
      rootGraph.add(host)
      const primitive = new LGraphNode('PrimitiveFloat')
      primitive.type = 'PrimitiveFloat'
      host.subgraph.add(primitive)
      primitive.addOutput('FLOAT', 'FLOAT')
      const input = primitive.addInput('value', 'FLOAT')
      const widget = primitive.addWidget('number', 'value', 1, () => {})
      input.widget = { name: widget.name }
      expect(
        promoteValueWidgetViaSubgraphInput(host, primitive, widget).ok
      ).toBe(true)
      const shader = addShader(host.subgraph, { 'floats.u_float0': 'FLOAT' })
      primitive.connect(0, shader, 0)
      app.canvas.graph = rootGraph
      const { floatValues } = uniformsOf({
        node: shader,
        renderedNodeId: host.id
      })
      return { rootGraph, host, floatValues }
    }

    it('reads the value edited on the host', () => {
      const { host, floatValues } = promotedFloat()
      const hostWidgetId = host.inputs[0].widgetId
      if (!hostWidgetId) throw new Error('promotion left no host widget')

      useWidgetValueStore().setValue(hostWidgetId, 0.3)

      expect(floatValues.value).toEqual([0.3])
    })

    it('reads the value linked into the host input', () => {
      const { rootGraph, host, floatValues } = promotedFloat()
      const outer = addPrimitiveFloat(rootGraph, 0.9)

      outer.connect(0, host, 0)

      expect(floatValues.value).toEqual([0.9])
    })

    it('reads the value edited on the outermost host of a float computed in nested subgraphs', () => {
      const rootGraph = createTestRootGraph()
      const floatOutput = [{ name: 'FLOAT', type: 'FLOAT' }]
      const outerHost = createTestSubgraphNode(
        createTestSubgraph({ rootGraph, outputs: floatOutput })
      )
      rootGraph.add(outerHost)
      const innerHost = createTestSubgraphNode(
        createTestSubgraph({ rootGraph, outputs: floatOutput })
      )
      outerHost.subgraph.add(innerHost)
      const primitive = new LGraphNode('PrimitiveFloat')
      primitive.type = 'PrimitiveFloat'
      innerHost.subgraph.add(primitive)
      primitive.addOutput('FLOAT', 'FLOAT')
      const input = primitive.addInput('value', 'FLOAT')
      const widget = primitive.addWidget('number', 'value', 1, () => {})
      input.widget = { name: widget.name }
      expect(
        promoteValueWidgetViaSubgraphInput(innerHost, primitive, widget).ok
      ).toBe(true)
      const innerWidget = promotedInputWidget(innerHost.inputs[0])
      if (!innerWidget) throw new Error('promotion left no inner host widget')
      expect(
        promoteValueWidgetViaSubgraphInput(outerHost, innerHost, innerWidget).ok
      ).toBe(true)
      innerHost.subgraph.outputNode.slots[0].connect(
        primitive.outputs[0],
        primitive
      )
      outerHost.subgraph.outputNode.slots[0].connect(
        innerHost.outputs[0],
        innerHost
      )
      const shader = addShader(rootGraph, { 'floats.u_float0': 'FLOAT' })
      outerHost.connect(0, shader, 0)
      app.canvas.graph = rootGraph
      const outerWidgetId = outerHost.inputs[0].widgetId
      if (!outerWidgetId) throw new Error('promotion left no outer host widget')
      const { floatValues } = uniformsOf({
        node: shader,
        renderedNodeId: shader.id
      })

      useWidgetValueStore().setValue(outerWidgetId, 0.3)

      expect(floatValues.value).toEqual([0.3])
    })
  })
})

describe('toNumber', () => {
  it('coerces hex color strings via hexToInt', () => {
    expect(toNumber('#ff0000')).toBe(0xff0000)
  })

  it('coerces plain numeric values', () => {
    expect(toNumber(3.5)).toBe(3.5)
  })

  it('returns 0 for non-numeric strings', () => {
    expect(toNumber('abc')).toBe(0)
  })
})
