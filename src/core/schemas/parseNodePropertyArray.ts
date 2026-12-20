import type { z } from 'zod'
import { fromZodError } from 'zod-validation-error'

import type { NodeProperty } from '@comfyorg/graph-model/nodeProperty'

export function parseNodePropertyArray<T>(
  property: NodeProperty | undefined,
  schema: z.ZodType<T[]>,
  contextName: string,
): T[] {
  if (property === undefined) return []

  let parsed: unknown
  try {
    parsed = typeof property === 'string' ? JSON.parse(property) : property
  } catch (e) {
    console.warn(`Failed to parse ${contextName}:`, e)
    return []
  }

  const result = schema.safeParse(parsed)
  if (result.success) return result.data

  const error = fromZodError(result.error)
  console.warn(`Invalid assignment for ${contextName}:\n${error}`)
  return []
}
