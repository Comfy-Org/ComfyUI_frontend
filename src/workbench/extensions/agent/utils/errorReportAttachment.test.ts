import { describe, expect, it, vi } from 'vitest'

import type { AgentErrorContext } from '@/platform/workflowErrors/agentErrorContext'

import {
  MAX_REPORT_BYTES,
  buildErrorReportFile,
  errorReportFileName,
  produceErrorReport,
} from './errorReportAttachment'

function context(label: string): AgentErrorContext {
  return { scope: 'card', count: 1, problems: [], label, severity: 'error' }
}

describe('errorReportFileName', () => {
  it('names the file after the error so the chip is recognisable', () => {
    expect(errorReportFileName(context('KSampler failed'))).toBe(
      'ksampler-failed-report.md',
    )
  })

  it('keeps a filesystem-safe name for punctuation and unicode labels', () => {
    expect(errorReportFileName(context('Node #3: "boom"/retry'))).toBe(
      'node-3-boom-retry-report.md',
    )
  })

  it('falls back rather than producing a nameless file', () => {
    expect(errorReportFileName(context('!!!'))).toBe('error-report.md')
  })
})

describe('buildErrorReportFile', () => {
  it('produces a readable markdown file the agent can open', async () => {
    const file = buildErrorReportFile('# Report\nboom', context('KSampler'))

    expect(file).toBeDefined()
    expect(file!.name.endsWith('.md')).toBe(true)
    expect(file!.type).toBe('text/markdown')
    expect(await file!.text()).toBe('# Report\nboom')
  })

  it('returns nothing for an empty or whitespace report', () => {
    expect(buildErrorReportFile('', context('x'))).toBeUndefined()
    expect(buildErrorReportFile('   \n  ', context('x'))).toBeUndefined()
  })

  it('refuses a pathological report instead of attaching it', () => {
    const huge = 'x'.repeat(MAX_REPORT_BYTES + 1)
    expect(buildErrorReportFile(huge, context('x'))).toBeUndefined()
  })

  it('measures the limit in UTF-8 bytes, not characters', () => {
    const multibyte = '\u20ac'.repeat(800_000)
    expect(buildErrorReportFile(multibyte, context('x'))).toBeUndefined()
  })

  it('accepts a report right at the limit', () => {
    const atLimit = 'x'.repeat(MAX_REPORT_BYTES)
    expect(buildErrorReportFile(atLimit, context('x'))).toBeDefined()
  })
})

describe('produceErrorReport', () => {
  it('returns the report the producer resolves', async () => {
    await expect(
      produceErrorReport(
        async () => ({ status: 'ready', text: '# Report' }),
        1000,
      ),
    ).resolves.toEqual({
      status: 'ready',
      report: { status: 'ready', text: '# Report' },
    })
  })

  it('gives up when the producer never settles, so the caller can report it', async () => {
    vi.useFakeTimers()
    const pending = produceErrorReport(() => new Promise(() => {}), 1000)

    await vi.advanceTimersByTimeAsync(1000)

    await expect(pending).resolves.toEqual({ status: 'timed_out' })
  })
})
