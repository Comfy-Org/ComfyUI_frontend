import { onTestFinished } from 'vitest'

import { ComfyNodeDefImpl } from '@/core/graph/nodeDef/ComfyNodeDefImpl'
import type { LGraph } from '@/lib/litegraph/src/litegraph'
import { LGraphNode, LiteGraph } from '@/lib/litegraph/src/litegraph'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useNodeReplacementStore } from '@/platform/workflowErrors/nodeReplacement/nodeReplacementStore'
import type { NodeReplacement } from '@/platform/workflowErrors/nodeReplacement/types'
import { useNodeDefStore } from '@/stores/nodeDefStore'

export const COMPATIBLE_SLIDER: NodeReplacement = {
  new_node_id: 'mxSlider (Compat)',
  old_node_id: 'mxSlider',
  old_widget_ids: null,
  input_mapping: null,
  output_mapping: null,
  old_pack: 'comfyui-mxtoolkit',
  kind: 'compatibility'
}

/**
 * Registers a node type for this test. Its definition has one FLOAT input and
 * output; its nodes build only the output.
 */
export function registerFloatNode(name: string, python_module: string) {
  class FloatNode extends LGraphNode {
    static override nodeData = new ComfyNodeDefImpl({
      name,
      display_name: name,
      description: '',
      category: 'utils',
      python_module,
      input: { required: { value: ['FLOAT', {}] } },
      output: ['FLOAT'],
      output_is_list: [false],
      output_name: ['FLOAT'],
      output_node: false
    })
    constructor() {
      super(name, name)
      this.addOutput('FLOAT', 'FLOAT')
    }
  }
  LiteGraph.registered_node_types[name] = FloatNode
  useNodeDefStore().addNodeDef(FloatNode.nodeData)
  onTestFinished(() => {
    delete LiteGraph.registered_node_types[name]
  })
  return FloatNode
}

/** Registers mxSlider and its stand-in; returns the original's class. */
export function registerCompatibleSlider() {
  registerFloatNode('mxSlider (Compat)', 'custom_nodes.ComfyCompatibilityNodes')
  return registerFloatNode('mxSlider', 'custom_nodes.ComfyUI-mxToolkit')
}

/** Turns on Nodes 2.0, replacement suggestions and the Issues tab. */
export function enableCompatibilitySettings() {
  const settings = useSettingStore().settingValues
  settings['Comfy.NodeReplacement.Enabled'] = true
  settings['Comfy.VueNodes.Enabled'] = true
  settings['Comfy.RightSidePanel.ShowErrorsTab'] = true
}

/**
 * Turns on the compatibility settings and lists mxSlider's stand-in as
 * loaded.
 */
export function enableCompatibleSliders() {
  enableCompatibilitySettings()
  useNodeReplacementStore().replacements = { mxSlider: [COMPATIBLE_SLIDER] }
  useNodeReplacementStore().isLoaded = true
}

/**
 * Enables compatible sliders and adds an mxSlider to the graph; returns its
 * class.
 */
export function addCompatibleSlider(graph: LGraph) {
  enableCompatibleSliders()
  const Slider = registerCompatibleSlider()
  graph.add(new Slider())
  return Slider
}
