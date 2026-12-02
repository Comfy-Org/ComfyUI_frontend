import { describe, expect, it } from 'vitest'

import { REDACTED } from '@/platform/telemetry/redact'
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
    const logs = 'Listening on http://127.0.0.1:8188\nruntime limit exceeded'
    const report = generateErrorReport(buildError(logs))

    expect(report).toContain(logs)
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
  it('redacts credentials from structured logs, workflow and arguments', () => {
    const report = generateErrorReport({
      ...buildError({
        entries: [{ apiKey: 'private-log', msg: 'runtime limit' }]
      }),
      workflow: {
        ...baseWorkflow,
        extra: { apiKey: 'private-workflow', note: 'workflow note' }
      },
      systemStats: {
        ...baseSystemStats,
        system: {
          ...baseSystemStats.system,
          argv: ['main.py', '--api-token', 'private-argv', '--cpu']
        }
      }
    })

    expect(report).toContain('runtime limit')
    expect(report).toContain('workflow note')
    expect(report).toContain('--cpu')
    expect(report).toContain(REDACTED)
    expect(report).not.toMatch(/private-(log|workflow|argv)/)
  })

  it('keeps diagnostic text around redacted URLs and paths', () => {
    const report = generateErrorReport({
      ...buildError(''),
      exceptionMessage:
        'Failed to download https://example.org/model?token=private-query in load_model',
      traceback:
        'File "/home/private-user/Comfy UI/main.py", line 8, in load_model\n    RuntimeError: password=private-password'
    })

    expect(report).toContain(`Failed to download ${REDACTED} in load_model`)
    expect(report).toContain(`File "${REDACTED}", line 8, in load_model`)
    expect(report).toContain(`RuntimeError: password=${REDACTED}`)
    expect(report).not.toMatch(/private-(query|user|password)/)
  })

  it('redacts unquoted paths with spaces and URL assignments once', () => {
    const report = generateErrorReport({
      ...buildError(''),
      exceptionMessage: 'Download failed: token=https://example.org/private',
      traceback:
        '/home/private-user/Comfy UI/private-model.safetensors: load failed'
    })

    expect(report).toContain(`Download failed: token=${REDACTED}\n`)
    expect(report).toContain(`${REDACTED}: load failed`)
    expect(report).not.toContain('private-model')
  })

  it('redacts complete authorization credentials and escaped quoted values', () => {
    const report = generateErrorReport({
      ...buildError(''),
      exceptionMessage:
        'Authorization: Basic ZGVtbzpwYXNz; Authorization: Bearer private-bearer',
      traceback: String.raw`token="private\" value"`
    })

    expect(report).toContain(
      `Authorization: ${REDACTED}; Authorization: ${REDACTED}`
    )
    expect(report).toContain(`token="${REDACTED}"`)
    expect(report).not.toMatch(/ZGVtbzpwYXNz|private/)
  })

  it('redacts an unterminated quoted value with many escapes promptly', () => {
    const start = performance.now()
    const report = generateErrorReport({
      ...buildError(''),
      exceptionMessage: 'token="' + '\\'.repeat(10_000)
    })

    expect(performance.now() - start).toBeLessThan(1000)
    expect(report).toContain(`token=${REDACTED}`)
    expect(report).not.toContain('\\')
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
