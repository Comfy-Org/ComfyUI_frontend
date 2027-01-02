import { spawnSync } from 'node:child_process'

import type { SystemStats } from '@comfyorg/api-client/types'
import { reportError } from '@comfyorg/telemetry/reportError'
import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it, vi } from 'vitest'

import type { ISerialisedGraph } from '@/lib/litegraph/src/litegraph'
import {
  REDACTED,
  sanitizeDiagnosticText,
  sanitizeSecrets,
} from '@/platform/telemetry/redact'

import type { ErrorReportData } from './errorReportUtil'
import { generateErrorReport } from './errorReportUtil'

vi.mock(import('@comfyorg/telemetry/reportError'))

const baseSystemStats: SystemStats = {
  system: {
    os: 'linux',
    comfyui_version: '1.0.0',
    python_version: '3.11',
    pytorch_version: '2.0',
    embedded_python: false,
    argv: ['main.py'],
    ram_total: 0,
    ram_free: 0,
  },
  devices: [],
}

const baseWorkflow = fromPartial<ISerialisedGraph>({
  nodes: [],
  links: [],
})

function buildError(serverLogs: unknown): ErrorReportData {
  return {
    exceptionType: 'RuntimeError',
    exceptionMessage: 'boom',
    systemStats: baseSystemStats,
    serverLogs,
    workflow: baseWorkflow,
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
      buildError({ entries: [{ msg: 'hello' }] }),
    )

    expect(report).not.toContain('[object Object]')
    expect(report).toContain('"entries"')
    expect(report).toContain('"msg": "hello"')
  })
})

