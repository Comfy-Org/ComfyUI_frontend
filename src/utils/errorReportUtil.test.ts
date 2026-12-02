import { describe, expect, it } from 'vitest'

import type { ISerialisedGraph } from '@/lib/litegraph/src/litegraph'
import type { SystemStats } from '@comfyorg/api-client/types'

import type { ErrorReportData } from './errorReportUtil'
import { generateErrorReport } from './errorReportUtil'

const baseSystemStats: SystemStats = {
  system: {
    os: 'linux',
    comfyui_version: '1.0.0',
    python_version: '3.11',
    pytorch_version: '2.0',
    embedded_python: false,
    argv: ['main.py'],
    ram_total: 0,
    ram_free: 0
  },
  devices: []
}

const baseWorkflow = { nodes: [], links: [] } as unknown as ISerialisedGraph

function buildError(serverLogs: unknown): ErrorReportData {
  return {
    exceptionType: 'RuntimeError',
    exceptionMessage: 'boom',
    systemStats: baseSystemStats,
    serverLogs,
    workflow: baseWorkflow
  }
}

describe('generateErrorReport', () => {
  it('embeds string serverLogs verbatim', () => {
    const report = generateErrorReport(buildError('line one\nline two'))

    expect(report).toContain('line one\nline two')
    expect(report).not.toContain('[object Object]')
  })

  it('stringifies object serverLogs instead of rendering [object Object]', () => {
    const report = generateErrorReport(
      buildError({ entries: [{ msg: 'hello' }] })
    )

    expect(report).not.toContain('[object Object]')
    expect(report).toContain('"entries"')
    expect(report).toContain('"msg": "hello"')
  })
})

describe('report source safety', () => {
  it('redacts nested credentials before rendering structured logs', () => {
    const report = generateErrorReport(
      buildError({
        entries: [{ apiKey: 'private-value', msg: 'runtime limit' }]
      })
    )

    expect(report).toContain('runtime limit')
    expect(report).toContain('[redacted by the debug report]')
    expect(report).not.toContain('private-value')
  })

  it('keeps log fences intact and truncates at a character boundary', () => {
    const report = generateErrorReport(
      buildError('🙂' + 'a'.repeat(39999) + '\n`````')
    )
    const splitPairReport = generateErrorReport(
      buildError('🙂' + 'a'.repeat(39999))
    )

    expect(report).toContain('``````text\n')
    expect(report).toContain('\n`````\n``````\n')
    expect(splitPairReport).toContain('…(2 earlier characters trimmed)…')
    expect(splitPairReport).toContain('trimmed)…\naaaa')
  })

  it('keeps logs and the error when workflow serialization fails', () => {
    const error = buildError('runtime limit')
    Object.defineProperty(error, 'workflow', {
      get() {
        throw new Error('unavailable workflow')
      }
    })

    const report = generateErrorReport(error)

    expect(report).toContain('runtime limit')
    expect(report).toContain('RuntimeError')
    expect(report).toContain('_Source unavailable._')
  })
})
