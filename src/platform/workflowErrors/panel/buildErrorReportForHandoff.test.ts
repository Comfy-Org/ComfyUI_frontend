import { beforeEach, describe, expect, it, vi } from 'vitest'

import { createNodeExecutionId } from '@comfyorg/graph-model/nodeIdentification'

import type { ErrorCardData } from './types'

const mocks = vi.hoisted(() => ({
  collectReportInputs: vi.fn(),
  generateErrorReport: vi.fn()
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
  systemStats: { system: {}, devices: [] },
  serverLogs: 'Listening on http://127.0.0.1:8188\nruntime limit exceeded',
  workflow: { nodes: [], links: [] }
}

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
        serverLogs: INPUTS.serverLogs,
        workflow: INPUTS.workflow
      })
    )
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
  })

  it('returns nothing when every section throws', async () => {
    mocks.generateErrorReport.mockImplementation(() => {
      throw new Error('bad workflow')
    })

    const report = await buildErrorReportForHandoff([
      card([{ message: 'boom', isRuntimeError: true }])
    ])

    expect(report).toBeUndefined()
  })
})
