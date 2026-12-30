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
) {
  const { errorType, surface, tags, context, level } = options
  return [
    error,
    expect.objectContaining({
      ...(errorType !== undefined || surface !== undefined || tags !== undefined
        ? {
            tags: expect.objectContaining({
              ...tags,
              ...(errorType !== undefined ? { error_type: errorType } : {}),
              ...(surface !== undefined ? { surface } : {}),
            }),
          }
        : {}),
      ...(context !== undefined ? { extra: context } : {}),
      ...(level !== undefined ? { level } : {}),
    }),
  ] as const
}
