import type { ExecutedWsMessage } from '@comfyorg/api-client/executionTypes'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import { fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, ref } from 'vue'
import type { Ref } from 'vue'

import { useAppMode } from '@/composables/useAppMode'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useLinearOutputStore } from '@/renderer/extensions/linearMode/linearOutputStore'
import { api as apiTarget } from '@/scripts/api'
import { useAppModeStore } from '@/stores/appModeStore'
import { useExecutionStore } from '@/stores/executionStore'
import { useJobPreviewStore } from '@/stores/jobPreviewStore'

vi.mock(import('@/platform/assets/adapters/outputAssetMappers'), { spy: true })

vi.mock(import('@/composables/useAppMode'))

vi.mock(import('@/scripts/api'))

beforeEach(() => {
  vi.mocked(apiTarget.apiURL).mockImplementation((path) => path)
})

function setJobWorkflowPath(jobId: string, path: string) {
  const next = new Map(useExecutionStore().jobIdToSessionWorkflowPath)
  next.set(jobId, path)
  useExecutionStore().jobIdToSessionWorkflowPath = next
}

function setLiveJobs(...jobIds: string[]) {
  useExecutionStore().queuedJobs = Object.fromEntries(
    jobIds.map((jobId) => [jobId, { nodes: {} }]),
  )
}

function makeExecutedDetail(
  promptId: string,
  images: Array<Record<string, string>> = [
    { filename: 'out.png', subfolder: '', type: 'output' },
  ],
  nodeId = '1',
): ExecutedWsMessage {
  return {
    prompt_id: promptId,
    node: nodeId,
    display_node: nodeId,
    output: { images },
  }
}

