import type { NodeError } from '@comfyorg/api-client/types'

interface PromptNode {
  class_type: string
  inputs: Record<string, unknown>
}
export type Prompt = Record<string, PromptNode>

export interface NodeInfo {
  input: {
    required?: Record<string, unknown[]>
    optional?: Record<string, unknown[]>
  }
  output_node: boolean
}
type ObjectInfo = Record<string, NodeInfo>

function isLink(value: unknown): value is [string, number] {
  return Array.isArray(value) && value.length === 2
}

function comboOptions([type, options]: unknown[]): unknown[] | null {
  if (Array.isArray(type)) return type
  if (type !== 'COMBO') return null
  return (options as { options?: unknown[] } | undefined)?.options ?? null
}

/** The nodes a node needs, itself last: the order ComfyUI runs them in. */
export function runOrder(prompt: Prompt, info: ObjectInfo): string[] {
  const order: string[] = []
  const visit = (id: string) => {
    if (order.includes(id) || !(id in prompt)) return
    for (const value of Object.values(prompt[id].inputs))
      if (isLink(value)) visit(value[0])
    order.push(id)
  }
  for (const id of outputNodes(prompt, info)) visit(id)
  return order
}

export function outputNodes(prompt: Prompt, info: ObjectInfo): string[] {
  return Object.keys(prompt).filter(
    (id) => info[prompt[id].class_type]?.output_node,
  )
}

/** The two checks ComfyUI makes that this story needs, with its wording. */
export function validatePrompt(
  prompt: Prompt,
  info: ObjectInfo,
): Record<string, NodeError> {
  const nodeErrors: Record<string, NodeError> = {}
  const outputs = outputNodes(prompt, info)
  for (const id of runOrder(prompt, info)) {
    const { class_type, inputs } = prompt[id]
    const errors: NodeError['errors'] = []
    for (const [name, spec] of Object.entries(
      info[class_type]?.input.required ?? {},
    )) {
      const value = inputs[name]
      const options = comboOptions(spec)
      if (value === undefined) {
        errors.push({
          type: 'required_input_missing',
          message: 'Required input is missing',
          details: name,
          extra_info: { input_name: name },
        })
      } else if (options && !isLink(value) && !options.includes(value)) {
        errors.push({
          type: 'value_not_in_list',
          message: 'Value not in list',
          details: `${name}: '${value}' not in ${JSON.stringify(options)}`,
          extra_info: {
            input_name: name,
            input_config: spec,
            received_value: value as never,
          },
        })
      }
    }
    if (errors.length > 0)
      nodeErrors[id] = { class_type, dependent_outputs: outputs, errors }
  }
  return nodeErrors
}
