export const ASSERTION_FAILURE_PREFIX = '[Assertion failed]: '

type AssertReporter = (
  message: string,
  context?: Record<string, unknown>,
) => void

let reporter: AssertReporter | null = null
let reporterForwardsToRum = false

export function setAssertReporter(
  fn: AssertReporter | null,
  options: { forwardsToRum?: boolean } = {},
): void {
  reporter = fn
  reporterForwardsToRum = fn !== null && options.forwardsToRum === true
}

export function hasRumAssertReporter(): boolean {
  return reporterForwardsToRum
}

export function assert(
  condition: unknown,
  message: string,
  context?: Record<string, unknown>,
): asserts condition {
  if (condition) return

  const formatted = `${ASSERTION_FAILURE_PREFIX}${message}`
  console.error(formatted)

  if (import.meta.env.DEV) {
    throw new Error(formatted)
  }

  try {
    reporter?.(formatted, context)
  } catch (error) {
    console.error('[Assertion reporter failed]', error)
  }
}
