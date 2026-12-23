import type { ComfyNodeDef as ComfyNodeDefV1 } from '@comfyorg/object-info-parser'
import { beforeEach, describe, expect, it } from 'vitest'

import { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import { useNodeDefStore } from '@/stores/nodeDefStore'

import { refusedWidgetCause } from './refusedWidgetCause'

function nodeDef(
  name: string,
  required: NonNullable<ComfyNodeDefV1['input']>['required'],
): ComfyNodeDefV1 {
  return {
    name,
    display_name: name,
    category: 'test',
    python_module: 'custom_nodes.test',
    description: '',
    input: { required },
    output: [],
    output_name: [],
    output_is_list: [],
    output_node: false,
  }
}

function sampler(): LGraphNode {
  const node = new LGraphNode('Sampler', 'Sampler')
  node.addWidget('number', 'seed', 1, () => {})
  node.addWidget('text', 'extension_preview', '', () => {})
  new LGraph().add(node)
  return node
}

beforeEach(() => {
  useNodeDefStore().updateNodeDefs([])
})

describe('the cause reported for a refused widget write', () => {
  it('names a declared input', () => {
    useNodeDefStore().addNodeDef(nodeDef('Sampler', { seed: ['INT', {}] }))

    expect(refusedWidgetCause(sampler(), 'seed')).toBe('declared_input')
  })

  it('names a live widget the definition does not declare', () => {
    useNodeDefStore().addNodeDef(nodeDef('Sampler', { seed: ['INT', {}] }))

    expect(refusedWidgetCause(sampler(), 'extension_preview')).toBe(
      'undeclared_widget',
    )
  })

  it('names a duplicate-suffixed widget name before looking at the node', () => {
    expect(refusedWidgetCause(undefined, 'control_after_generate#1')).toBe(
      'suffixed_name',
    )
  })

  it('names a frontend control widget before looking at the node', () => {
    expect(refusedWidgetCause(undefined, 'control_after_generate')).toBe(
      'control_widget',
    )
  })

  it('says when the node is not on the canvas', () => {
    expect(refusedWidgetCause(undefined, 'seed')).toBe('no_live_node')
  })

  it('says when the live node has no such widget', () => {
    useNodeDefStore().addNodeDef(nodeDef('Sampler', { seed: ['INT', {}] }))

    expect(refusedWidgetCause(sampler(), 'steps')).toBe('no_live_widget')
  })

  it('says when the node class has no definition', () => {
    expect(refusedWidgetCause(sampler(), 'seed')).toBe('no_node_def')
  })
})
