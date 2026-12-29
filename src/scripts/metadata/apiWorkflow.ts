import type { ComfyApiWorkflow } from '@comfyorg/graph-model/workflowSchema'
import { isObject } from 'es-toolkit/compat'

/** Whether the data is an API-format prompt that `app.loadApiJson` can load. */
export function isApiWorkflow(data: unknown): data is ComfyApiWorkflow {
  if (!isObject(data) || Array.isArray(data)) return false
  if (Object.keys(data).length === 0) return false

  return Object.values(data).every((node) => {
    if (!node || typeof node !== 'object' || Array.isArray(node)) return false

    const { class_type: classType, inputs } = node as Record<string, unknown>
    const inputsIsRecord = isObject(inputs) && !Array.isArray(inputs)
    return typeof classType === 'string' && inputsIsRecord
  })
}
