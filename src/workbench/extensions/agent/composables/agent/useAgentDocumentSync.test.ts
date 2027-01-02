import { useTelemetry } from '@comfyorg/telemetry'
import { render } from '@testing-library/vue'
import { fromPartial } from '@total-typescript/shoehorn'
import { assert, beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, defineComponent, nextTick, ref } from 'vue'

import { i18n } from '@/i18n'
import type { LGraph } from '@/lib/litegraph/src/litegraph'
import { agentSettingsCredentialRail } from '@/platform/auth/agentAuth'
import * as workflowService from '@/platform/workflow/management/services/workflowService'
import { ComfyWorkflow } from '@/platform/workflow/management/stores/comfyWorkflow'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { blankGraph } from '@/scripts/defaultGraph'
import { retainDocOpMinterForPage } from '@/workbench/extensions/agent/agentPageOpMinter'
import type { AgentCrdtStatus } from '@/workbench/extensions/agent/crdt/agentCrdtStatus'
import type { AgentDocFrameTransport } from '@/workbench/extensions/agent/crdt/agentDocFrameTransport'
import {
  retainAgentFollowerSessionsForPage,
  useAgentCrdtFollower,
} from '@/workbench/extensions/agent/crdt/useAgentCrdtFollower'
import { useAgentConversationStore } from '@/workbench/extensions/agent/stores/agent/agentConversationStore'
import { useAgentWorkflowTabBindingStore } from '@/workbench/extensions/agent/stores/agent/agentWorkflowTabBindingStore'

import { useAgentDocumentSync } from './useAgentDocumentSync'

type Options = Parameters<typeof useAgentDocumentSync>[0]

vi.mock(
  import('@/workbench/extensions/agent/crdt/useAgentCrdtFollower'),
  () => ({
    retainAgentFollowerSessionsForPage:
      vi.fn<typeof retainAgentFollowerSessionsForPage>(),
    useAgentCrdtFollower: vi.fn<typeof useAgentCrdtFollower>(),
  }),
)

vi.mock(import('@comfyorg/telemetry'))
vi.mock(import('@/platform/auth/agentAuth'))

vi.mock(import('@/workbench/extensions/agent/agentPageOpMinter'), () => ({
  retainDocOpMinterForPage: vi.fn<typeof retainDocOpMinterForPage>(),
}))

vi.mock(import('@/platform/workflow/management/services/workflowService'), {
  spy: true,
})

const liveApp = vi.hoisted(() => ({
  isGraphReady: true,
  rootGraphOrUndefined: undefined as LGraph | undefined,
}))
vi.mock(import('@/scripts/appInstance'), () => ({
  useApp: () => fromPartial(liveApp),
}))

function crdtStatus(overrides: Partial<AgentCrdtStatus> = {}): AgentCrdtStatus {
  return {
    enabled: true,
    connected: false,
    canvasMayBeStale: false,
    canvasStaleCause: null,
    workflowId: 'wf-1',
    updatesApplied: 0,
    lastFrameType: null,
    terminal: null,
    outcomes: {
      received: 0,
      applied: 0,
      appliedLive: 0,
      skipped: 0,
      errored: 0,
      gap: 0,
      reset: 0,
      dropped: 0,
    },
    ...overrides,
  }
}

const SOURCE_GRAPH_ID = '3d4d7f1e-3c8b-4a0a-9a3c-1d2e3f4a5b6c'
const COPY_GRAPH_ID = '9b8a7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d'
const SECOND_GRAPH_ID = '5c4b3a29-1807-4f6e-9d5c-4b3a29180716'

function savedTab(path: string, graphId: string): ComfyWorkflow {
  const tab = new ComfyWorkflow({ path, modified: 1, size: 1 })
  tab.originalContent = JSON.stringify({ ...blankGraph, id: graphId })
  return tab
}