describe('report source safety', () => {
  it('keeps the resolved runtime explanation when diagnostic sources are missing', () => {
    const report = generateErrorReport({
      ...buildError(''),
      displayMessage:
        'The run exceeded the maximum runtime for your plan. token=private-value',
      systemStats: null,
      workflow: null,
      traceback: 'RuntimeError: stopped',
    })

    expect(report).toContain(
      `**Explanation:** The run exceeded the maximum runtime for your plan. token=${REDACTED}`,
    )
    expect(report).toContain('**Exception Message:** boom\n')
    expect(report).not.toContain('private-value')
    expect(report).toContain('RuntimeError: stopped')
    expect(report).toContain('## System Information\n_Source unavailable._')
    expect(report).toContain('## Devices\n_Source unavailable._')
    expect(report).toContain('_Source unavailable._\n\n## Additional Context')
  })

  it('redacts credentials from structured logs, workflow and arguments', () => {
    const report = generateErrorReport({
      ...buildError({
        entries: [{ apiKey: 'private-log', msg: 'runtime limit' }],
      }),
      workflow: {
        ...baseWorkflow,
        extra: { apiKey: 'private-workflow', note: 'workflow note' },
      },
      systemStats: {
        ...baseSystemStats,
        system: {
          ...baseSystemStats.system,
          argv: ['main.py', '--api-token', 'private-argv', '--cpu'],
        },
      },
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
        'File "/home/private-user/Comfy UI/main.py", line 8, in load_model\n    RuntimeError: password=private-password',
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
        '/home/private-user/Comfy UI/private-model.safetensors: load failed',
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
      traceback: String.raw`token="private\" value"`,
    })

    expect(report).toContain(
      `Authorization: ${REDACTED}; Authorization: ${REDACTED}`,
    )
    expect(report).toContain(`token="${REDACTED}"`)
    expect(report).not.toMatch(/ZGVtbzpwYXNz|private/)
  })

  it('redacts authentication credentials embedded in diagnostic prose', () => {
    const report = generateErrorReport({
      ...buildError(''),
      exceptionMessage:
        'Request failed with Bearer abcd.efgh-ijkl; retry later',
      traceback: 'RuntimeError: Basic ZGVtbzpwYXNz was rejected',
    })

    expect(report).toContain(`Request failed with ${REDACTED}; retry later`)
    expect(report).toContain(`RuntimeError: ${REDACTED} was rejected`)
    expect(report).not.toMatch(/abcd|ZGVtbzpwYXNz/)
  })

  it.for([
    [`password=example'credential failure`, `password=${REDACTED} failure`],
    [`password=example"credential failure`, `password=${REDACTED} failure`],
    [`password="example credential`, `password="${REDACTED}"`],
    [`password='example credential`, `password='${REDACTED}'`],
    [`token=${REDACTED} failure`, `token=${REDACTED} failure`],
    [`token="${REDACTED}" failure`, `token="${REDACTED}" failure`],
    [`token='${REDACTED}' failure`, `token='${REDACTED}' failure`],
  ])('redacts or preserves a credential marker in %s', ([text, expected]) => {
    expect(sanitizeSecrets(text)).toBe(expected)
    expect(sanitizeDiagnosticText(text)).toBe(expected)
  })

  it.for([
    {
      label: 'an unterminated quoted value',
      input: 'token="' + '\\'.repeat(10_000),
      expected: `token="${REDACTED}"`,
    },
    {
      label: 'repeated path starts',
      input: '/x '.repeat(30_000),
      expected: `${REDACTED} `.repeat(30_000),
    },
    {
      label: 'repeated unclosed bracketed path starts',
      input: '[/x '.repeat(30_000),
      expected: '[' + REDACTED,
    },
    {
      label: 'a dotted run',
      input: 'a.'.repeat(200_000),
      expected: 'a.'.repeat(200_000),
    },
  ])('sanitizes $label within a subprocess deadline', ({ input, expected }) => {
    const result = spawnSync(
      process.execPath,
      [
        '--import',
        'tsx',
        '--input-type=module',
        '--eval',
        `import { readFileSync } from "node:fs"
           import { sanitizeDiagnosticText } from "./src/platform/telemetry/redact.ts"
           process.stdout.write(sanitizeDiagnosticText(readFileSync(0, "utf8")))`,
      ],
      {
        input,
        encoding: 'utf8',
        maxBuffer: 4 * 1024 * 1024,
        timeout: 3000,
        killSignal: 'SIGKILL',
      },
    )

    expect(result.error).toBeUndefined()
    expect(result.stderr).toBe('')
    expect(result.status).toBe(0)
    expect(result.stdout).toBe(expected)
  })

  it.for([
    ['open [/home/a/[v2]/m.bin] failed', 'open [' + REDACTED + '] failed'],
    ['open [/home/a/model.bin', 'open [' + REDACTED],
    [
      'open /home/a/[/private]/model file.bin: failed',
      'open ' + REDACTED + ': failed',
    ],
    ['open /home/a/private models/file.bin before retry', 'open ' + REDACTED],
    ['open "/ private/data.bin" failed', `open "${REDACTED}" failed`],
    [String.raw`open 'C:\ private\a.bin' failed`, `open '${REDACTED}' failed`],
    ['open "~/ private/data.bin" failed', `open "${REDACTED}" failed`],
    ['open "../ private/data.bin" failed', `open "${REDACTED}" failed`],
    ['open ~/ private/data.bin: denied', `open ${REDACTED}: denied`],
    [String.raw`open C:\ private\a.bin: denied`, `open ${REDACTED}: denied`],
    ['open ./ private/data.bin: denied', `open ${REDACTED}: denied`],
    ['open ../ private/data.bin: denied', `open ${REDACTED}: denied`],
    [String.raw`open \\ private\a.bin: denied`, `open ${REDACTED}: denied`],
    ['Expected CPU / GPU: unavailable', 'Expected CPU / GPU: unavailable'],
    ['Provider rejected sk-live-1234567890', 'Provider rejected ' + REDACTED],
    ['Failed [/home/user/m.bin]', `Failed [${REDACTED}]`],
    ['open [/home/user/model files/m.bin] failed', `open [${REDACTED}] failed`],
    [String.raw`[C:\Users\user\m.bin]: missing`, `[${REDACTED}]: missing`],
    [
      String.raw`open [C:\Users\user\model files\m.bin]: denied`,
      `open [${REDACTED}]: denied`,
    ],
    [`open /home/a b/model.bin: denied`, `open ${REDACTED}: denied`],
    [`open C:\\Users\\a b\\m.bin: denied`, `open ${REDACTED}: denied`],
    [`(path=./a b/c: x) at /d/e:12`, `(path=${REDACTED}: x) at ${REDACTED}`],
  ])('redacts the local path in %s', ([text, expected]) => {
    expect(sanitizeDiagnosticText(text)).toBe(expected)
  })

  it('redacts a URL whose scheme is longer than 64 characters', () => {
    const url = `${'a'.repeat(65)}://alice:pass@host/data?key=query`

    expect(sanitizeDiagnosticText(`open ${url} failed`)).toBe(
      `open ${REDACTED} failed`,
    )
  })

  it('keeps log fences intact and truncates at a character boundary', () => {
    const report = generateErrorReport(
      buildError('🙂' + 'a'.repeat(39999) + '\n`````'),
    )
    const splitPairReport = generateErrorReport(
      buildError('🙂' + 'a'.repeat(39999)),
    )

    expect(report).toContain('``````text\n')
    expect(report).toContain('\n`````\n``````\n')
    expect(splitPairReport).toContain('…(2 earlier characters trimmed)…')
    expect(splitPairReport).toContain('trimmed)…\naaaa')
  })

  it('keeps logs and the error when workflow serialization fails', () => {
    const privateCause = 'synthetic private workflow details'
    const error = buildError('runtime limit')
    Object.defineProperty(error, 'workflow', {
      get() {
        throw new Error(privateCause)
      },
    })

    const report = generateErrorReport(error)

    expect(report).toContain('runtime limit')
    expect(report).toContain('RuntimeError')
    expect(report).toContain('_Source unavailable._')
    expect(report).not.toContain(privateCause)
    expect(reportError).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        message: 'Could not render diagnostic report section: workflow',
      }),
      {
        surface: 'platform',
        errorType: 'error_rendering_diagnostic_report_source',
      },
    )
    const [[reportedError, options]] = vi.mocked(reportError).mock.calls
    expect(reportedError).not.toHaveProperty('cause')
    expect(String(reportedError)).not.toContain(privateCause)
    expect(JSON.stringify(options)).not.toContain(privateCause)
  })
})
