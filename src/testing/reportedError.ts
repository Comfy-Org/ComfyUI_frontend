import type { ReportErrorOptions } from '@comfyorg/telemetry/reportError'
import { expect } from 'vitest'

export function reportedError(
  error: unknown,
  options: Partial<
    Pick<
      ReportErrorOptions,
      'errorType' | 'surface' | 'tags' | 'context' | 'level'
    >
  >,
  { exact = false }: { exact?: boolean } = {},
) {
  const { errorType, surface, tags, context, level } = options
  const expectedTags = {
    ...tags,
    ...(errorType !== undefined ? { error_type: errorType } : {}),
    ...(surface !== undefined ? { surface } : {}),
  }
  const expectedOptions = {
    ...(errorType !== undefined || surface !== undefined || tags !== undefined
      ? {
          tags: exact ? expectedTags : expect.objectContaining(expectedTags),
        }
      : {}),
    ...(context !== undefined || exact ? { extra: context ?? {} } : {}),
    ...(level !== undefined ? { level } : {}),
  }
  return [
    error,
    exact ? expectedOptions : expect.objectContaining(expectedOptions),
  ] as const
}
