import { until } from '@vueuse/core'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick, ref } from 'vue'

import { useSystemStatsStore } from '@/stores/systemStatsStore'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import { createNodeExecutionId } from '@comfyorg/graph-model/nodeIdentification'

import type { ErrorCardData } from './types'
import { useErrorReport } from './useErrorReport'
import { app } from '@/scripts/app'
import { api } from '@/scripts/api'

async function flushPromises() {
  await new Promise((resolve) => setTimeout(resolve, 0))
  await nextTick()
}

const mocks = vi.hoisted(() => {
  return {
    serialize: vi.fn(),
    generateErrorReport: vi.fn(),
    reportError: vi.fn()
  }
})

vi.mock(import('@comfyorg/telemetry/reportError'), () => ({
  reportError: mocks.reportError
}))

vi.mock(import('@/scripts/api'))

beforeEach(() => {
  vi.mocked(api.getSystemStats).mockResolvedValue(sampleSystemStats)
})

vi.mock(import('@/scripts/app'))

vi.mock(import('@/utils/errorReportUtil'), () => ({
  generateErrorReport: mocks.generateErrorReport
}))

const sampleSystemStats = {
  system: {
    os: 'Linux',
    comfyui_version: '1.0.0',
    argv: [],
    python_version: '3.11',
    embedded_python: false,
    pytorch_version: '2.3.0',
    ram_total: 16000000000,
    ram_free: 8000000000
  },
  devices: []
}

function makeCard(overrides: Partial<ErrorCardData> = {}): ErrorCardData {
  return {
    id: 'card-1',
    title: 'KSampler',
    nodeId: createNodeExecutionId([toNodeId(42)]),
    errors: [],
    ...overrides
  }
}

