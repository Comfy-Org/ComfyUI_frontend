import type { WorkflowJSON } from '@comfyorg/comfy-multi-player'
import type { ComfyNodeDef } from '@comfyorg/object-info-parser'
import positional from '@e2e/assets/agent/minimax-array.json' with { type: 'json' }
import objects from '@e2e/assets/agent/minimax-object.json' with { type: 'json' }

export const workflowId = 'a7476100-0000-4000-8000-000000000001'
const context = 'MiniMaxH3MotionContext'
const trim = 'MiniMaxH3MotionContextTrim'
export const note = 'UnrelatedNote'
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
    input: { required: { [key]: ['STRING', { default: 'unset' }] } },
  }
}
export const base = { [note]: definition(note, 'memo') }
const restored = {
  ...base,
  [context]: definition(context, 'motion'),
  [trim]: definition(trim, 'segment'),
}

export const pairedDefinitions = {
  ...base,
  [context]: {
    ...definition(context, 'a'),
    input: {
      required: {
        a: ['INT', { default: 0, min: 0, max: 100, display: 'slider' }],
        b: ['INT', { default: 0, min: 0, max: 100, display: 'slider' }],
      },
    },
    input_order: { required: ['a', 'b'] },
  } satisfies ComfyNodeDef,
}
const objectControls = { motion: ['pan left'], segment: ['last four frames'] }
const pairedControls = { a: ['17'], b: ['42'] }
const missingObject = {
  shape: 'object',
  initial: base,
  definitions: restored,
  before: { motion: [], segment: [] },
  after: objectControls,
  expected: [{ motion: 'pan left' }, { segment: 'last four frames' }],
} as const
const missingArray = {
  shape: 'array',
  initial: base,
  definitions: pairedDefinitions,
  before: { a: [], b: [] },
  after: pairedControls,
  expected: [[17, 42], false],
} as const
export const scenarios = [
  { ...missingObject, attached: true },
  { ...missingObject, attached: false },
  {
    ...missingObject,
    initial: restored,
    before: objectControls,
    attached: true,
  },
  { ...missingArray, attached: true },
  { ...missingArray, attached: false },
  {
    ...missingArray,
    shape: 'named',
    expected: [[17, 42], { a: 17, b: 42 }],
    attached: true,
  },
  {
    ...missingArray,
    shape: 'named',
    expected: [[17, 42], { a: 17, b: 42 }],
    attached: false,
  },
] as const
export const objectTypes = [context, trim]
export function workflow(shape: string): WorkflowJSON {
  const seed = structuredClone(
    shape === 'object' ? objects : positional,
  ) as WorkflowJSON
  if (shape === 'named')
    Object.assign(seed.nodes[0], { widgets_values_named: { a: 17, b: 42 } })
  return seed
}
