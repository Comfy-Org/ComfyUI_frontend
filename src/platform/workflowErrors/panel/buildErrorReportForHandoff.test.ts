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
      card([
        {
          message: 'boom',
          displayMessage: 'Your plan limits run time',
          isRuntimeError: true,
          details: 'trace'
        }
      ])
    ])

    expect(report).toEqual({ status: 'ready', text: 'REPORT(boom)' })
    expect(mocks.generateErrorReport).toHaveBeenCalledWith(
      expect.objectContaining({
        exceptionMessage: 'boom',
        displayMessage: 'Your plan limits run time',
        traceback: 'trace',
        workflow: INPUTS.workflow
      })
    )
    expect(mocks.reportError).not.toHaveBeenCalled()
  })

  it('attaches nothing when no error is a runtime error', async () => {
    const report = await buildErrorReportForHandoff([
      card([{ message: 'Missing model "x.safetensors"' }])
    ])

    expect(report).toEqual({ status: 'not_needed' })
    expect(mocks.collectReportInputs).not.toHaveBeenCalled()
  })

  it('separates one section per runtime error', async () => {
    const report = await buildErrorReportForHandoff([
      card([
        { message: 'first', isRuntimeError: true },
        { message: 'second', isRuntimeError: true }
      ])
    ])

    expect(report).toEqual({
      status: 'ready',
      text: 'REPORT(first)\n\n---\n\nREPORT(second)'
    })
  })

  it('still reports when the inputs are only partial', async () => {
    mocks.collectReportInputs.mockResolvedValue({
      systemStats: null,
      workflow: null
    })

    const report = await buildErrorReportForHandoff([
      card([{ message: 'boom', isRuntimeError: true }])
    ])

    expect(report).toEqual({ status: 'ready', text: 'REPORT(boom)' })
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

    expect(report).toEqual({
      status: 'ready',
      text:
        '## Report unavailable\n\nThe report for KSampler (node 3) could not be generated: TypeError.' +
        '\n\n---\n\nREPORT(second)'
    })
    expect(mocks.reportError).toHaveBeenCalledWith(
      new Error('Error report sections unavailable'),
      expect.objectContaining({
        errorType: 'agent_error_report_partial',
        context: { failed: 1, total: 2 }
      })
    )
  })

  it('marks a report whose every section throws as unavailable, not as not needed', async () => {
    mocks.generateErrorReport.mockImplementation(() => {
      throw new Error('bad workflow synthetic-section-secret')
    })

    const report = await buildErrorReportForHandoff([
      card([{ message: 'synthetic-message-secret', isRuntimeError: true }])
    ])

    expect(report).toEqual({ status: 'unavailable' })
    expect(mocks.reportError.mock.calls).toStrictEqual([
      [
        new Error('Error report sections unavailable'),
        {
          surface: 'agent',
          errorType: 'agent_error_report_unavailable',
          level: 'warning',
          context: { failed: 1, total: 1 }
        }
      ]
    ])
  })
})
