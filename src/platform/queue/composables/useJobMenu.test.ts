import type { MenuItem } from '@comfyorg/design-system/lib/menu/types'
import { setTelemetryRegistry } from '@comfyorg/telemetry'
import { TelemetryRegistry } from '@comfyorg/telemetry/TelemetryRegistry'
import { fromPartial } from '@total-typescript/shoehorn'
import { describe, it, expect, beforeEach, onTestFinished, vi } from 'vitest'
import { nextTick, ref } from 'vue'
import type { Ref } from 'vue'

import { useToast } from '@/components/ui/toast/toastStore'
import { useFeatureFlags } from '@/composables/useFeatureFlags'
import type { ComfyNodeDefImpl } from '@/core/graph/nodeDef/ComfyNodeDefImpl'
import { useNodeOutputDetailsStore } from '@/platform/assets/stores/nodeOutputDetailsStore'
import type { JobListItem } from '@/platform/queue/presentation/queueDisplay'
import { useQueueStore } from '@/platform/queue/stores/queueStore'
import { useSettingStore } from '@/platform/settings/settingStore'
import { runImageOutput } from '@/platform/telemetry/runImageOutput'
import { useWorkflowService } from '@/platform/workflow/management/services/workflowService'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useDialogService } from '@/services/dialogService'
import { useNodeDefStore } from '@/stores/nodeDefStore'

const distribution = vi.hoisted(() => ({ isCloud: false }))
vi.mock(import('@/platform/distribution/types'), () => ({
  get isCloud() {
    return distribution.isCloud
  },
}))
vi.mock(import('@/composables/useFeatureFlags'))
vi.mock(import('@comfyorg/telemetry/reportError'))

const downloadFileMock = vi.fn()
vi.mock(import('@/base/common/downloadUtil'), () => ({
  downloadBlob: (filename: string, blob: Blob) =>
    downloadBlobMock(filename, blob),
  downloadFile: (url: string, filename?: string) => {
    if (filename === undefined) {
      return downloadFileMock(url)
    }
    return downloadFileMock(url, filename)
  },
}))

const copyToClipboardMock = vi.fn()
vi.mock(import('@/composables/useCopyToClipboard'), () => ({
  useCopyToClipboard: () => ({
    copied: ref(false),
    copyToClipboard: (text: string) => copyToClipboardMock(text),
  }),
}))

vi.mock(import('@/i18n'))

const askAgentPortMock = {
  canAskAgent: ref(true),
  askAgentAboutIssues: vi.fn(async () => {}),
}
vi.mock(import('@/platform/workflowErrors/askAgentPort'), () => ({
  useAskAgentPort: () => askAgentPortMock,
}))

let settingStoreMock: ReturnType<typeof useSettingStore>

vi.mock(import('@/platform/workflow/management/services/workflowService'))

let workflowStoreMock: ReturnType<typeof useWorkflowStore>

vi.mock(import('@/scripts/api'))

import { api } from '@/scripts/api'

const downloadBlobMock = vi.fn()

vi.mock(import('@/services/dialogService'))

const litegraphServiceMock = {
  addNodeOnGraph: vi.fn(),
  getCanvasCenter: vi.fn(),
}
vi.mock<unknown>(import('@/services/litegraphService'), () => ({
  useLitegraphService: () => litegraphServiceMock,
}))

let nodeDefStoreMock: ReturnType<typeof useNodeDefStore>

let queueStoreMock: ReturnType<typeof useQueueStore>

const getJobWorkflowMock = vi.fn()
vi.mock(import('@/platform/queue/services/jobOutputCache'), () => ({
  getJobWorkflow: (jobId: string) => getJobWorkflowMock(jobId),
}))

import type { TaskItemImpl } from '@comfyorg/api-client/jobs/taskItem'

import { useJobMenu } from '@/platform/queue/composables/useJobMenu'
import { setSelectedProjectId } from '@/platform/remote/ingest/selectedProject'
import {
  frozenProject,
  listProjectsAtLimit,
  listProjectsByRole,
} from '@/platform/workspace/api/__fixtures__/projects'
import { projectsApi } from '@/platform/workspace/api/projectsApi'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'

type MockTaskRef = Record<string, unknown>

type TestJobListItem = Omit<JobListItem, 'taskRef'> & {
  taskRef?: MockTaskRef
}

const createJobItem = (
  overrides: Partial<TestJobListItem> = {},
): JobListItem => ({
  id: overrides.id ?? 'job-1',
  title: overrides.title ?? 'Test job',
  meta: overrides.meta ?? 'meta',
  state: overrides.state ?? 'completed',
  taskRef: overrides.taskRef as TaskItemImpl | undefined,
  iconName: overrides.iconName,
  iconImageUrl: overrides.iconImageUrl,
  showClear: overrides.showClear,
  progressCurrentPercent: overrides.progressCurrentPercent,
  progressTotalPercent: overrides.progressTotalPercent,
  runningNodeName: overrides.runningNodeName,
  executionTimeMs: overrides.executionTimeMs,
  computeHours: overrides.computeHours,
})

let currentItem: Ref<JobListItem | null>

const mountJobMenu = (onInspectAsset?: (item: JobListItem) => void) =>
  useJobMenu(() => currentItem.value, onInspectAsset)

const findActionEntry = (entries: MenuItem[], key: string) =>
  entries.find((entry) => entry.key === key && !entry.separator)

const runCommand = (entry: MenuItem | undefined) => {
  if (!entry || entry.separator || !entry.command) return
  return entry.command({ originalEvent: new Event('click'), item: entry })
}