function setup({
  bound = 'wf-1',
  active = true,
  status = crdtStatus(),
  openWorkflowsHoldingNode = () => [],
  hasCanvas = false,
  boundOrOpenWorkflowFor = () => null,
  lineage = new Map(),
  realBindings = false,
}: {
  bound?: string | null
  hasCanvas?: boolean
  boundOrOpenWorkflowFor?: Options['boundOrOpenWorkflowFor']
  lineage?: Map<string, { workflowId: string; lineageSeq: number }>
  realBindings?: boolean
  openWorkflowsHoldingNode?: Options['openWorkflowsHoldingNode']
  active?: boolean
  status?: AgentCrdtStatus
} = {}) {
  const followerStatus = ref(status)
  vi.mocked(useAgentCrdtFollower).mockReturnValue(
    fromPartial({
      status: followerStatus,
      retrySubscription: vi.fn(),
      canResumeHeldWorkflow: () => false,
    }),
  )
  const deliverHeldRestores = vi.fn()
  vi.mocked(retainDocOpMinterForPage).mockReturnValue({
    deliverHeldRestores,
    defersLinkIntent: () => false,
  })
  vi.mocked(workflowService.readWorkflowDraftLineage).mockImplementation(
    (path) => lineage.get(path) ?? null,
  )
  vi.mocked(workflowService.writeWorkflowDraftLineage).mockImplementation(
    (path, value) => {
      lineage.set(path, value)
    },
  )
  const transport = {} as AgentDocFrameTransport
  const boundWorkflowId = ref<string | null>(bound)
  const boundActive = ref(active)
  const userId = ref<string | null>('user-1')
  const bindingStore = useAgentWorkflowTabBindingStore()
  if (!realBindings)
    vi.spyOn(bindingStore, 'tabPathFor').mockImplementation((workflowId) =>
      workflowId === 'wf-1' ? 'workflows/one.json' : undefined,
    )
  const conversationStore = useAgentConversationStore()
  const setCanvasSyncGate = vi.spyOn(conversationStore, 'setCanvasSyncGate')

  let sync: ReturnType<typeof useAgentDocumentSync> | undefined
  const { unmount } = render(
    defineComponent({
      setup() {
        sync = useAgentDocumentSync({
          transport,
          renderer: {
            hasCanvas: () => hasCanvas,
            withRemoteActor: (_actor, fn) => fn(),
            viewportBounds: () => null,
          },
          boundWorkflowId,
          isBoundWorkflowActive: computed(() => boundActive.value),
          userId,
          isTurnIdle: () => true,
          boundOrOpenWorkflowFor,
          canvasFor: () => null,
          boundRootGraphId: () => null,
          visibleWorkflowIdFor: () => null,
          openWorkflowsHoldingNode,
        })
        return () => null
      },
    }),
    { global: { plugins: [i18n] } },
  )
  assert.exists(sync)
  const followerCall = vi.mocked(useAgentCrdtFollower).mock.lastCall
  const minterCall = vi.mocked(retainDocOpMinterForPage).mock.lastCall
  const gate = setCanvasSyncGate.mock.lastCall
  assert.exists(followerCall)
  assert.exists(minterCall)
  assert.exists(gate)
  return {
    sync,
    transport,
    boundWorkflowId,
    boundActive,
    userId,
    followerStatus,
    followerWorkflowId: followerCall[0],
    followerOptions: followerCall[1],
    minterInputs: minterCall[1],
    deliverHeldRestores,
    lineage,
    setCanvasSyncGate,
    gate: gate[0],
    outcomeCount: gate[1]!,
    unmount,
  }
}

