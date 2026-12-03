import { beforeEach, describe, expect, it, vi } from 'vitest'

import { createNodeExecutionId } from '@comfyorg/graph-model/nodeIdentification'

import type { ErrorCardData } from './types'
import type { collectReportInputs } from './useErrorReport'

const mocks = vi.hoisted(() => ({
  collectReportInputs: vi.fn<typeof collectReportInputs>(),
  generateErrorReport: vi.fn(),
  reportError: vi.fn()
}))

vi.mock(import('@comfyorg/telemetry/reportError'), () => ({
  reportError: mocks.reportError
}))

vi.mock(import('./useErrorReport'), () => ({
  collectReportInputs: mocks.collectReportInputs,
  useErrorReport: vi.fn()
}))

vi.mock<unknown>(import('@/utils/errorReportUtil'), () => ({
  generateErrorReport: mocks.generateErrorReport
}))

import { buildErrorReportForHandoff } from './buildErrorReportForHandoff'

const INPUTS = {
  systemStats: {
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
  },
  serverLogs: 'Listening on http://127.0.0.1:8188\nruntime limit exceeded',
  workflow: {
    id: '00000000-0000-4000-8000-000000000000',
    revision: 0,
    last_node_id: 0,
    last_link_id: 0,
    nodes: [],
    links: [],
    groups: [],
    version: 0.4
  }
} satisfies Awaited<ReturnType<typeof collectReportInputs>>

function card(errors: ErrorCardData['errors']): ErrorCardData {
  return { id: 'c1', title: 'KSampler', errors }
}

describe('buildErrorReportForHandoff', () => {
  beforeEach(() => {
    mocks.collectReportInputs.mockResolvedValue(INPUTS)
    mocks.generateErrorReport.mockImplementation(
      (d: { exceptionMessage: string }) => `REPORT(${d.exceptionMessage})`
    )
  })

  it('builds a report from the same inputs the panel displays', async () => {
    const report = await buildErrorReportForHandoff([
      card([{ message: 'boom', isRuntimeError: true, details: 'trace' }])
    ])

    expect(report).toBe('REPORT(boom)')
    expect(mocks.generateErrorReport).toHaveBeenCalledWith(
      expect.objectContaining({
        exceptionMessage: 'boom',
        traceback: 'trace',
        workflow: INPUTS.workflow
      })
    )
    expect(mocks.reportError).not.toHaveBeenCalled()
  })

  it('redacts plain-text server logs before they leave in the report', async () => {
    mocks.collectReportInputs.mockResolvedValue({
      ...INPUTS,
      serverLogs:
        'loading model\nrequest failed token=synthetic-log-secret\nretrying'
    })

    await buildErrorReportForHandoff([
      card([{ message: 'boom', isRuntimeError: true }])
    ])

    const [{ serverLogs }] = mocks.generateErrorReport.mock.calls[0]
    expect(serverLogs).not.toContain('synthetic-log-secret')
    expect(serverLogs).toContain('token=[redacted by the debug report]')
    expect(serverLogs).toContain('loading model')
    expect(serverLogs).toContain('retrying')
  })

  it('attaches nothing when no error is a runtime error', async () => {
    // A missing model or uninstalled pack is fully described by the inline summary, so a file
    // there would cost an upload and a chip for no new information.
    const report = await buildErrorReportForHandoff([
      card([{ message: 'Missing model "x.safetensors"' }])
    ])

    expect(report).toBeUndefined()
    expect(mocks.collectReportInputs).not.toHaveBeenCalled()
  })

  it('separates one section per runtime error', async () => {
    const report = await buildErrorReportForHandoff([
      card([
        { message: 'first', isRuntimeError: true },
        { message: 'second', isRuntimeError: true }
      ])
    ])

    expect(report).toBe('REPORT(first)\n\n---\n\nREPORT(second)')
  })

  it('still reports when the inputs are only partial', async () => {
    // generateErrorReport accepts a null workflow and null system stats, and a degraded report
    // still carries the logs and traceback the inline summary drops. Suppressing it here would
    // send less than the tolerant panel path does.
    mocks.collectReportInputs.mockResolvedValue({
      systemStats: null,
      serverLogs: 'runtime limit exceeded',
      workflow: null
    })

    const report = await buildErrorReportForHandoff([
      card([{ message: 'boom', isRuntimeError: true }])
    ])

    expect(report).toBe('REPORT(boom)')
  })

  it('marks a section that throws instead of dropping it silently', async () => {
    mocks.generateErrorReport
      .mockImplementationOnce(() => {
        throw new TypeError('bad workflow')
      })
      .mockImplementationOnce(() => 'REPORT(second)')

    const report = await buildErrorReportForHandoff([
      {
        ...card([
          { message: 'first', isRuntimeError: true },
          { message: 'second', isRuntimeError: true }
        ]),
        nodeId: createNodeExecutionId([3])
      }
    ])

    expect(report).toBe(
      '## Report unavailable\n\nThe report for KSampler (node 3) could not be generated: TypeError.' +
        '\n\n---\n\nREPORT(second)'
    )
    expect(mocks.reportError).toHaveBeenCalledWith(
      new Error('Error report sections unavailable'),
      expect.objectContaining({
        errorType: 'agent_error_report_partial',
        context: { failed: 1, total: 2 }
      })
    )
  })

  it('reports, without its contents, a report whose every section throws', async () => {
    // The inline summary is still attached, so the handoff proceeds without a file; the
    // failure is reported so it is distinguishable from an error that needed no report.
    mocks.generateErrorReport.mockImplementation(() => {
      throw new Error('bad workflow synthetic-section-secret')
    })

    const report = await buildErrorReportForHandoff([
      card([{ message: 'synthetic-message-secret', isRuntimeError: true }])
    ])

    expect(report).toBeUndefined()
    expect(mocks.reportError).toHaveBeenCalledOnce()
    expect(mocks.reportError).toHaveBeenCalledWith(
      new Error('Error report sections unavailable'),
      expect.objectContaining({
        errorType: 'agent_error_report_unavailable',
        context: { failed: 1, total: 1 }
      })
    )
    const telemetry = JSON.stringify(mocks.reportError.mock.calls)
    expect(telemetry).not.toContain('synthetic-section-secret')
    expect(telemetry).not.toContain('synthetic-message-secret')
  })
})