describe('useJobMenu', () => {
  beforeEach(() => {
    settingStoreMock = useSettingStore()
    workflowStoreMock = useWorkflowStore()
    nodeDefStoreMock = useNodeDefStore()
    queueStoreMock = useQueueStore()
    currentItem = ref<JobListItem | null>(null)
    vi.mocked(settingStoreMock.get).mockReturnValue(false)
    litegraphServiceMock.getCanvasCenter.mockReturnValue([100, 200])
    litegraphServiceMock.addNodeOnGraph.mockReturnValue(null)
    vi.mocked(workflowStoreMock.createTemporary).mockImplementation(
      (filename, data) =>
        fromPartial<ReturnType<typeof workflowStoreMock.createTemporary>>({
          filename: filename ?? 'Untitled',
          content: JSON.stringify(data),
        }),
    )
    vi.mocked(queueStoreMock.update).mockResolvedValue(undefined)
    vi.mocked(queueStoreMock.delete).mockResolvedValue(undefined)
    vi.mocked(api.cancelJob).mockResolvedValue(undefined)
    nodeDefStoreMock.nodeDefsByName = {
      LoadImage: fromPartial<ComfyNodeDefImpl>({ name: 'LoadImage' }),
      LoadVideo: fromPartial<ComfyNodeDefImpl>({ name: 'LoadVideo' }),
      LoadAudio: fromPartial<ComfyNodeDefImpl>({ name: 'LoadAudio' }),
    }
    // Default: no workflow available via lazy loading
    getJobWorkflowMock.mockResolvedValue(undefined)
  })

  const setCurrentItem = (item: JobListItem | null) => {
    currentItem.value = item
  }

  it('opens workflow when workflow data exists', async () => {
    const { openJobWorkflow } = mountJobMenu()
    const workflow = { nodes: [] }
    // Mock lazy loading via fetchJobDetail + extractWorkflow
    getJobWorkflowMock.mockResolvedValue(workflow)
    setCurrentItem(createJobItem({ id: '55' }))

    await openJobWorkflow()

    expect(getJobWorkflowMock).toHaveBeenCalledWith('55')
    expect(workflowStoreMock.createTemporary).toHaveBeenCalledWith(
      'Job 55.json',
      workflow,
    )
    expect(useWorkflowService().openWorkflow).toHaveBeenCalledWith(
      {
        filename: 'Job 55.json',
        content: JSON.stringify(workflow),
      },
      { initiator: 'user', opening: 'brought_in' },
    )
  })

  it('warns when workflow is missing', async () => {
    const { openJobWorkflow } = mountJobMenu()
    setCurrentItem(createJobItem({ taskRef: {} }))

    await openJobWorkflow()

    expect(useToast().toasts).toEqual([
      expect.objectContaining({
        kind: 'warning',
        description: 'queue.jobMenu.noWorkflowData',
      }),
    ])
    expect(workflowStoreMock.createTemporary).not.toHaveBeenCalled()
    expect(useWorkflowService().openWorkflow).not.toHaveBeenCalled()
  })

  it('surfaces an error dialog when workflow open fails', async () => {
    const { openJobWorkflow } = mountJobMenu()
    const workflow = { nodes: [{ type: 'rgthree.DisplayAny' }] }
    getJobWorkflowMock.mockResolvedValue(workflow)
    const loadError = new Error('configure() failed: malformed widget')
    vi.mocked(useWorkflowService().openWorkflow).mockRejectedValueOnce(
      loadError,
    )
    setCurrentItem(createJobItem({ id: '77' }))

    await expect(openJobWorkflow()).resolves.toBeUndefined()

    expect(useDialogService().showErrorDialog).toHaveBeenCalledWith(
      loadError,
      expect.objectContaining({
        reportType: 'queueOpenWorkflowError',
      }),
    )
  })

  it('copies job id to clipboard', async () => {
    const { copyJobId } = mountJobMenu()
    setCurrentItem(createJobItem({ id: 'job-99' }))

    await copyJobId()

    expect(copyToClipboardMock).toHaveBeenCalledWith('job-99')
  })

  it('does not pass the menu command event as the selected job', async () => {
    const { jobMenuEntries } = mountJobMenu()
    setCurrentItem(createJobItem({ id: 'job-99' }))

    const entry = findActionEntry(jobMenuEntries.value, 'copy-id')
    await entry?.command?.({ originalEvent: new Event('click'), item: entry })

    expect(copyToClipboardMock).toHaveBeenCalledWith('job-99')
  })

  it('ignores copy job id when no selection', async () => {
    const { copyJobId } = mountJobMenu()

    await copyJobId()

    expect(copyToClipboardMock).not.toHaveBeenCalled()
  })

  it.for([['running'], ['initialization'], ['pending']])(
    'cancels %s job via the state-agnostic jobs-namespace endpoint',
    async ([state]) => {
      const { cancelJob } = mountJobMenu()
      setCurrentItem(createJobItem({ state: state as JobListItem['state'] }))

      await cancelJob()

      expect(api.cancelJob).toHaveBeenCalledWith('job-1')
      expect(queueStoreMock.update).toHaveBeenCalled()
    },
  )

  it.for([
    {
      cancelled: true,
      resolved: [{ phase: 'resolved', outcome: 'cancelled' }],
    },
    { cancelled: false, resolved: [] },
  ])(
    'settles pending Run timing only when Cancel is confirmed ($cancelled)',
    async ({ cancelled: canceled, resolved }) => {
      const emit = vi.fn()
      const attempt = runImageOutput.start('local', emit)
      attempt.beginSubmission(['save-image'])
      attempt.accept('job-1')
      onTestFinished(() => runImageOutput.observeFailure('job-1', 'cancelled'))
      vi.mocked(api.cancelJob).mockResolvedValueOnce({ cancelled: canceled })
      const { cancelJob } = mountJobMenu()
      setCurrentItem(createJobItem({ state: 'pending' }))

      await cancelJob()

      expect(emit.mock.calls.map(([event]) => event)).toEqual([
        expect.objectContaining({ phase: 'started' }),
        ...resolved.map((event) => expect.objectContaining(event)),
      ])
    },
  )

  it('offers Cancel job, not Remove job, for a held job and cancels it', async () => {
    const { jobMenuEntries } = mountJobMenu()
    setCurrentItem(createJobItem({ state: 'held' }))

    expect(findActionEntry(jobMenuEntries.value, 'delete')).toBeUndefined()
    await runCommand(findActionEntry(jobMenuEntries.value, 'cancel-job'))

    expect(api.cancelJob).toHaveBeenCalledWith('job-1')
    expect(queueStoreMock.update).toHaveBeenCalled()
  })

  describe('held job cancel telemetry', () => {
    function recordBillingEvents() {
      const trackBillingEvent = vi.fn()
      const registry = new TelemetryRegistry()
      registry.registerProvider({ trackBillingEvent })
      setTelemetryRegistry(registry)
      onTestFinished(() => setTelemetryRegistry(null))
      return trackBillingEvent
    }

    beforeEach(() => {
      distribution.isCloud = true
      vi.mocked(useFeatureFlags().flags).workspaceBudgetsHardCapsEnabled = true
      vi.mocked(api.cancelJob).mockResolvedValue({ cancelled: true })
      onTestFinished(() => {
        distribution.isCloud = false
      })
    })

    it('reports a held job cancelled from the menu', async () => {
      const trackBillingEvent = recordBillingEvents()
      const { cancelJob } = mountJobMenu()
      setCurrentItem(createJobItem({ state: 'held' }))

      await cancelJob()

      expect(trackBillingEvent).toHaveBeenCalledExactlyOnceWith({
        operation: 'held_jobs',
        stage: 'cancelled',
        outcome: 'success',
        source: 'menu',
        job_count: 1,
      })
    })

    it.for(['running', 'pending'] as const)(
      'reports nothing for a %s job cancelled from the menu',
      async (state) => {
        const trackBillingEvent = recordBillingEvents()
        const { cancelJob } = mountJobMenu()
        setCurrentItem(createJobItem({ state }))

        await cancelJob()

        expect(api.cancelJob).toHaveBeenCalledWith('job-1')
        expect(trackBillingEvent).not.toHaveBeenCalled()
      },
    )

    it.for([
      ['the server dispatched no cancel', { cancelled: false }],
      ['the response body is not a cancel response', undefined],
    ] as const)(
      'reports nothing for a held job when %s',
      async ([, response]) => {
        vi.mocked(api.cancelJob).mockResolvedValueOnce(response)
        const trackBillingEvent = recordBillingEvents()
        const { cancelJob } = mountJobMenu()
        setCurrentItem(createJobItem({ state: 'held' }))

        await cancelJob()

        expect(api.cancelJob).toHaveBeenCalledWith('job-1')
        expect(queueStoreMock.update).toHaveBeenCalled()
        expect(trackBillingEvent).not.toHaveBeenCalled()
      },
    )

    it('reports nothing when the held job cancel fails', async () => {
      vi.mocked(api.cancelJob).mockRejectedValueOnce(new Error('cancel'))
      const trackBillingEvent = recordBillingEvents()
      const { cancelJob } = mountJobMenu()
      setCurrentItem(createJobItem({ state: 'held' }))

      await expect(cancelJob()).rejects.toThrow('cancel')

      expect(trackBillingEvent).not.toHaveBeenCalled()
    })

    it.for([
      ['with budget hard caps off', true, false],
      ['off Cloud', false, true],
    ] as const)(
      'reports nothing for a held job cancelled %s',
      async ([, isCloud, hardCapsEnabled]) => {
        distribution.isCloud = isCloud
        vi.mocked(useFeatureFlags().flags).workspaceBudgetsHardCapsEnabled =
          hardCapsEnabled
        const trackBillingEvent = recordBillingEvents()
        const { cancelJob } = mountJobMenu()
        setCurrentItem(createJobItem({ state: 'held' }))

        await cancelJob()

        expect(api.cancelJob).toHaveBeenCalledWith('job-1')
        expect(trackBillingEvent).not.toHaveBeenCalled()
      },
    )
  })

  it('still updates queue for uncancellable states', async () => {
    const { cancelJob } = mountJobMenu()
    setCurrentItem(createJobItem({ state: 'completed' }))

    await cancelJob()

    expect(api.cancelJob).not.toHaveBeenCalled()
    expect(queueStoreMock.update).toHaveBeenCalled()
  })

  it('propagates cancel failures from the API', async () => {
    vi.mocked(api.cancelJob).mockRejectedValueOnce(
      new Error('Failed to cancel job'),
    )
    const { cancelJob } = mountJobMenu()
    setCurrentItem(createJobItem({ state: 'running' }))

    await expect(cancelJob()).rejects.toThrow('Failed to cancel job')

    expect(api.cancelJob).toHaveBeenCalledWith('job-1')
    // Queue refresh is skipped when the cancel request itself fails.
    expect(queueStoreMock.update).not.toHaveBeenCalled()
  })

  it('copies error message from failed job entry', async () => {
    const { jobMenuEntries } = mountJobMenu()
    setCurrentItem(
      createJobItem({
        state: 'failed',
        taskRef: {
          errorMessage: 'Something went wrong',
        },
      }),
    )

    await nextTick()
    const entry = findActionEntry(jobMenuEntries.value, 'copy-error')
    await runCommand(entry)

    expect(copyToClipboardMock).toHaveBeenCalledWith('Something went wrong')
  })

  it('reports error via rich dialog when execution_error available', async () => {
    const executionError = {
      prompt_id: 'job-1',
      timestamp: 12345,
      node_id: '5',
      node_type: 'KSampler',
      executed: ['1', '2'],
      exception_message: 'CUDA out of memory',
      exception_type: 'RuntimeError',
      traceback: ['line 1', 'line 2'],
      current_inputs: {},
      current_outputs: {},
    }
    const { jobMenuEntries } = mountJobMenu()
    setCurrentItem(
      createJobItem({
        state: 'failed',
        taskRef: {
          errorMessage: 'CUDA out of memory',
          executionError,
          createTime: 12345,
        },
      }),
    )

    await nextTick()
    const entry = findActionEntry(jobMenuEntries.value, 'report-error')
    await runCommand(entry)

    expect(useDialogService().showExecutionErrorDialog).toHaveBeenCalledTimes(1)
    expect(useDialogService().showExecutionErrorDialog).toHaveBeenCalledWith(
      executionError,
    )
    expect(useDialogService().showErrorDialog).not.toHaveBeenCalled()
  })

  it('falls back to simple error dialog when no execution_error', async () => {
    const { jobMenuEntries } = mountJobMenu()
    setCurrentItem(
      createJobItem({
        state: 'failed',
        taskRef: {
          errorMessage: 'Job failed with error',
        },
      }),
    )

    await nextTick()
    const entry = findActionEntry(jobMenuEntries.value, 'report-error')
    await runCommand(entry)

    expect(useDialogService().showExecutionErrorDialog).not.toHaveBeenCalled()
    expect(useDialogService().showErrorDialog).toHaveBeenCalledExactlyOnceWith(
      new Error('Job failed with error'),
      { reportType: 'queueJobError' },
    )
  })

  it('asks the agent about a failed job from the error group', async () => {
    askAgentPortMock.canAskAgent.value = true
    const { jobMenuEntries } = mountJobMenu()
    setCurrentItem(
      createJobItem({
        state: 'failed',
        taskRef: { jobId: 'job-9', errorMessage: 'CUDA out of memory' },
      }),
    )

    await nextTick()
    const keys = jobMenuEntries.value.map((entry) => entry.key)
    expect(keys.indexOf('ask-agent')).toBe(keys.indexOf('report-error') + 1)
    await runCommand(findActionEntry(jobMenuEntries.value, 'ask-agent'))

    await vi.waitFor(() =>
      expect(askAgentPortMock.askAgentAboutIssues).toHaveBeenCalled(),
    )
    expect(askAgentPortMock.askAgentAboutIssues).toHaveBeenCalledWith(
      expect.objectContaining({
        entryPoint: 'job_failure',
        problems: [
          expect.objectContaining({
            jobId: 'job-9',
            message: 'CUDA out of memory',
          }),
        ],
      }),
      expect.objectContaining({ beforeAttach: expect.any(Function) }),
    )
  })

  it('leaves Ask agent out of the failed job menu when the agent is off', async () => {
    askAgentPortMock.canAskAgent.value = false
    const { jobMenuEntries } = mountJobMenu()
    setCurrentItem(createJobItem({ state: 'failed', taskRef: {} }))

    await nextTick()
    expect(findActionEntry(jobMenuEntries.value, 'ask-agent')).toBeUndefined()
    askAgentPortMock.canAskAgent.value = true
  })

  it('ignores error actions when message missing', async () => {
    const { jobMenuEntries } = mountJobMenu()
    setCurrentItem(
      createJobItem({
        state: 'failed',
        taskRef: { errorMessage: undefined },
      }),
    )

    await nextTick()
    const copyEntry = findActionEntry(jobMenuEntries.value, 'copy-error')
    await runCommand(copyEntry)
    const reportEntry = findActionEntry(jobMenuEntries.value, 'report-error')
    await runCommand(reportEntry)

    expect(copyToClipboardMock).not.toHaveBeenCalled()
    expect(useDialogService().showErrorDialog).not.toHaveBeenCalled()
    expect(useDialogService().showExecutionErrorDialog).not.toHaveBeenCalled()
  })

  const previewCases = [
    {
      label: 'image output',
      flags: { isImage: true },
      expectedNode: 'LoadImage',
      filename: 'foo.png',
      widget: 'image',
      type: 'output',
      expectedWidgetValue: 'bar/foo.png [output]',
    },
    {
      label: 'video output',
      flags: { isVideo: true },
      expectedNode: 'LoadVideo',
      filename: 'foo.mp4',
      widget: 'file',
      type: 'output',
      expectedWidgetValue: 'bar/foo.mp4 [output]',
    },
    {
      label: 'audio output',
      flags: { isAudio: true },
      expectedNode: 'LoadAudio',
      filename: 'foo.wav',
      widget: 'audio',
      type: 'output',
      expectedWidgetValue: 'bar/foo.wav [output]',
    },
    {
      label: 'temp image',
      flags: { isImage: true },
      expectedNode: 'LoadImage',
      filename: 'foo.png',
      widget: 'image',
      type: 'temp',
      // TODO(#14356): Missing-media detection cannot yet verify [temp] paths.
      expectedWidgetValue: 'bar/foo.png [temp]',
    },
    {
      label: 'image output with a missing type',
      flags: { isImage: true },
      expectedNode: 'LoadImage',
      filename: 'foo.png',
      widget: 'image',
      type: '',
      expectedWidgetValue: 'bar/foo.png [output]',
    },
  ] as const

  it.for(previewCases)(
    'adds $label preview loader with the expected annotated path',
    async ({
      flags,
      expectedNode,
      filename,
      widget,
      type,
      expectedWidgetValue,
    }) => {
      const widgetCallback = vi.fn()
      const node = {
        widgets: [{ name: widget, value: null, callback: widgetCallback }],
        graph: { setDirtyCanvas: vi.fn() },
      }
      litegraphServiceMock.addNodeOnGraph.mockReturnValueOnce(node)
      const { jobMenuEntries } = mountJobMenu()
      const preview = {
        filename,
        subfolder: 'bar',
        type,
        url: 'http://asset',
        ...flags,
      }
      setCurrentItem(
        createJobItem({
          state: 'completed',
          taskRef: { previewOutput: preview },
        }),
      )

      await nextTick()
      const entry = findActionEntry(jobMenuEntries.value, 'add-to-current')
      await runCommand(entry)

      expect(litegraphServiceMock.addNodeOnGraph).toHaveBeenCalledWith(
        nodeDefStoreMock.nodeDefsByName[expectedNode],
        { pos: [100, 200] },
      )
      expect(node.widgets.find(({ name }) => name === widget)?.value).toBe(
        expectedWidgetValue,
      )
      expect(widgetCallback).toHaveBeenCalledWith(expectedWidgetValue)
      expect(node.graph.setDirtyCanvas).toHaveBeenCalledWith(true, true)
    },
  )

  it('skips adding node when no loader definition', async () => {
    delete nodeDefStoreMock.nodeDefsByName.LoadImage
    const { jobMenuEntries } = mountJobMenu()
    setCurrentItem(
      createJobItem({
        state: 'completed',
        taskRef: {
          previewOutput: {
            filename: 'foo.png',
            subfolder: '',
            type: 'output',
          },
        },
      }),
    )

    await nextTick()
    const entry = findActionEntry(jobMenuEntries.value, 'add-to-current')
    await runCommand(entry)

    expect(litegraphServiceMock.addNodeOnGraph).not.toHaveBeenCalled()
  })

  it('skips adding node when preview output lacks media flags', async () => {
    const { jobMenuEntries } = mountJobMenu()
    setCurrentItem(
      createJobItem({
        state: 'completed',
        taskRef: {
          previewOutput: {
            filename: 'foo',
            subfolder: 'bar',
            type: 'output',
          },
        },
      }),
    )

    await nextTick()
    const entry = findActionEntry(jobMenuEntries.value, 'add-to-current')
    await runCommand(entry)

    expect(litegraphServiceMock.addNodeOnGraph).not.toHaveBeenCalled()
  })

  it('does not throw when litegraph node creation fails', async () => {
    litegraphServiceMock.addNodeOnGraph.mockReturnValueOnce(null)
    const { jobMenuEntries } = mountJobMenu()
    setCurrentItem(
      createJobItem({
        state: 'completed',
        taskRef: {
          previewOutput: {
            filename: 'foo.png',
            subfolder: '',
            type: 'output',
          },
        },
      }),
    )

    await nextTick()
    const entry = findActionEntry(jobMenuEntries.value, 'add-to-current')
    await expect(runCommand(entry)).resolves.toBeUndefined()

    expect(litegraphServiceMock.addNodeOnGraph).toHaveBeenCalled()
  })

  it('ignores add-to-current entry when preview missing entirely', async () => {
    const { jobMenuEntries } = mountJobMenu()
    setCurrentItem(
      createJobItem({
        state: 'completed',
        taskRef: {},
      }),
    )

    await nextTick()
    const entry = findActionEntry(jobMenuEntries.value, 'add-to-current')
    await runCommand(entry)

    expect(litegraphServiceMock.addNodeOnGraph).not.toHaveBeenCalled()
  })

  it('downloads preview asset when requested', async () => {
    const { jobMenuEntries } = mountJobMenu()
    setCurrentItem(
      createJobItem({
        state: 'completed',
        taskRef: {
          previewOutput: { url: 'https://asset', isImage: true },
        },
      }),
    )

    await nextTick()
    const entry = findActionEntry(jobMenuEntries.value, 'download')
    void runCommand(entry)

    expect(downloadFileMock).toHaveBeenCalledWith('https://asset')
  })

  it('ignores download request when preview missing', async () => {
    const { jobMenuEntries } = mountJobMenu()
    setCurrentItem(
      createJobItem({
        state: 'completed',
        taskRef: {},
      }),
    )

    await nextTick()
    const entry = findActionEntry(jobMenuEntries.value, 'download')
    void runCommand(entry)

    expect(downloadFileMock).not.toHaveBeenCalled()
  })

  it('exports workflow with default filename when prompting disabled', async () => {
    const workflow = { foo: 'bar' }
    getJobWorkflowMock.mockResolvedValue(workflow)
    const { jobMenuEntries } = mountJobMenu()
    setCurrentItem(
      createJobItem({
        id: '7',
        state: 'completed',
      }),
    )

    await nextTick()
    const entry = findActionEntry(jobMenuEntries.value, 'export-workflow')
    await runCommand(entry)

    expect(useDialogService().prompt).not.toHaveBeenCalled()
    expect(downloadBlobMock).toHaveBeenCalledTimes(1)
    const [filename, blob] = downloadBlobMock.mock.calls[0]
    expect(filename).toBe('Job 7.json')
    await expect(blob.text()).resolves.toBe(
      JSON.stringify({ foo: 'bar' }, null, 2),
    )
  })

  it('prompts for filename when setting enabled', async () => {
    vi.mocked(settingStoreMock.get).mockReturnValue(true)
    vi.mocked(useDialogService().prompt).mockResolvedValue('custom-name')
    getJobWorkflowMock.mockResolvedValue({})
    const { jobMenuEntries } = mountJobMenu()
    setCurrentItem(
      createJobItem({
        state: 'completed',
      }),
    )

    await nextTick()
    const entry = findActionEntry(jobMenuEntries.value, 'export-workflow')
    await runCommand(entry)

    expect(useDialogService().prompt).toHaveBeenCalledWith({
      title: expect.stringContaining('workflowService.exportWorkflow'),
      message: expect.stringContaining('workflowService.enterFilename'),
      defaultValue: 'Job job-1.json',
    })
    expect(downloadBlobMock).toHaveBeenCalledExactlyOnceWith(
      'custom-name.json',
      expect.any(Blob),
    )
  })

  it('keeps existing json extension when exporting workflow', async () => {
    vi.mocked(settingStoreMock.get).mockReturnValue(true)
    vi.mocked(useDialogService().prompt).mockResolvedValue('existing.json')
    getJobWorkflowMock.mockResolvedValue({ foo: 'bar' })
    const { jobMenuEntries } = mountJobMenu()
    setCurrentItem(
      createJobItem({
        id: '42',
        state: 'completed',
      }),
    )

    await nextTick()
    const entry = findActionEntry(jobMenuEntries.value, 'export-workflow')
    await runCommand(entry)

    expect(downloadBlobMock).toHaveBeenCalledExactlyOnceWith(
      'existing.json',
      expect.any(Blob),
    )
  })

  it('abandons export when prompt cancelled', async () => {
    vi.mocked(settingStoreMock.get).mockReturnValue(true)
    vi.mocked(useDialogService().prompt).mockResolvedValue('')
    getJobWorkflowMock.mockResolvedValue({})
    const { jobMenuEntries } = mountJobMenu()
    setCurrentItem(
      createJobItem({
        state: 'completed',
      }),
    )

    await nextTick()
    const entry = findActionEntry(jobMenuEntries.value, 'export-workflow')
    await runCommand(entry)

    expect(downloadBlobMock).not.toHaveBeenCalled()
  })

  it('does not refresh queue when delete cancelled', async () => {
    const { jobMenuEntries } = mountJobMenu()
    setCurrentItem(
      createJobItem({
        state: 'completed',
        taskRef: { previewOutput: {} },
      }),
    )

    await nextTick()
    const entry = findActionEntry(jobMenuEntries.value, 'delete')
    await runCommand(entry)

    expect(queueStoreMock.update).not.toHaveBeenCalled()
  })

  it('removes failed job via menu entry', async () => {
    const taskRef = { id: 'task-1' }
    const { jobMenuEntries } = mountJobMenu()
    setCurrentItem(createJobItem({ state: 'failed', taskRef }))

    await nextTick()
    const entry = findActionEntry(jobMenuEntries.value, 'delete')
    await runCommand(entry)

    expect(queueStoreMock.delete).toHaveBeenCalledWith(taskRef)
  })

  it('offers a cancelled job no error actions and removes it', async () => {
    const taskRef = { id: 'task-1' }
    const { jobMenuEntries } = mountJobMenu()
    setCurrentItem(createJobItem({ state: 'cancelled', taskRef }))

    await nextTick()
    const keys = jobMenuEntries.value
      .filter((entry) => !entry.separator)
      .map((entry) => entry.key)
    expect(keys).toEqual(['open-workflow', 'copy-id', 'delete'])

    await runCommand(findActionEntry(jobMenuEntries.value, 'delete'))

    expect(queueStoreMock.delete).toHaveBeenCalledWith(taskRef)
  })

  it('ignores failed job delete when taskRef missing', async () => {
    const { jobMenuEntries } = mountJobMenu()
    setCurrentItem(createJobItem({ state: 'failed' }))

    await nextTick()
    const entry = findActionEntry(jobMenuEntries.value, 'delete')
    await runCommand(entry)

    expect(queueStoreMock.delete).not.toHaveBeenCalled()
  })

  it('omits inspect handler when callback missing', async () => {
    const { jobMenuEntries } = mountJobMenu()
    setCurrentItem(
      createJobItem({
        state: 'completed',
        taskRef: { previewOutput: {} },
      }),
    )

    await nextTick()
    const inspectEntry = findActionEntry(jobMenuEntries.value, 'inspect-asset')
    expect(inspectEntry?.command).toBeUndefined()
    expect(inspectEntry?.disabled).toBe(true)
  })

  it('omits delete asset entry when no preview exists', async () => {
    const { jobMenuEntries } = mountJobMenu()
    setCurrentItem(createJobItem({ state: 'completed', taskRef: {} }))

    await nextTick()
    expect(
      findActionEntry(jobMenuEntries.value, 'inspect-asset')?.disabled,
    ).toBe(true)
    expect(
      findActionEntry(jobMenuEntries.value, 'add-to-current')?.disabled,
    ).toBe(true)
    expect(findActionEntry(jobMenuEntries.value, 'download')?.disabled).toBe(
      true,
    )
    expect(jobMenuEntries.value.some((entry) => entry.key === 'delete')).toBe(
      false,
    )
  })

  describe('How it was made', () => {
    const COMPLETED_KEYS = [
      'inspect-asset',
      'add-to-current',
      'download',
      'd1',
      'open-workflow',
      'export-workflow',
      'd2',
      'copy-id',
    ]
    const previewed = {
      previewOutput: { filename: 'made.png' },
      job: { preview_output: { asset_id: 'listed-asset' } },
    }

    const menuKeys = (item: Partial<TestJobListItem>) => {
      const { jobMenuEntries } = mountJobMenu(vi.fn())
      setCurrentItem(createJobItem(item))
      return jobMenuEntries.value.map((entry) => entry.key)
    }

    it('sits under Inspect asset and opens the output the row previews', async () => {
      vi.mocked(useFeatureFlags().flags).lineagePanelEnabled = true
      const openJobPreview = vi
        .spyOn(useNodeOutputDetailsStore(), 'openJobPreview')
        .mockResolvedValue()
      const { jobMenuEntries } = mountJobMenu(vi.fn())
      setCurrentItem(createJobItem({ taskRef: previewed }))

      expect(jobMenuEntries.value.map((entry) => entry.key)).toEqual(
        COMPLETED_KEYS.toSpliced(1, 0, 'how-it-was-made'),
      )
      await runCommand(findActionEntry(jobMenuEntries.value, 'how-it-was-made'))

      expect(openJobPreview).toHaveBeenCalledExactlyOnceWith(previewed)
    })

    it('leaves the menu as it was with the flag off', () => {
      expect(menuKeys({ taskRef: previewed })).toEqual(COMPLETED_KEYS)
    })

    it.for([
      { name: 'a run without an output', item: { taskRef: {} } },
      {
        name: 'a run that only made text',
        item: { taskRef: { ...previewed, previewOutput: { filename: '' } } },
      },
      {
        name: 'a run whose preview file has no asset in the list',
        item: { taskRef: { ...previewed, job: { preview_output: {} } } },
      },
      {
        name: 'a running job',
        item: { state: 'running', taskRef: previewed },
      },
      { name: 'a failed job', item: { state: 'failed', taskRef: previewed } },
      {
        name: 'a cancelled job',
        item: { state: 'cancelled', taskRef: previewed },
      },
    ] as const)('is not offered for $name', ({ item }) => {
      vi.mocked(useFeatureFlags().flags).lineagePanelEnabled = true

      expect(menuKeys(item)).not.toContain('how-it-was-made')
    })
  })

  it('returns failed menu entries with error actions', async () => {
    const { jobMenuEntries } = mountJobMenu()
    setCurrentItem(
      createJobItem({
        state: 'failed',
        taskRef: { errorMessage: 'Some error' },
      }),
    )

    await nextTick()
    expect(jobMenuEntries.value.map((entry) => entry.key)).toEqual([
      'open-workflow',
      'd1',
      'copy-id',
      'copy-error',
      'report-error',
      'ask-agent',
      'd2',
      'delete',
    ])
  })

  it('returns active job entries with cancel option', async () => {
    const { jobMenuEntries } = mountJobMenu()
    setCurrentItem(createJobItem({ state: 'running' }))

    await nextTick()
    expect(jobMenuEntries.value.map((entry) => entry.key)).toEqual([
      'open-workflow',
      'd1',
      'copy-id',
      'd2',
      'cancel-job',
    ])
  })

  it('provides pending job entries and triggers cancel action', async () => {
    const { jobMenuEntries } = mountJobMenu()
    setCurrentItem(createJobItem({ state: 'pending' }))

    await nextTick()
    expect(jobMenuEntries.value.map((entry) => entry.key)).toEqual([
      'open-workflow',
      'd1',
      'copy-id',
      'd2',
      'cancel-job',
    ])
    const cancelEntry = findActionEntry(jobMenuEntries.value, 'cancel-job')
    await runCommand(cancelEntry)

    expect(api.cancelJob).toHaveBeenCalledWith('job-1')
    expect(queueStoreMock.update).toHaveBeenCalled()
  })

  it('returns empty menu when no job selected', async () => {
    const { jobMenuEntries } = mountJobMenu()
    setCurrentItem(null)

    await nextTick()
    expect(jobMenuEntries.value).toEqual([])
  })

  it.for([
    ['viewer in project', listProjectsByRole.viewer, 'proj-studio', false],
    ['editor in project', listProjectsByRole.editor, 'proj-studio', true],
    [
      'project_admin in project',
      listProjectsByRole.projectAdmin,
      'proj-studio',
      true,
    ],
    [
      'workspace_admin in project',
      listProjectsByRole.workspaceAdmin,
      'proj-studio',
      true,
    ],
    ['owner in project', listProjectsByRole.owner, 'proj-studio', true],
    [
      'viewer in default project',
      listProjectsByRole.viewer,
      'proj-default',
      true,
    ],
    ['projects off', null, null, true],
  ] as const)(
    'gates cancel and remove job menu entries by project.queue permission for %s',
    async ([, response, projectId, expected]) => {
      try {
        if (response) {
          vi.spyOn(projectsApi, 'list').mockResolvedValueOnce(response)
          const store = useProjectsStore()
          await store.load()
          store.select(projectId)
        }
        const { jobMenuEntries } = mountJobMenu()

        setCurrentItem(
          createJobItem({
            state: 'running',
            taskRef:
              projectId === 'proj-studio'
                ? { job: { can_cancel: expected, can_delete: expected } }
                : undefined,
          }),
        )
        await nextTick()
        const cancelEntry = jobMenuEntries.value.find(
          (entry) => entry.key === 'cancel-job',
        )
        expect(cancelEntry?.visible !== false).toBe(expected)

        setCurrentItem(
          createJobItem({
            state: 'failed',
            taskRef:
              projectId === 'proj-studio'
                ? { job: { can_cancel: expected, can_delete: expected } }
                : undefined,
          }),
        )
        await nextTick()
        const deleteEntry = jobMenuEntries.value.find(
          (entry) => entry.key === 'delete',
        )
        expect(deleteEntry?.visible !== false).toBe(expected)
      } finally {
        setSelectedProjectId(undefined)
      }
    },
  )

  it.for([
    ['frozen editor', 'editor', true, true],
    ['frozen viewer', 'viewer', false, false],
  ] as const)(
    'gates cancel while hiding delete for a %s',
    async ([, role, canCancelRuns, expectedCancelVisible]) => {
      try {
        vi.spyOn(projectsApi, 'list').mockResolvedValueOnce({
          ...listProjectsAtLimit,
          projects: [
            listProjectsAtLimit.projects[0],
            { ...frozenProject, my_role: role, can_cancel_runs: canCancelRuns },
          ],
        })
        const store = useProjectsStore()
        await store.load()
        store.select(frozenProject.id)
        const { jobMenuEntries } = mountJobMenu()

        setCurrentItem(
          createJobItem({
            state: 'running',
            taskRef: {
              job: { can_cancel: canCancelRuns, can_delete: false },
            },
          }),
        )
        await nextTick()
        const cancelEntry = jobMenuEntries.value.find(
          (entry) => entry.key === 'cancel-job',
        )
        expect(cancelEntry).toBeDefined()
        expect(cancelEntry?.visible !== false).toBe(expectedCancelVisible)

        setCurrentItem(
          createJobItem({
            state: 'failed',
            taskRef: {
              job: { can_cancel: canCancelRuns, can_delete: false },
            },
          }),
        )
        await nextTick()
        const deleteEntry = jobMenuEntries.value.find(
          (entry) => entry.key === 'delete',
        )
        expect(deleteEntry).toBeDefined()
        expect(deleteEntry?.visible !== false).toBe(false)
      } finally {
        setSelectedProjectId(undefined)
      }
    },
  )

  it('hides cancel-job for a runner project with can_cancel_runs false', async () => {
    try {
      vi.spyOn(projectsApi, 'list').mockResolvedValueOnce(
        listProjectsByRole.runner,
      )
      const store = useProjectsStore()
      await store.load()
      store.select('proj-studio')
      const { jobMenuEntries } = mountJobMenu()

      setCurrentItem(createJobItem({ state: 'running' }))
      await nextTick()
      const cancelEntry = jobMenuEntries.value.find(
        (entry) => entry.key === 'cancel-job',
      )
      expect(cancelEntry).toBeDefined()
      expect(cancelEntry?.visible !== false).toBe(false)
    } finally {
      setSelectedProjectId(undefined)
    }
  })

  it.for([
    [
      'editor on own running job',
      listProjectsByRole.editor,
      'proj-studio',
      'running',
      { can_cancel: true, can_delete: true },
      'cancel-job',
      true,
    ],
    [
      'editor on another member running job',
      listProjectsByRole.editor,
      'proj-studio',
      'running',
      { can_cancel: false, can_delete: false },
      'cancel-job',
      false,
    ],
    [
      'project admin on another member running job',
      listProjectsByRole.projectAdmin,
      'proj-studio',
      'running',
      { can_cancel: true, can_delete: false },
      'cancel-job',
      true,
    ],
    [
      'editor on own failed job',
      listProjectsByRole.editor,
      'proj-studio',
      'failed',
      { can_cancel: true, can_delete: true },
      'delete',
      true,
    ],
    [
      'editor on another member failed job',
      listProjectsByRole.editor,
      'proj-studio',
      'failed',
      { can_cancel: false, can_delete: false },
      'delete',
      false,
    ],
    [
      'editor on another member cancelled job',
      listProjectsByRole.editor,
      'proj-studio',
      'cancelled',
      { can_cancel: false, can_delete: false },
      'delete',
      false,
    ],
    [
      'viewer with explicit can_cancel true overrides read-only project',
      listProjectsByRole.viewer,
      'proj-studio',
      'running',
      { can_cancel: true, can_delete: false },
      'cancel-job',
      true,
    ],
    [
      'projects off honors explicit can_cancel false',
      null,
      null,
      'running',
      { can_cancel: false, can_delete: false },
      'cancel-job',
      false,
    ],
    [
      'projects off defaults to true when can_cancel is absent',
      null,
      null,
      'running',
      {},
      'cancel-job',
      true,
    ],
  ] as const)(
    'gates per-job cancel and delete menu items for %s',
    async ([, response, projectId, state, job, entryKey, expected]) => {
      try {
        if (response) {
          vi.spyOn(projectsApi, 'list').mockResolvedValueOnce(response)
          const store = useProjectsStore()
          await store.load()
          store.select(projectId)
        }
        const { jobMenuEntries } = mountJobMenu()

        setCurrentItem(
          createJobItem({
            state,
            taskRef: { job },
          }),
        )
        await nextTick()
        const entry = jobMenuEntries.value.find((e) => e.key === entryKey)
        expect(entry?.visible !== false).toBe(expected)
      } finally {
        setSelectedProjectId(undefined)
      }
    },
  )
})
