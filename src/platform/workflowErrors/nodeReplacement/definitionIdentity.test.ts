import type { ComfyNodeDef as ComfyNodeDefV1 } from '@comfyorg/object-info-parser'
import { cloneDeep } from 'es-toolkit'
import { describe, expect, it } from 'vitest'

import { ComfyNodeDefImpl } from '@/core/graph/nodeDef/ComfyNodeDefImpl'
import { LiteGraph } from '@/lib/litegraph/src/litegraph'
import { useLitegraphService } from '@/services/litegraphService'
import { useNodeDefStore } from '@/stores/nodeDefStore'

function sliderDef(max: number): ComfyNodeDefV1 {
  return {
    name: 'mxSlider',
    display_name: 'mxSlider',
    category: 'testing',
    python_module: 'custom_nodes.ComfyUI-mxToolkit',
    description: '',
    input: { required: { Xi: ['INT', { default: 0, max }] } },
    output: ['INT'],
    output_is_list: [false],
    output_name: ['INT'],
    output_node: false
  }
}

function comparedFields({
  input,
  output,
  output_is_list,
  output_name,
  inputs,
  outputs
}: ComfyNodeDefImpl) {
  return cloneDeep({
    input,
    output,
    output_is_list,
    output_name,
    inputs,
    outputs
  })
}

function registeredSliderDef() {
  const definition = LiteGraph.registered_node_types.mxSlider.nodeData
  if (!(definition instanceof ComfyNodeDefImpl))
    throw new Error('mxSlider was registered without a definition')
  return definition
}

describe('the node definitions a pack swap compares', () => {
  it('are replaced by new objects when the definitions reload, and the old ones keep their fields', () => {
    const store = useNodeDefStore()
    store.updateNodeDefs([sliderDef(1)])
    const loaded = store.getNodeDefByName('mxSlider')!
    const fieldsWhenLoaded = comparedFields(loaded)

    store.updateNodeDefs([sliderDef(5)])

    expect(store.getNodeDefByName('mxSlider')).not.toBe(loaded)
    expect(comparedFields(loaded)).toEqual(fieldsWhenLoaded)
  })

  it('are replaced by new objects when a node type registers again, and the old ones keep their fields', async () => {
    await useLitegraphService().registerNodeDef('mxSlider', sliderDef(1))
    const registered = registeredSliderDef()
    const fieldsWhenRegistered = comparedFields(registered)

    await useLitegraphService().registerNodeDef('mxSlider', sliderDef(5))

    expect(registeredSliderDef()).not.toBe(registered)
    expect(comparedFields(registered)).toEqual(fieldsWhenRegistered)
  })

  it('stay as they were when the V1 object they came from gets a new field value', async () => {
    const nodeDefV1 = sliderDef(1)
    await useLitegraphService().registerNodeDef('mxSlider', nodeDefV1)
    const fieldsWhenRegistered = comparedFields(registeredSliderDef())

    nodeDefV1.output_name = ['layer_weights']

    expect(comparedFields(registeredSliderDef())).toEqual(fieldsWhenRegistered)
  })
})
