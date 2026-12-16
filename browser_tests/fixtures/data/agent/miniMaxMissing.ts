import objects from '@e2e/assets/agent/minimax-object.json' with { type: 'json' }
import positional from '@e2e/assets/agent/minimax-array.json' with { type: 'json' }
import type { WorkflowJSON } from '@comfyorg/comfy-multi-player'
import type { ComfyNodeDef } from '@comfyorg/object-info-parser'

export const workflowId = 'a7476100-0000-4000-8000-000000000001'
const context = 'MiniMaxH3MotionContext'
const trim = 'MiniMaxH3MotionContextTrim'
export const note = 'UnrelatedNote'
export const values = [
  { type: context, key: 'motion', value: 'pan left' },
  { type: trim, key: 'segment', value: 'last four frames' }
]
function definition(name: string, key: string): ComfyNodeDef {
  return {
    name,
    display_name: name,
    category: 'testing',
    description: '',
    python_module: 'testing',
    output_node: false,
    output: [],
    output_name: [],
    output_is_list: [],
    input: { required: { [key]: ['STRING', { default: 'unset' }] } }
  }
}
export const base = { [note]: definition(note, 'memo') }
export const restored = {
  ...base,
  [context]: definition(context, 'motion'),
  [trim]: definition(trim, 'segment')
}

export const pairedDefinitions = {
  ...base,
  [context]: {
    ...definition(context, 'a'),
    input: {
      required: {
        a: ['INT', { default: 0, min: 0, max: 100, display: 'slider' }],
        b: ['INT', { default: 0, min: 0, max: 100, display: 'slider' }]
      }
    },
    input_order: { required: ['a', 'b'] }
  } satisfies ComfyNodeDef
}
export const scenarios = [
  { shape: 'object', attached: true, missing: true },
  { shape: 'object', attached: false, missing: true },
  { shape: 'object', attached: true, missing: false },
  ...(['array', 'named'] as const).flatMap((shape) =>
    [true, false].map((attached) => ({ shape, attached, missing: true }))
  )
] as const
export function workflow(shape: string): WorkflowJSON {
  const seed = structuredClone(
    shape === 'object' ? objects : positional
  ) as WorkflowJSON
  if (shape === 'named')
    Object.assign(seed.nodes[0], { widgets_values_named: { a: 17, b: 42 } })
  return seed
}