describe('useErrorReport', () => {
  beforeEach(async () => {
    vi.spyOn(app.rootGraph, 'serialize').mockImplementation(mocks.serialize)
    const store = useSystemStatsStore()
    await until(() => store.isInitialized).toBe(true)
    store.systemStats = null
    store.isLoading = false
  })

  it('returns early without enrichment when the card has no runtime errors', async () => {
    const card = makeCard({
      errors: [{ message: 'static', details: 'details' }]
    })

    const { displayedDetailsMap } = useErrorReport(card)
    await flushPromises()

    expect(api.getLogs).not.toHaveBeenCalled()
    expect(mocks.generateErrorReport).not.toHaveBeenCalled()
    expect(displayedDetailsMap.value).toEqual({ 0: 'details' })
  })

  it('enriches each runtime error with a generated report when systemStats is present', async () => {
    const store = useSystemStatsStore()
    store.systemStats = sampleSystemStats
    vi.mocked(api.getLogs).mockResolvedValue('server logs')
    mocks.serialize.mockReturnValue({ nodes: [] })
    mocks.generateErrorReport.mockImplementation(
      ({ exceptionType }: { exceptionType: string }) =>
        `report:${exceptionType}`
    )

    const card = makeCard({
      errors: [
        {
          message: 'CUDA oom',
          displayMessage: 'The server ran out of memory.',
          details: 'trace-0',
          isRuntimeError: true,
          exceptionType: 'RuntimeError'
        },
        {
          message: 'static',
          details: 'skip-me'
        },
        {
          message: 'Other runtime error',
          details: 'trace-2',
          isRuntimeError: true
        }
      ]
    })

    const { displayedDetailsMap } = useErrorReport(card)
    await flushPromises()

    expect(api.getLogs).toHaveBeenCalledTimes(1)
    expect(mocks.generateErrorReport).toHaveBeenCalledTimes(2)
    expect(mocks.generateErrorReport).toHaveBeenNthCalledWith(1, {
      exceptionType: 'RuntimeError',
      exceptionMessage: 'CUDA oom',
      displayMessage: 'The server ran out of memory.',
      traceback: 'trace-0',
      nodeId: createNodeExecutionId([toNodeId(42)]),
      nodeType: 'KSampler',
      systemStats: sampleSystemStats,
      serverLogs: 'server logs',
      workflow: { nodes: [] }
    })
    expect(mocks.generateErrorReport).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        exceptionType: 'Runtime Error',
        exceptionMessage: 'Other runtime error',
        traceback: 'trace-2'
      })
    )

    expect(displayedDetailsMap.value).toEqual({
      0: 'report:RuntimeError',
      1: 'skip-me',
      2: 'report:Runtime Error'
    })
  })

  it('awaits the systemStats loading flag before proceeding', async () => {
    const store = useSystemStatsStore()
    store.isLoading = true
    vi.mocked(api.getLogs).mockResolvedValue('logs')
    mocks.serialize.mockReturnValue({ nodes: [] })
    mocks.generateErrorReport.mockReturnValue('report')

    const card = makeCard({
      errors: [{ message: 'runtime', details: 'trace', isRuntimeError: true }]
    })

    const { displayedDetailsMap } = useErrorReport(card)
    await flushPromises()

    expect(api.getLogs).not.toHaveBeenCalled()
    expect(displayedDetailsMap.value).toEqual({ 0: 'trace' })

    store.systemStats = sampleSystemStats
    store.isLoading = false
    await flushPromises()

    expect(api.getLogs).toHaveBeenCalledTimes(1)
    expect(displayedDetailsMap.value).toEqual({ 0: 'report' })
  })

  it('calls refetchSystemStats when not loading and stats are missing', async () => {
    const store = useSystemStatsStore()
    vi.mocked(useSystemStatsStore().refetchSystemStats).mockImplementation(
      async () => {
        store.systemStats = sampleSystemStats
        return sampleSystemStats
      }
    )
    vi.mocked(api.getLogs).mockResolvedValue('logs')
    mocks.serialize.mockReturnValue({ nodes: [] })
    mocks.generateErrorReport.mockReturnValue('report')

    const card = makeCard({
      errors: [{ message: 'runtime', details: 'trace', isRuntimeError: true }]
    })

    useErrorReport(card)
    await flushPromises()

    expect(useSystemStatsStore().refetchSystemStats).toHaveBeenCalledTimes(1)
    expect(mocks.generateErrorReport).toHaveBeenCalledTimes(1)
  })

  it('still generates a report when the system stats fetch fails', async () => {
    vi.mocked(console.error).mockImplementation(() => {})
    vi.mocked(api.getSystemStats).mockRejectedValue(new Error('boom'))
    vi.mocked(api.getLogs).mockResolvedValue('logs')

    const card = makeCard({
      errors: [{ message: 'runtime', details: 'trace', isRuntimeError: true }]
    })

    mocks.serialize.mockReturnValue({ nodes: [] })
    mocks.generateErrorReport.mockReturnValue('partial report')
    const { displayedDetailsMap } = useErrorReport(card)
    await flushPromises()

    expect(mocks.generateErrorReport).toHaveBeenCalledWith(
      expect.objectContaining({ systemStats: null, serverLogs: 'logs' })
    )
    expect(displayedDetailsMap.value).toEqual({ 0: 'partial report' })
    expect(mocks.reportError).toHaveBeenCalledOnce()
    expect(mocks.reportError).toHaveBeenCalledWith(
      new Error('Error report input unavailable: system_stats'),
      expect.objectContaining({
        errorType: 'error_report_system_stats_unavailable',
        level: 'warning'
      })
    )
  })

  it('still generates a report when workflow serialization throws', async () => {
    const store = useSystemStatsStore()
    store.systemStats = sampleSystemStats
    vi.mocked(api.getLogs).mockResolvedValue('logs')
    mocks.serialize.mockImplementation(() => {
      throw new Error('serialize failed')
    })

    const card = makeCard({
      errors: [{ message: 'runtime', details: 'trace', isRuntimeError: true }]
    })

    mocks.generateErrorReport.mockReturnValue('partial report')
    const { displayedDetailsMap } = useErrorReport(card)
    await flushPromises()

    expect(mocks.generateErrorReport).toHaveBeenCalledWith(
      expect.objectContaining({ workflow: null, serverLogs: 'logs' })
    )
    expect(mocks.reportError).toHaveBeenCalledOnce()
    expect(mocks.reportError).toHaveBeenCalledWith(
      new Error('Error report input unavailable: workflow'),
      expect.objectContaining({
        errorType: 'error_report_workflow_unavailable'
      })
    )
    expect(displayedDetailsMap.value).toEqual({ 0: 'partial report' })
  })

  it('reports a failed log fetch once and keeps the degraded report', async () => {
    const store = useSystemStatsStore()
    store.systemStats = sampleSystemStats
    vi.mocked(api.getLogs).mockRejectedValue(
      new Error('GET /logs failed: synthetic-log-secret')
    )
    mocks.serialize.mockReturnValue({ nodes: [] })
    mocks.generateErrorReport.mockReturnValue('partial report')

    const { displayedDetailsMap } = useErrorReport(
      makeCard({
        errors: [{ message: 'runtime', details: 'trace', isRuntimeError: true }]
      })
    )
    await flushPromises()

    expect(mocks.generateErrorReport).toHaveBeenCalledWith(
      expect.objectContaining({ serverLogs: 'Failed to retrieve server logs' })
    )
    expect(displayedDetailsMap.value).toEqual({ 0: 'partial report' })
    expect(mocks.reportError).toHaveBeenCalledOnce()
    expect(mocks.reportError.mock.calls).toStrictEqual([
      [
        new Error('Error report input unavailable: server_logs'),
        {
          surface: 'platform',
          errorType: 'error_report_server_logs_unavailable',
          level: 'warning',
          sentryMode: 'once_per_page'
        }
      ]
    ])
  })

  it('serializes the workflow that was active before the inputs were awaited', async () => {
    const store = useSystemStatsStore()
    store.isLoading = true
    let activeGraph = { nodes: ['errored workflow'] }
    mocks.serialize.mockImplementation(() => activeGraph)
    vi.mocked(api.getLogs).mockResolvedValue('logs')
    mocks.generateErrorReport.mockReturnValue('report')

    useErrorReport(
      makeCard({
        errors: [{ message: 'runtime', details: 'trace', isRuntimeError: true }]
      })
    )
    await flushPromises()
    activeGraph = { nodes: ['another workflow'] }
    store.systemStats = sampleSystemStats
    store.isLoading = false
    await flushPromises()

    expect(mocks.generateErrorReport).toHaveBeenCalledWith(
      expect.objectContaining({ workflow: { nodes: ['errored workflow'] } })
    )
  })

  it('falls back to original error.details when generateErrorReport throws', async () => {
    const store = useSystemStatsStore()
    store.systemStats = sampleSystemStats
    vi.mocked(api.getLogs).mockResolvedValue('logs')
    mocks.serialize.mockReturnValue({ nodes: [] })
    mocks.generateErrorReport.mockImplementation(() => {
      throw new Error('generate failed')
    })

    const card = makeCard({
      errors: [
        { message: 'runtime', details: 'fallback', isRuntimeError: true }
      ]
    })

    const { displayedDetailsMap } = useErrorReport(card)
    await flushPromises()

    expect(console.warn).toHaveBeenCalled()
    expect(displayedDetailsMap.value).toEqual({ 0: 'fallback' })
  })

  it('re-enriches and clears stale enriched details when the card ref changes', async () => {
    const store = useSystemStatsStore()
    store.systemStats = sampleSystemStats
    vi.mocked(api.getLogs).mockResolvedValue('logs')
    mocks.serialize.mockReturnValue({ nodes: [] })
    mocks.generateErrorReport.mockImplementation(
      ({ exceptionMessage }: { exceptionMessage: string }) =>
        `report:${exceptionMessage}`
    )

    const cardRef = ref<ErrorCardData>(
      makeCard({
        id: 'first',
        errors: [
          { message: 'first-err', details: 'first', isRuntimeError: true }
        ]
      })
    )

    const { displayedDetailsMap } = useErrorReport(cardRef)
    await flushPromises()

    expect(displayedDetailsMap.value).toEqual({ 0: 'report:first-err' })

    cardRef.value = makeCard({
      id: 'second',
      errors: [{ message: 'plain', details: 'plain-details' }]
    })
    await nextTick()
    await flushPromises()

    expect(displayedDetailsMap.value).toEqual({ 0: 'plain-details' })
  })

  it('fetches logs once when the card is replaced while stats load', async () => {
    const store = useSystemStatsStore()
    store.systemStats = null
    store.isLoading = true
    vi.mocked(api.getLogs).mockClear().mockResolvedValue('logs')
    const runtimeCard = (id: string) =>
      makeCard({
        id,
        errors: [{ message: id, details: id, isRuntimeError: true }]
      })
    const cardRef = ref(runtimeCard('first'))

    useErrorReport(cardRef)
    await flushPromises()
    cardRef.value = runtimeCard('second')
    await flushPromises()
    store.systemStats = sampleSystemStats
    store.isLoading = false
    await flushPromises()

    expect(api.getLogs).toHaveBeenCalledOnce()
  })

  it('drops stale results when the card changes mid-flight', async () => {
    const store = useSystemStatsStore()
    store.systemStats = sampleSystemStats
    mocks.serialize.mockReturnValue({ nodes: [] })
    mocks.generateErrorReport.mockImplementation(
      ({ exceptionMessage }: { exceptionMessage: string }) =>
        `report:${exceptionMessage}`
    )

    const firstLogsDeferred: {
      resolve: (value: string) => void
      promise: Promise<string>
    } = (() => {
      let resolve: (value: string) => void = () => {}
      const promise = new Promise<string>((r) => {
        resolve = r
      })
      return { resolve, promise }
    })()
    vi.mocked(api.getLogs).mockImplementationOnce(
      () => firstLogsDeferred.promise
    )
    vi.mocked(api.getLogs).mockImplementationOnce(async () => 'second-logs')

    const cardRef = ref<ErrorCardData>(
      makeCard({
        id: 'first',
        errors: [
          { message: 'first-err', details: 'first', isRuntimeError: true }
        ]
      })
    )

    const { displayedDetailsMap } = useErrorReport(cardRef)
    await flushPromises()

    cardRef.value = makeCard({
      id: 'second',
      errors: [
        { message: 'second-err', details: 'second', isRuntimeError: true }
      ]
    })
    await nextTick()
    await flushPromises()

    firstLogsDeferred.resolve('stale-logs')
    await flushPromises()

    expect(displayedDetailsMap.value).toEqual({ 0: 'report:second-err' })
  })
})