describe('linearOutputStore', () => {
  let isAppModeRef: Ref<boolean>

  beforeEach(() => {
    isAppModeRef = ref(true)
    useAppMode().isAppMode = computed(() => isAppModeRef.value)
    useExecutionStore().activeJobId = null
    setLiveJobs()
    useJobPreviewStore().clearAllPreviews()
    useWorkflowStore().activeWorkflow = fromPartial({
      path: 'workflows/test-workflow.json',
    })
    useExecutionStore().jobIdToSessionWorkflowPath = new Map()
    useAppModeStore().selectedOutputs = []
  })

  it('creates a skeleton item when a job starts', () => {
    const store = useLinearOutputStore()
    store.onJobStart('job-1')

    expect(store.inProgressItems).toHaveLength(1)
    expect(store.inProgressItems[0].state).toBe('skeleton')
    expect(store.inProgressItems[0].jobId).toBe('job-1')
  })

  it('auto-selects skeleton on first job start when no selection', () => {
    const store = useLinearOutputStore()
    setJobWorkflowPath('job-1', 'workflows/test-workflow.json')
    store.onJobStart('job-1')

    expect(store.selectedId).toBe(`slot:${store.inProgressItems[0].id}`)
  })

  it('transitions to latent on preview', () => {
    const store = useLinearOutputStore()
    setJobWorkflowPath('job-1', 'workflows/test-workflow.json')
    store.onJobStart('job-1')

    const itemId = store.inProgressItems[0].id
    store.onLatentPreview('job-1', 'blob:preview')
    vi.advanceTimersByTime(16)

    expect(store.inProgressItems[0].state).toBe('latent')
    expect(store.inProgressItems[0].latentPreviewUrl).toBe('blob:preview')
    expect(store.selectedId).toBe(`slot:${itemId}`)
  })

  it('ignores latent preview for other jobs', () => {
    const store = useLinearOutputStore()
    store.onJobStart('job-1')

    store.onLatentPreview('job-other', 'blob:preview')

    expect(store.inProgressItems[0].state).toBe('skeleton')
  })

  it('resumes a refocused job in its existing slot', () => {
    const store = useLinearOutputStore()
    store.onJobStart('job-1')
    store.onJobStart('job-2')
    store.onJobStart('job-1')

    expect(store.inProgressItems.map((i) => i.jobId)).toEqual([
      'job-2',
      'job-1',
    ])
  })

  it('transitions to image on executed event', () => {
    const store = useLinearOutputStore()
    store.onJobStart('job-1')

    store.onNodeExecuted('job-1', makeExecutedDetail('job-1'))

    const imageItems = store.inProgressItems.filter((i) => i.state === 'image')
    expect(imageItems).toHaveLength(1)
    expect(imageItems[0].output).toBeDefined()
  })

  it('does not create trailing skeleton after executed output', () => {
    const store = useLinearOutputStore()
    store.onJobStart('job-1')

    store.onNodeExecuted('job-1', makeExecutedDetail('job-1'))

    expect(store.inProgressItems).toHaveLength(1)
    expect(store.inProgressItems[0].state).toBe('image')
  })

  it('handles multi-output executed events', () => {
    const store = useLinearOutputStore()
    store.onJobStart('job-1')

    store.onNodeExecuted(
      'job-1',
      makeExecutedDetail('job-1', [
        { filename: 'a.png', subfolder: '', type: 'output' },
        { filename: 'b.png', subfolder: '', type: 'output' },
      ]),
    )

    const imageItems = store.inProgressItems.filter((i) => i.state === 'image')
    expect(imageItems).toHaveLength(2)
  })

  it('removes slots when job ends without image outputs', () => {
    const store = useLinearOutputStore()
    store.onJobStart('job-1')
    expect(store.inProgressItems).toHaveLength(1)

    store.onJobComplete('job-1')

    expect(store.inProgressItems).toHaveLength(0)
    expect(store.pendingResolve.size).toBe(0)
  })

  it('adds to pendingResolve when job completes with images', () => {
    const store = useLinearOutputStore()
    store.onJobStart('job-1')

    store.onNodeExecuted('job-1', makeExecutedDetail('job-1'))

    store.onJobComplete('job-1')

    expect(store.inProgressItems.length).toBeGreaterThan(0)
    expect(store.pendingResolve.has('job-1')).toBe(true)
  })

  it('removes items when history resolves', () => {
    const store = useLinearOutputStore()
    store.onJobStart('job-1')

    store.onNodeExecuted('job-1', makeExecutedDetail('job-1'))

    store.onJobComplete('job-1')
    expect(store.inProgressItems.length).toBeGreaterThan(0)

    store.resolveIfReady('job-1', true)

    expect(store.inProgressItems).toHaveLength(0)
    expect(store.pendingResolve.has('job-1')).toBe(false)
  })

  it('does not resolve if history has not arrived', () => {
    const store = useLinearOutputStore()
    store.onJobStart('job-1')

    store.onNodeExecuted('job-1', makeExecutedDetail('job-1'))

    store.onJobComplete('job-1')

    store.resolveIfReady('job-1', false)

    expect(store.inProgressItems.length).toBeGreaterThan(0)
    expect(store.pendingResolve.has('job-1')).toBe(true)
  })

  it('does not auto-select when user is browsing history', () => {
    const store = useLinearOutputStore()

    store.select('history:asset-2:0')

    store.onJobStart('job-1')

    expect(store.selectedId).toBe('history:asset-2:0')

    store.onLatentPreview('job-1', 'blob:preview')

    expect(store.selectedId).toBe('history:asset-2:0')
  })

  it('auto-selects on new job when following latest', () => {
    const store = useLinearOutputStore()

    store.selectAsLatest('history:asset-1:0')

    setJobWorkflowPath('job-1', 'workflows/test-workflow.json')
    store.onJobStart('job-1')

    expect(store.selectedId?.startsWith('slot:')).toBe(true)
  })

  it('does not auto-select on new job when browsing history', () => {
    const store = useLinearOutputStore()
    store.onJobStart('job-1')

    store.select('history:asset-1:0')

    store.onJobStart('job-2')

    expect(store.selectedId).toBe('history:asset-1:0')
  })

  it('falls back selection when selected item is removed', () => {
    const store = useLinearOutputStore()
    setJobWorkflowPath('job-1', 'workflows/test-workflow.json')
    store.onJobStart('job-1')
    const firstId = `slot:${store.inProgressItems[0].id}`
    expect(store.selectedId).toBe(firstId)

    store.onJobComplete('job-1')

    expect(
      store.selectedId,
      'a job that completes without images leaves its skeleton nothing to fall back to',
    ).toBeNull()
  })

  it('creates skeleton on-demand when latent arrives after execute', () => {
    const store = useLinearOutputStore()
    store.onJobStart('job-1')
    store.onNodeExecuted('job-1', makeExecutedDetail('job-1'))

    expect(
      store.inProgressItems.filter((i) => i.state === 'skeleton'),
    ).toHaveLength(0)

    store.onLatentPreview('job-1', 'blob:next')
    vi.advanceTimersByTime(16)

    expect(store.inProgressItems[0].state).toBe('latent')
    expect(store.inProgressItems[0].latentPreviewUrl).toBe('blob:next')
    expect(store.inProgressItems).toHaveLength(2)
  })

  it('handles execute without prior skeleton (no latent preview)', () => {
    const store = useLinearOutputStore()
    store.onJobStart('job-1')

    store.onNodeExecuted('job-1', makeExecutedDetail('job-1'))
    expect(
      store.inProgressItems,
      'the first execution turns the initial skeleton into its image',
    ).toHaveLength(1)

    store.onNodeExecuted(
      'job-1',
      makeExecutedDetail('job-1', [
        { filename: 'b.png', subfolder: '', type: 'output' },
      ]),
    )

    const images = store.inProgressItems.filter((i) => i.state === 'image')
    expect(images).toHaveLength(2)
  })

  it('does not fall back selection to items of an earlier job that never completed', () => {
    const store = useLinearOutputStore()
    setJobWorkflowPath('job-1', 'workflows/test-workflow.json')
    setJobWorkflowPath('job-2', 'workflows/test-workflow.json')

    store.onJobStart('job-1')
    store.onNodeExecuted('job-1', makeExecutedDetail('job-1'))

    store.onJobStart('job-2')
    store.onNodeExecuted('job-2', makeExecutedDetail('job-2'))
    const job2Image = store.inProgressItems.find(
      (i) => i.jobId === 'job-2' && i.state === 'image',
    )
    expect(store.selectedId).toBe(`slot:${job2Image?.id}`)
    store.onJobComplete('job-2')

    store.resolveIfReady('job-2', true)

    expect(
      store.selectedId,
      'cleared for the history to take over, not fallen back to job-1',
    ).toBeNull()
  })

  it('transitions to latent via previews watcher', async () => {
    const { nextTick } = await import('vue')
    const store = useLinearOutputStore()

    setJobWorkflowPath('job-1', 'workflows/test-workflow.json')
    useExecutionStore().activeJobId = 'job-1'
    await nextTick()

    expect(store.inProgressItems).toHaveLength(1)
    expect(store.inProgressItems[0].state).toBe('skeleton')

    useJobPreviewStore().setPreviewUrl('job-1', 'blob:preview-1', 'node-1')
    await nextTick()
    vi.advanceTimersByTime(16)

    expect(store.inProgressItems[0].state).toBe('latent')
    expect(store.inProgressItems[0].latentPreviewUrl).toBe('blob:preview-1')
  })

  it('completes previous job on direct job transition', async () => {
    const { nextTick } = await import('vue')
    const store = useLinearOutputStore()

    setJobWorkflowPath('job-1', 'workflows/test-workflow.json')
    setLiveJobs('job-1')
    useExecutionStore().activeJobId = 'job-1'
    await nextTick()

    store.onNodeExecuted('job-1', makeExecutedDetail('job-1'))

    setJobWorkflowPath('job-2', 'workflows/test-workflow.json')
    setLiveJobs('job-2')
    useExecutionStore().activeJobId = 'job-2'
    await nextTick()

    expect(store.pendingResolve.has('job-1')).toBe(true)
    expect(store.inProgressItems.some((i) => i.jobId === 'job-2')).toBe(true)
  })

  it('two sequential runs: selection clears after each resolve', () => {
    const store = useLinearOutputStore()
    setJobWorkflowPath('job-1', 'workflows/test-workflow.json')
    setJobWorkflowPath('job-2', 'workflows/test-workflow.json')

    store.onJobStart('job-1')
    store.onNodeExecuted('job-1', makeExecutedDetail('job-1'))
    store.onNodeExecuted(
      'job-1',
      makeExecutedDetail('job-1', [
        { filename: 'b.png', subfolder: '', type: 'output' },
      ]),
    )
    store.onNodeExecuted(
      'job-1',
      makeExecutedDetail('job-1', [
        { filename: 'c.png', subfolder: '', type: 'output' },
      ]),
    )

    const run1Images = store.inProgressItems.filter((i) => i.state === 'image')
    expect(run1Images).toHaveLength(3)

    store.onJobComplete('job-1')
    store.resolveIfReady('job-1', true)
    expect(store.selectedId).toBeNull()
    expect(store.inProgressItems).toHaveLength(0)

    store.selectAsLatest('history:asset-run1:0')

    store.onJobStart('job-2')
    store.onNodeExecuted('job-2', makeExecutedDetail('job-2'))
    store.onNodeExecuted(
      'job-2',
      makeExecutedDetail('job-2', [
        { filename: 'e.png', subfolder: '', type: 'output' },
      ]),
    )
    store.onNodeExecuted(
      'job-2',
      makeExecutedDetail('job-2', [
        { filename: 'f.png', subfolder: '', type: 'output' },
      ]),
    )

    const run2Images = store.inProgressItems.filter((i) => i.state === 'image')
    expect(run2Images).toHaveLength(3)
    expect(store.selectedId, "run 2's latest output, not run 1's").toBe(
      `slot:${run2Images[0].id}`,
    )

    store.onJobComplete('job-2')
    store.resolveIfReady('job-2', true)

    expect(
      store.selectedId,
      'cleared for the history to take over, not left on a stale item',
    ).toBeNull()
    expect(store.inProgressItems).toHaveLength(0)
  })

  it('keeps items visible across multiple resolveIfReady calls until loaded', () => {
    const store = useLinearOutputStore()
    store.onJobStart('job-1')
    store.onNodeExecuted('job-1', makeExecutedDetail('job-1'))
    store.onNodeExecuted(
      'job-1',
      makeExecutedDetail('job-1', [
        { filename: 'b.png', subfolder: '', type: 'output' },
      ]),
    )
    store.onJobComplete('job-1')

    store.resolveIfReady('job-1', false)
    expect(store.inProgressItems).toHaveLength(2)
    expect(store.pendingResolve.has('job-1')).toBe(true)

    store.resolveIfReady('job-1', false)
    expect(store.inProgressItems).toHaveLength(2)

    store.resolveIfReady('job-1', true)
    expect(store.inProgressItems).toHaveLength(0)
    expect(store.pendingResolve.has('job-1')).toBe(false)
  })

  it('does not remove in-progress items while history outputs are loading', () => {
    const store = useLinearOutputStore()
    store.onJobStart('job-1')
    store.onNodeExecuted('job-1', makeExecutedDetail('job-1'))
    store.onNodeExecuted(
      'job-1',
      makeExecutedDetail('job-1', [
        { filename: 'b.png', subfolder: '', type: 'output' },
      ]),
    )
    store.onNodeExecuted(
      'job-1',
      makeExecutedDetail('job-1', [
        { filename: 'c.png', subfolder: '', type: 'output' },
      ]),
    )
    store.onJobComplete('job-1')

    const itemCount = store.inProgressItems.length
    expect(itemCount).toBe(3)

    store.resolveIfReady('job-1', false)
    expect(store.inProgressItems).toHaveLength(itemCount)

    store.resolveIfReady('job-1', true)
    expect(store.inProgressItems).toHaveLength(0)
  })

  it('discards latent previews for already-executed nodes', () => {
    const store = useLinearOutputStore()
    store.onJobStart('job-1')

    store.onLatentPreview('job-1', 'blob:node1-latent', '1')
    vi.advanceTimersByTime(16)
    store.onNodeExecuted('job-1', makeExecutedDetail('job-1', undefined, '1'))

    store.onLatentPreview('job-1', 'blob:node1-stale', '1')
    vi.advanceTimersByTime(16)

    expect(
      store.inProgressItems.filter((i) => i.state === 'latent'),
    ).toHaveLength(0)
  })

  it('accepts latent previews for new nodes after prior node executed', () => {
    const store = useLinearOutputStore()
    store.onJobStart('job-1')

    store.onNodeExecuted('job-1', makeExecutedDetail('job-1', undefined, '1'))

    store.onLatentPreview('job-1', 'blob:node2-latent', '2')
    vi.advanceTimersByTime(16)

    expect(
      store.inProgressItems.filter((i) => i.state === 'latent'),
    ).toHaveLength(1)
    expect(store.inProgressItems[0].latentPreviewUrl).toBe('blob:node2-latent')
  })

  it('cancels pending RAF when a node executes', () => {
    const store = useLinearOutputStore()
    store.onJobStart('job-1')

    store.onLatentPreview('job-1', 'blob:node1-latent')
    store.onNodeExecuted('job-1', makeExecutedDetail('job-1', undefined, '1'))
    vi.advanceTimersByTime(16)

    expect(
      store.inProgressItems.filter((i) => i.state === 'latent'),
    ).toHaveLength(0)
    expect(
      store.inProgressItems.filter((i) => i.state === 'image'),
    ).toHaveLength(1)
  })

  it('discards latent previews arriving after job completion', () => {
    const store = useLinearOutputStore()
    store.onJobStart('job-1')
    store.onNodeExecuted('job-1', makeExecutedDetail('job-1'))

    store.onLatentPreview('job-1', 'blob:late')
    store.onJobComplete('job-1')

    vi.advanceTimersByTime(16)

    expect(
      store.inProgressItems.filter((i) => i.state === 'latent'),
    ).toHaveLength(0)
  })

  it('discards latent previews for completed job after RAF', () => {
    const store = useLinearOutputStore()
    store.onJobStart('job-1')
    store.onNodeExecuted('job-1', makeExecutedDetail('job-1'))
    store.onJobComplete('job-1')

    store.onLatentPreview('job-1', 'blob:very-late')
    vi.advanceTimersByTime(16)

    expect(
      store.inProgressItems.filter((i) => i.state === 'latent'),
    ).toHaveLength(0)
  })

  it('ignores executed events for other jobs', () => {
    const store = useLinearOutputStore()
    store.onJobStart('job-1')

    store.onNodeExecuted('job-other', makeExecutedDetail('job-other'))

    expect(store.inProgressItems.every((i) => i.state === 'skeleton')).toBe(
      true,
    )
  })

  it('preserves in-progress items when leaving app mode', async () => {
    const { nextTick } = await import('vue')
    const store = useLinearOutputStore()

    store.onJobStart('job-1')
    store.onNodeExecuted('job-1', makeExecutedDetail('job-1'))
    store.select('slot:some-id')
    expect(store.inProgressItems.length).toBeGreaterThan(0)

    isAppModeRef.value = false
    await nextTick()

    expect(store.inProgressItems.length).toBeGreaterThan(0)
    expect(store.selectedId).toBe('slot:some-id')
  })

  it('completes stale tracked job when re-entering app mode', async () => {
    const { nextTick } = await import('vue')
    const store = useLinearOutputStore()

    setJobWorkflowPath('job-1', 'workflows/test-workflow.json')
    useExecutionStore().activeJobId = 'job-1'
    await nextTick()

    store.onNodeExecuted('job-1', makeExecutedDetail('job-1'))

    isAppModeRef.value = false
    await nextTick()
    useExecutionStore().activeJobId = null
    await nextTick()

    isAppModeRef.value = true
    await nextTick()

    expect(store.pendingResolve.has('job-1')).toBe(true)
  })

  it('recovers latent preview when re-entering app mode', async () => {
    const { nextTick } = await import('vue')
    const store = useLinearOutputStore()

    setJobWorkflowPath('job-1', 'workflows/test-workflow.json')
    useExecutionStore().activeJobId = 'job-1'
    await nextTick()

    store.onNodeExecuted('job-1', makeExecutedDetail('job-1'))
    expect(store.inProgressItems[0].state).toBe('image')

    isAppModeRef.value = false
    await nextTick()
    useJobPreviewStore().setPreviewUrl(
      'job-1',
      'blob:preview-while-away',
      'node-2',
    )
    await nextTick()

    isAppModeRef.value = true
    await nextTick()
    vi.advanceTimersByTime(16)

    const latentItems = store.inProgressItems.filter(
      (i) => i.state === 'latent',
    )
    expect(latentItems).toHaveLength(1)
    expect(latentItems[0].latentPreviewUrl).toBe('blob:preview-while-away')
  })

  it('does not show in-progress items from another workflow', () => {
    const store = useLinearOutputStore()

    useWorkflowStore().activeWorkflow = fromPartial({
      path: 'workflows/app-a.json',
    })
    setJobWorkflowPath('job-1', 'workflows/app-a.json')
    store.onJobStart('job-1')

    useWorkflowStore().activeWorkflow = fromPartial({
      path: 'workflows/app-b.json',
    })
    expect(store.activeWorkflowInProgressItems).toHaveLength(0)

    useWorkflowStore().activeWorkflow = fromPartial({
      path: 'workflows/app-a.json',
    })
    expect(store.activeWorkflowInProgressItems).toHaveLength(1)
    expect(store.activeWorkflowInProgressItems[0].jobId).toBe('job-1')
  })

  it('uses executionStore path map for workflow scoping', () => {
    const store = useLinearOutputStore()

    setJobWorkflowPath('job-1', 'workflows/app-a.json')
    setJobWorkflowPath('job-2', 'workflows/app-a.json')

    useWorkflowStore().activeWorkflow = fromPartial({
      path: 'workflows/app-b.json',
    })

    store.onJobStart('job-1')
    store.onJobStart('job-2')

    expect(store.activeWorkflowInProgressItems).toHaveLength(0)

    useWorkflowStore().activeWorkflow = fromPartial({
      path: 'workflows/app-a.json',
    })
    expect(store.activeWorkflowInProgressItems).toHaveLength(2)
  })

  it('scopes in-progress items per workflow with concurrent jobs', () => {
    const store = useLinearOutputStore()

    useWorkflowStore().activeWorkflow = fromPartial({
      path: 'workflows/app-a.json',
    })
    setJobWorkflowPath('job-1', 'workflows/app-a.json')
    store.onJobStart('job-1')
    store.onLatentPreview('job-1', 'blob:dog')
    vi.advanceTimersByTime(16)

    useWorkflowStore().activeWorkflow = fromPartial({
      path: 'workflows/app-b.json',
    })
    setJobWorkflowPath('job-2', 'workflows/app-b.json')

    store.onJobComplete('job-1')
    store.onJobStart('job-2')
    store.onLatentPreview('job-2', 'blob:landscape')
    vi.advanceTimersByTime(16)

    const items = store.activeWorkflowInProgressItems
    expect(items).toHaveLength(1)
    expect(items[0].jobId).toBe('job-2')
    expect(items[0].latentPreviewUrl).toBe('blob:landscape')
  })

  it('skips output items for nodes not in selectedOutputs', () => {
    useAppModeStore().selectedOutputs = [toNodeId('2')]
    const store = useLinearOutputStore()
    store.onJobStart('job-1')

    store.onNodeExecuted('job-1', makeExecutedDetail('job-1', undefined, '1'))

    expect(
      store.inProgressItems.filter((i) => i.state === 'image'),
      'a node outside selectedOutputs does not consume the skeleton',
    ).toHaveLength(0)

    store.onNodeExecuted(
      'job-1',
      makeExecutedDetail(
        'job-1',
        [{ filename: 'out.png', subfolder: '', type: 'output' }],
        '2',
      ),
    )

    const imageItems = store.inProgressItems.filter((i) => i.state === 'image')
    expect(imageItems).toHaveLength(1)
    expect(imageItems[0].output?.nodeId).toBe('2')
  })

  it('does not auto-select for jobs belonging to another workflow', () => {
    const store = useLinearOutputStore()

    useWorkflowStore().activeWorkflow = fromPartial({
      path: 'workflows/app-b.json',
    })
    store.selectAsLatest('history:asset-b:0')

    setJobWorkflowPath('job-1', 'workflows/app-a.json')
    store.onJobStart('job-1')

    expect(store.selectedId).toBe('history:asset-b:0')
  })

  it('auto-selects for jobs belonging to the active workflow', () => {
    const store = useLinearOutputStore()

    useWorkflowStore().activeWorkflow = fromPartial({
      path: 'workflows/app-a.json',
    })
    store.selectAsLatest('history:asset-a:0')

    setJobWorkflowPath('job-1', 'workflows/app-a.json')
    store.onJobStart('job-1')

    expect(store.selectedId?.startsWith('slot:')).toBe(true)
  })

  it('ignores execution events when not in app mode', async () => {
    const { nextTick } = await import('vue')
    const store = useLinearOutputStore()

    isAppModeRef.value = false
    await nextTick()

    useExecutionStore().activeJobId = 'job-1'
    await nextTick()

    expect(store.inProgressItems).toHaveLength(0)
  })

  describe('workflow switching during generation', () => {
    async function setup() {
      const { nextTick } = await import('vue')
      const store = useLinearOutputStore()
      return { store, nextTick }
    }

    it('preserves images and latent previews across tab switch', async () => {
      const { store, nextTick } = await setup()

      useWorkflowStore().activeWorkflow = fromPartial({
        path: 'workflows/app-a.json',
      })
      setJobWorkflowPath('job-a', 'workflows/app-a.json')
      setLiveJobs('job-a')
      useExecutionStore().activeJobId = 'job-a'
      await nextTick()

      store.onNodeExecuted('job-a', makeExecutedDetail('job-a', undefined, '1'))
      store.onLatentPreview('job-a', 'blob:node2-latent', '2')
      vi.advanceTimersByTime(16)

      const imagesBefore = store.inProgressItems.filter(
        (i) => i.state === 'image',
      )
      const latentsBefore = store.inProgressItems.filter(
        (i) => i.state === 'latent',
      )
      expect(imagesBefore).toHaveLength(1)
      expect(latentsBefore).toHaveLength(1)

      useWorkflowStore().activeWorkflow = fromPartial({
        path: 'workflows/graph-b.json',
      })
      isAppModeRef.value = false
      await nextTick()

      expect(store.inProgressItems.filter((i) => i.state === 'image')).toEqual(
        imagesBefore,
      )
      expect(store.inProgressItems.filter((i) => i.state === 'latent')).toEqual(
        latentsBefore,
      )

      useWorkflowStore().activeWorkflow = fromPartial({
        path: 'workflows/app-a.json',
      })
      isAppModeRef.value = true
      await nextTick()
      vi.advanceTimersByTime(16)

      expect(store.activeWorkflowInProgressItems).toHaveLength(2)
      expect(
        store.activeWorkflowInProgressItems.some((i) => i.state === 'image'),
      ).toBe(true)
    })

    it('captures outputs produced while viewing another tab', async () => {
      const { store, nextTick } = await setup()

      useWorkflowStore().activeWorkflow = fromPartial({
        path: 'workflows/app-a.json',
      })
      setJobWorkflowPath('job-a', 'workflows/app-a.json')
      useExecutionStore().activeJobId = 'job-a'
      await nextTick()

      store.onNodeExecuted('job-a', makeExecutedDetail('job-a', undefined, '1'))
      expect(
        store.inProgressItems.filter((i) => i.state === 'image'),
      ).toHaveLength(1)

      useWorkflowStore().activeWorkflow = fromPartial({
        path: 'workflows/graph-b.json',
      })
      isAppModeRef.value = false
      await nextTick()

      useJobPreviewStore().setPreviewUrl('job-a', 'blob:node3-latent', '3')
      await nextTick()

      useWorkflowStore().activeWorkflow = fromPartial({
        path: 'workflows/app-a.json',
      })
      isAppModeRef.value = true
      await nextTick()
      vi.advanceTimersByTime(16)

      expect(
        store.inProgressItems.filter((i) => i.state === 'image'),
        'only the image from before the switch: executed events are not heard while the listener is removed',
      ).toHaveLength(1)
      expect(
        store.inProgressItems.filter((i) => i.state === 'latent'),
        'the latent preview sent while away is recovered on return',
      ).toHaveLength(1)
      expect(store.inProgressItems[0].latentPreviewUrl).toBe(
        'blob:node3-latent',
      )
    })

    it('scopes items to correct workflow after switching back', async () => {
      const { store, nextTick } = await setup()

      useWorkflowStore().activeWorkflow = fromPartial({
        path: 'workflows/app-a.json',
      })
      setJobWorkflowPath('job-a', 'workflows/app-a.json')
      useExecutionStore().activeJobId = 'job-a'
      await nextTick()

      store.onNodeExecuted('job-a', makeExecutedDetail('job-a', undefined, '1'))

      useWorkflowStore().activeWorkflow = fromPartial({
        path: 'workflows/app-b.json',
      })

      expect(store.activeWorkflowInProgressItems).toHaveLength(0)

      useWorkflowStore().activeWorkflow = fromPartial({
        path: 'workflows/app-a.json',
      })

      expect(store.activeWorkflowInProgressItems).toHaveLength(1)
      expect(store.activeWorkflowInProgressItems[0].jobId).toBe('job-a')
      expect(store.activeWorkflowInProgressItems[0].state).toBe('image')
    })

    it('completes job A while away and starts tracking job B on return', async () => {
      const { store, nextTick } = await setup()

      useWorkflowStore().activeWorkflow = fromPartial({
        path: 'workflows/app-a.json',
      })
      setJobWorkflowPath('job-a', 'workflows/app-a.json')
      useExecutionStore().activeJobId = 'job-a'
      await nextTick()

      store.onNodeExecuted('job-a', makeExecutedDetail('job-a', undefined, '1'))

      useWorkflowStore().activeWorkflow = fromPartial({
        path: 'workflows/graph-b.json',
      })
      isAppModeRef.value = false
      await nextTick()

      setJobWorkflowPath('job-b', 'workflows/app-a.json')
      useExecutionStore().activeJobId = 'job-b'
      await nextTick()

      useWorkflowStore().activeWorkflow = fromPartial({
        path: 'workflows/app-a.json',
      })
      isAppModeRef.value = true
      await nextTick()

      expect(store.pendingResolve.has('job-a')).toBe(true)

      expect(store.inProgressItems.some((i) => i.jobId === 'job-b')).toBe(true)
    })

    it('handles job finishing while away with no new job', async () => {
      const { store, nextTick } = await setup()

      useWorkflowStore().activeWorkflow = fromPartial({
        path: 'workflows/app-a.json',
      })
      setJobWorkflowPath('job-a', 'workflows/app-a.json')
      useExecutionStore().activeJobId = 'job-a'
      await nextTick()

      store.onNodeExecuted('job-a', makeExecutedDetail('job-a', undefined, '1'))

      isAppModeRef.value = false
      await nextTick()

      useExecutionStore().activeJobId = null
      await nextTick()

      isAppModeRef.value = true
      await nextTick()

      expect(store.pendingResolve.has('job-a')).toBe(true)
      expect(
        store.inProgressItems.filter((i) => i.state === 'skeleton'),
      ).toHaveLength(0)
    })

    it('does not leak workflow A items into workflow B view', async () => {
      const { store, nextTick } = await setup()

      useWorkflowStore().activeWorkflow = fromPartial({
        path: 'workflows/app-a.json',
      })
      setJobWorkflowPath('job-a', 'workflows/app-a.json')
      useExecutionStore().activeJobId = 'job-a'
      await nextTick()

      store.onNodeExecuted('job-a', makeExecutedDetail('job-a', undefined, '1'))
      store.onNodeExecuted(
        'job-a',
        makeExecutedDetail(
          'job-a',
          [{ filename: 'b.png', subfolder: '', type: 'output' }],
          '2',
        ),
      )

      expect(
        store.inProgressItems.filter((i) => i.state === 'image'),
      ).toHaveLength(2)

      useWorkflowStore().activeWorkflow = fromPartial({
        path: 'workflows/app-b.json',
      })

      expect(store.activeWorkflowInProgressItems).toHaveLength(0)

      expect(
        store.inProgressItems.filter((i) => i.state === 'image'),
      ).toHaveLength(2)
    })

    it('cleans up stale tracked job when leaving app mode after job finishes', async () => {
      const { store, nextTick } = await setup()

      useWorkflowStore().activeWorkflow = fromPartial({
        path: 'workflows/app-a.json',
      })
      setJobWorkflowPath('job-a', 'workflows/app-a.json')
      useExecutionStore().activeJobId = 'job-a'
      await nextTick()

      store.onNodeExecuted('job-a', makeExecutedDetail('job-a', undefined, '1'))

      store.onJobComplete('job-a')
      expect(store.pendingResolve.has('job-a')).toBe(true)

      useExecutionStore().activeJobId = null
      isAppModeRef.value = false
      await nextTick()

      expect(
        store.inProgressItems.some((i) => i.jobId === 'job-a'),
        'leaving app mode keeps pending-resolve items for the history to absorb',
      ).toBe(true)
    })

    it('evicts prior pendingResolve entries when a new job completes', () => {
      const store = useLinearOutputStore()

      setJobWorkflowPath('job-1', 'workflows/test-workflow.json')
      store.onJobStart('job-1')
      store.onNodeExecuted('job-1', makeExecutedDetail('job-1'))
      store.onJobComplete('job-1')

      expect(store.pendingResolve.has('job-1')).toBe(true)
      expect(store.inProgressItems.some((i) => i.jobId === 'job-1')).toBe(true)

      store.onJobStart('job-2')
      store.onNodeExecuted('job-2', makeExecutedDetail('job-2'))
      store.onJobComplete('job-2')

      expect(store.pendingResolve.has('job-1')).toBe(false)
      expect(store.inProgressItems.some((i) => i.jobId === 'job-1')).toBe(false)
      expect(store.pendingResolve.has('job-2')).toBe(true)
    })

    it('cleans up finished tracked job on exit when job ended while in app mode', async () => {
      const { store, nextTick } = await setup()

      useWorkflowStore().activeWorkflow = fromPartial({
        path: 'workflows/app-a.json',
      })
      setJobWorkflowPath('job-a', 'workflows/app-a.json')
      setLiveJobs('job-a')
      useExecutionStore().activeJobId = 'job-a'
      await nextTick()

      store.onNodeExecuted('job-a', makeExecutedDetail('job-a', undefined, '1'))

      setJobWorkflowPath('job-b', 'workflows/app-a.json')
      setLiveJobs('job-b')
      useExecutionStore().activeJobId = 'job-b'
      await nextTick()

      expect(store.pendingResolve.has('job-a')).toBe(true)

      isAppModeRef.value = false
      await nextTick()

      expect(store.inProgressItems.some((i) => i.jobId === 'job-b')).toBe(true)
    })

    it('does not leak items across many job cycles', () => {
      const store = useLinearOutputStore()

      for (let i = 1; i <= 5; i++) {
        const jobId = `job-${i}`
        setJobWorkflowPath(jobId, 'workflows/test-workflow.json')
        store.onJobStart(jobId)
        store.onNodeExecuted(jobId, makeExecutedDetail(jobId))
        store.onJobComplete(jobId)
      }

      expect(store.pendingResolve.size).toBe(1)
      expect(store.pendingResolve.has('job-5')).toBe(true)
      expect(store.inProgressItems.every((i) => i.jobId === 'job-5')).toBe(true)
    })

    it('does not adopt another workflow job when switching back', async () => {
      const { store, nextTick } = await setup()

      useWorkflowStore().activeWorkflow = fromPartial({
        path: 'workflows/app-a.json',
      })
      setJobWorkflowPath('job-cat', 'workflows/app-a.json')
      setLiveJobs('job-cat', 'job-dog')
      useExecutionStore().activeJobId = 'job-cat'
      await nextTick()

      store.onNodeExecuted(
        'job-cat',
        makeExecutedDetail('job-cat', undefined, '1'),
      )
      expect(store.activeWorkflowInProgressItems).toHaveLength(1)
      expect(store.activeWorkflowInProgressItems[0].jobId).toBe('job-cat')

      useWorkflowStore().activeWorkflow = fromPartial({
        path: 'workflows/app-b.json',
      })
      isAppModeRef.value = false
      await nextTick()
      isAppModeRef.value = true
      await nextTick()

      setJobWorkflowPath('job-dog', 'workflows/app-b.json')
      useExecutionStore().activeJobId = 'job-dog'
      await nextTick()

      expect(
        store.activeWorkflowInProgressItems.every((i) => i.jobId === 'job-dog'),
      ).toBe(true)

      useWorkflowStore().activeWorkflow = fromPartial({
        path: 'workflows/app-a.json',
      })
      isAppModeRef.value = false
      await nextTick()
      isAppModeRef.value = true
      await nextTick()

      const event = new CustomEvent('executed', {
        detail: makeExecutedDetail(
          'job-dog',
          [{ filename: 'dog.png', subfolder: '', type: 'output' }],
          '1',
        ),
      })
      apiTarget.dispatchCustomEvent('executed', event.detail)

      useJobPreviewStore().setPreviewUrl('job-dog', 'blob:dog-latent', '2')
      await nextTick()
      vi.advanceTimersByTime(16)

      const tabAItems = store.activeWorkflowInProgressItems
      expect(
        tabAItems.every((i) => i.jobId === 'job-cat'),
        'job-dog events heard on tab A while it is still the active job stay scoped to tab B',
      ).toBe(true)
      expect(tabAItems.some((i) => i.jobId === 'job-dog')).toBe(false)

      expect(store.selectedId?.includes('job-dog') ?? false).toBe(false)

      expect(store.inProgressItems.some((i) => i.jobId === 'job-dog')).toBe(
        true,
      )
    })

    it('does not create skeleton for next job from another workflow', async () => {
      const { store, nextTick } = await setup()

      useWorkflowStore().activeWorkflow = fromPartial({
        path: 'workflows/dog.json',
      })
      setJobWorkflowPath('job-dog', 'workflows/dog.json')
      setLiveJobs('job-dog')
      useExecutionStore().activeJobId = 'job-dog'
      await nextTick()

      useWorkflowStore().activeWorkflow = fromPartial({
        path: 'workflows/cat.json',
      })
      isAppModeRef.value = false
      await nextTick()
      isAppModeRef.value = true
      await nextTick()
      setJobWorkflowPath('job-cat', 'workflows/cat.json')
      setLiveJobs('job-dog', 'job-cat')

      useWorkflowStore().activeWorkflow = fromPartial({
        path: 'workflows/dog.json',
      })
      isAppModeRef.value = false
      await nextTick()
      isAppModeRef.value = true
      await nextTick()

      setLiveJobs('job-cat')
      useExecutionStore().activeJobId = 'job-cat'
      await nextTick()

      expect(store.activeWorkflowInProgressItems).toHaveLength(0)
      expect(
        store.inProgressItems.some(
          (i) => i.jobId === 'job-cat' && i.state === 'skeleton',
        ),
      ).toBe(false)
    })

    it('processes new executed events after switching back', async () => {
      const { store, nextTick } = await setup()

      useWorkflowStore().activeWorkflow = fromPartial({
        path: 'workflows/app-a.json',
      })
      setJobWorkflowPath('job-a', 'workflows/app-a.json')
      useExecutionStore().activeJobId = 'job-a'
      await nextTick()

      store.onNodeExecuted('job-a', makeExecutedDetail('job-a', undefined, '1'))

      isAppModeRef.value = false
      await nextTick()
      isAppModeRef.value = true
      await nextTick()

      const event = new CustomEvent('executed', {
        detail: makeExecutedDetail(
          'job-a',
          [{ filename: 'c.png', subfolder: '', type: 'output' }],
          '3',
        ),
      })
      apiTarget.dispatchCustomEvent('executed', event.detail)

      expect(
        store.inProgressItems.filter((i) => i.state === 'image'),
      ).toHaveLength(2)
    })
  })

  describe('deferred path mapping (WebSocket/HTTP race)', () => {
    it('starts tracking when path mapping arrives after activeJobId', async () => {
      const { nextTick } = await import('vue')
      const store = useLinearOutputStore()

      useExecutionStore().activeJobId = 'job-1'
      await nextTick()

      expect(store.inProgressItems).toHaveLength(0)

      setJobWorkflowPath('job-1', 'workflows/test-workflow.json')
      await nextTick()

      expect(store.inProgressItems).toHaveLength(1)
      expect(store.inProgressItems[0].state).toBe('skeleton')
      expect(store.inProgressItems[0].jobId).toBe('job-1')
    })

    it('processes executed events after deferred start', async () => {
      const { nextTick } = await import('vue')
      const store = useLinearOutputStore()

      useExecutionStore().activeJobId = 'job-1'
      await nextTick()

      setJobWorkflowPath('job-1', 'workflows/test-workflow.json')
      await nextTick()

      store.onNodeExecuted('job-1', makeExecutedDetail('job-1'))

      const imageItems = store.inProgressItems.filter(
        (i) => i.state === 'image',
      )
      expect(imageItems).toHaveLength(1)
    })

    it('does not double-start if path mapping is already available', async () => {
      const { nextTick } = await import('vue')
      const store = useLinearOutputStore()

      setJobWorkflowPath('job-1', 'workflows/test-workflow.json')
      useExecutionStore().activeJobId = 'job-1'
      await nextTick()

      expect(store.inProgressItems).toHaveLength(1)

      setJobWorkflowPath('job-1', 'workflows/test-workflow.json')
      await nextTick()

      expect(store.inProgressItems).toHaveLength(1)
    })

    it('ignores deferred mapping if activeJobId changed', async () => {
      const { nextTick } = await import('vue')
      const store = useLinearOutputStore()

      useExecutionStore().activeJobId = 'job-1'
      await nextTick()

      useExecutionStore().activeJobId = null
      await nextTick()

      setJobWorkflowPath('job-1', 'workflows/test-workflow.json')
      await nextTick()

      expect(store.inProgressItems).toHaveLength(0)
    })

    it('ignores deferred mapping for a different workflow', async () => {
      const { nextTick } = await import('vue')
      const store = useLinearOutputStore()

      useExecutionStore().activeJobId = 'job-1'
      await nextTick()

      setJobWorkflowPath('job-1', 'workflows/other-workflow.json')
      await nextTick()

      expect(store.inProgressItems).toHaveLength(0)
    })
  })
})
