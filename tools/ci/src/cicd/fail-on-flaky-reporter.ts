import type { Reporter, TestCase } from 'vitest/node'

/** Fails the run when a per-case `retry` option rescues a failed attempt. */
export default class FailOnFlakyReporter implements Reporter {
  onTestCaseResult(testCase: TestCase) {
    if (!testCase.diagnostic()?.flaky) return
    process.stdout.write(`::error::Flaky test: ${testCase.fullName}\n`)
    process.exitCode = 1
  }
}