describe(useAgentDocumentSync, () => {
  beforeEach(() => {
    liveApp.isGraphReady = true
    liveApp.rootGraphOrUndefined = undefined
  })

  it('gives the follower the canvas graph only while it is the followed workflow graph', () => {
    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26096
    // New Workflow presents its blank graph while the binding still reads as
    // active; the follower must not project the bound document onto it.
    const boundGraph = fromPartial<LGraph>({ id: 'bound-root' })
    const blankGraph = fromPartial<LGraph>({ id: 'blank-root' })
    let owned: LGraph | null = boundGraph
    const { followerOptions, boundWorkflowId } = setup({
      hasCanvas: true,
      boundOrOpenWorkflowFor: (id) =>
        id === 'wf-1' ? fromPartial({ graph: owned }) : null,
    })
    const getGraph = followerOptions.getGraph
    assert.exists(getGraph)

    liveApp.rootGraphOrUndefined = boundGraph
    expect(getGraph()).toBe(boundGraph)
    liveApp.rootGraphOrUndefined = blankGraph
    expect(getGraph()).toBeNull()
    owned = null
    expect(getGraph()).toBeNull()
    owned = boundGraph
    liveApp.rootGraphOrUndefined = boundGraph
    boundWorkflowId.value = null
    expect(getGraph()).toBeNull()
    boundWorkflowId.value = 'wf-1'
    liveApp.isGraphReady = false
    expect(getGraph()).toBeNull()
  })

  it('withholds the canvas graph while a rebind still projects the previous workflow', () => {
    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26096
    const nextGraph = fromPartial<LGraph>({ id: 'next-root' })
    const { followerOptions, boundWorkflowId, followerStatus } = setup({
      hasCanvas: true,
      boundOrOpenWorkflowFor: (id) =>
        id === 'wf-2' ? fromPartial({ graph: nextGraph }) : null,
    })
    const getGraph = followerOptions.getGraph
    assert.exists(getGraph)
    liveApp.rootGraphOrUndefined = nextGraph

    boundWorkflowId.value = 'wf-2'
    expect(getGraph()).toBeNull()
    followerStatus.value = crdtStatus({ workflowId: 'wf-2' })
    expect(getGraph()).toBe(nextGraph)
    followerStatus.value = crdtStatus({ workflowId: null })
    expect(getGraph()).toBeNull()
  })

  it('gives the op minter the visible canvas graph and the bound graph separately', () => {
    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26096#discussion_r5060225075
    const boundGraph = fromPartial<LGraph>({ id: 'bound-root' })
    const blankGraph = fromPartial<LGraph>({ id: 'blank-root' })
    const { minterInputs } = setup({
      boundOrOpenWorkflowFor: (id) =>
        id === 'wf-1' ? fromPartial({ graph: boundGraph }) : null,
    })
    assert.exists(minterInputs.boundGraph)

    liveApp.rootGraphOrUndefined = boundGraph
    expect(minterInputs.getGraph()).toBe(boundGraph)
    liveApp.rootGraphOrUndefined = blankGraph
    expect(minterInputs.getGraph()).toBe(blankGraph)
    expect(minterInputs.boundGraph()).toBe(boundGraph)
    liveApp.isGraphReady = false
    expect(minterInputs.getGraph()).toBeNull()
  })

  it('installs the panel as the follower consumer for the bound workflow and retains the page session', () => {
    const { transport, boundWorkflowId, followerWorkflowId, followerOptions } =
      setup()

    expect(followerWorkflowId).toBe(boundWorkflowId)
    expect(followerOptions.transport).toBe(transport)
    expect(retainAgentFollowerSessionsForPage).toHaveBeenCalledExactlyOnceWith(
      transport,
    )
    expect(retainDocOpMinterForPage).toHaveBeenCalledOnce()
  })

  it.for(['desktop_host', 'workspace_token', 'signed_out'] as const)(
    'tags a sync give-up with the %s credential rail the socket used',
    (rail) => {
      // A refused socket credential ends in an `unauthorized` give-up; the
      // rail says which token source (Desktop host, workspace mint, none)
      // to fix.
      vi.mocked(agentSettingsCredentialRail).mockReturnValue(rail)
      const { followerOptions } = setup()
      const trackAgentError = vi.mocked(useTelemetry()!.trackAgentError)
      trackAgentError.mockClear()

      followerOptions.events?.onSyncGaveUp?.({
        reason: 'retry_exhausted',
        refusalCode: 'unauthorized',
      })

      expect(trackAgentError).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          error_class: 'workflow_sync_failed',
          sync_error_code: 'retry_exhausted',
          sync_refusal_code: 'unauthorized',
          credential_rail: rail,
        }),
      )
    },
  )

  it('reads identity readiness from the resolved user', () => {
    const { userId, followerOptions, minterInputs } = setup()

    expect(followerOptions.identityReady?.()).toBe(true)
    expect(followerOptions.userId?.()).toBe('user-1')
    userId.value = null
    expect(followerOptions.identityReady?.()).toBe(false)
    expect(minterInputs.isTargetActive()).toBe(false)
  })

  it('stores a confirmed lineage on the bound tab and reads it back only for the same workflow', () => {
    const { followerOptions, lineage } = setup()

    followerOptions.events?.onLineageConfirmed?.({
      workflowId: 'wf-1',
      lineageSeq: 7,
    })
    expect(lineage.get('workflows/one.json')).toEqual({
      workflowId: 'wf-1',
      lineageSeq: 7,
    })
    expect(followerOptions.knownLineageFor?.('wf-1')).toBe(7)

    lineage.set('workflows/one.json', { workflowId: 'wf-other', lineageSeq: 3 })
    expect(followerOptions.knownLineageFor?.('wf-1')).toBeNull()
    expect(followerOptions.knownLineageFor?.('wf-unbound')).toBeNull()
  })

  it('stores and reads a confirmed lineage for a Save As copy reached by its routed id', async () => {
    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26119#pullrequestreview-6522274630
    const sourcePath = 'workflows/Source.json'
    const copyPath = 'workflows/Source copy.json'
    const secondPath = 'workflows/Source second.json'
    const workflows = useWorkflowStore()
    const source = savedTab(sourcePath, SOURCE_GRAPH_ID)
    workflows.attachWorkflow(source, 0)
    await nextTick()
    let bindings = useAgentWorkflowTabBindingStore()
    bindings.bind('wf-source', sourcePath)
    const copy = savedTab(copyPath, COPY_GRAPH_ID)
    workflows.attachWorkflow(copy, 1)
    await nextTick()
    workflows.reportSavedAs(source, copy)
    await nextTick()
    bindings.routeSaveAsCopy(copy, 'wf-copy')
    await nextTick()
    const first = setup({ bound: 'wf-copy', realBindings: true })

    first.followerOptions.events?.onLineageConfirmed?.({
      workflowId: 'wf-copy',
      lineageSeq: 9,
    })
    expect(first.lineage.get(copyPath)).toEqual({
      workflowId: 'wf-copy',
      lineageSeq: 9,
    })
    expect(first.followerOptions.knownLineageFor?.('wf-copy')).toBe(9)
    expect(bindings.tabPathFor('wf-copy')).toBeUndefined()
    expect(bindings.workflowIdFor(copyPath)).toBe('wf-source')

    // A second Save As takes the chat, then the page reloads.
    const second = savedTab(secondPath, SECOND_GRAPH_ID)
    workflows.attachWorkflow(second, 2)
    await nextTick()
    workflows.reportSavedAs(copy, second)
    await nextTick()
    first.unmount()
    bindings.$dispose()
    bindings = useAgentWorkflowTabBindingStore()
    await nextTick()
    const reloaded = setup({
      bound: 'wf-copy',
      lineage: first.lineage,
      realBindings: true,
    })

    expect(reloaded.followerOptions.knownLineageFor?.('wf-copy')).toBe(9)
    expect(bindings.workflowIdFor(secondPath)).toBe('wf-source')
    expect(bindings.workflowIdFor(copyPath)).toBe('wf-copy')
    expect(reloaded.followerOptions.knownLineageFor?.('wf-source')).toBeNull()
  })

  it('ignores a lineage confirmation for a workflow with no bound tab', () => {
    const { followerOptions, lineage } = setup()

    followerOptions.events?.onLineageConfirmed?.({
      workflowId: 'wf-unbound',
      lineageSeq: 2,
    })
    expect(lineage.size).toBe(0)
  })

  it('passes the open-tab node lookup to the op producer so background-tab writes are attributed', () => {
    const openWorkflowsHoldingNode = vi.fn<Options['openWorkflowsHoldingNode']>(
      () => [],
    )
    const { minterInputs } = setup({ openWorkflowsHoldingNode })

    expect(minterInputs.openWorkflowsHoldingNode).toBe(openWorkflowsHoldingNode)
  })

  it('delivers held restores when the follower connects and when the bound workflow changes', async () => {
    const { boundWorkflowId, followerStatus, deliverHeldRestores } = setup()

    followerStatus.value = crdtStatus({ connected: true })
    await nextTick()
    expect(deliverHeldRestores).toHaveBeenCalledOnce()

    boundWorkflowId.value = 'wf-2'
    await nextTick()
    expect(deliverHeldRestores).toHaveBeenCalledTimes(2)
  })

  describe('canvas confirmation gate', () => {
    it('is none with no bound workflow', () => {
      expect(setup({ bound: null }).gate()).toBe('none')
    })

    it('is unavailable for another workflow or an inactive bound tab', () => {
      expect(setup().gate('wf-other')).toBe('unavailable')
      expect(setup({ active: false }).gate()).toBe('unavailable')
    })

    it('awaits confirmation while the follower is connected', () => {
      expect(setup({ status: crdtStatus({ connected: true }) }).gate()).toBe(
        'awaiting',
      )
    })

    it('is none while the follower is disabled or reconnecting, and unavailable once it gave up', () => {
      expect(setup({ status: crdtStatus({ enabled: false }) }).gate()).toBe(
        'none',
      )
      expect(setup().gate()).toBe('none')
      expect(
        setup({ status: crdtStatus({ terminal: 'retry_exhausted' }) }).gate(),
      ).toBe('unavailable')
    })

    it('counts live applied outcomes from the follower status', () => {
      const { outcomeCount } = setup({
        status: crdtStatus({
          outcomes: { ...crdtStatus().outcomes, appliedLive: 4 },
        }),
      })
      expect(outcomeCount()).toBe(4)
    })

    it('releases the gate when the consumer unmounts', () => {
      const { unmount, setCanvasSyncGate } = setup({
        status: crdtStatus({ connected: true }),
      })

      unmount()

      const released = setCanvasSyncGate.mock.lastCall
      assert.exists(released)
      expect(released[0]()).toBe('none')
      expect(released[0]('wf-1')).toBe('none')
    })

    it('releases the gate once when the consumer releases it before unmounting', () => {
      const { sync, unmount, setCanvasSyncGate } = setup()
      setCanvasSyncGate.mockClear()

      sync.releaseCanvasSyncGate()
      unmount()

      expect(setCanvasSyncGate).toHaveBeenCalledOnce()
      expect(setCanvasSyncGate.mock.lastCall?.[0]()).toBe('none')
    })
  })
})
