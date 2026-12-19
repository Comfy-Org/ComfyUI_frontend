export function toError(value: unknown): Error {
  if (value instanceof Error) return value
  if (typeof value === 'string') return new Error(value)
  if (value === undefined) return new Error('undefined')
  try {
    const serialised = JSON.stringify(value)
    return new Error(serialised)
  } catch {
    return new Error(String(value))
  }
}

export function getErrorMessage(value: unknown): string | undefined {
  if (value instanceof Error) return value.message
  if (typeof value === 'string') return value
  if (
    typeof value === 'object' &&
    value !== null &&
    'message' in value &&
    typeof value.message === 'string'
  ) {
    return value.message
  }
  return undefined
}
