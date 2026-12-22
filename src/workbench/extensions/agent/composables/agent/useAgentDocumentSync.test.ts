import { toNodeId } from '@comfyorg/graph-model/nodeId'
import { createNodeLocatorId } from '@comfyorg/graph-model/nodeIdentification'
import { render } from '@testing-library/vue'
import { fromPartial } from '@total-typescript/shoehorn'
import { assert, describe, expect, it, vi } from 'vitest'
import { computed, defineComponent, nextTick, ref } from 'vue'

import { i18n } from '@/i18n'
import { createTestRootGraph } from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'
import { useRemoteConfigStore } from '@/platform/remoteConfig/remoteConfigStore'
import * as workflowService from '@/platform/workflow/core/services/workflowService'
import { useApp } from '@/scripts/appInstance'
import { useAgentEditHighlightStore } from '@/stores/agentEditHighlightStore'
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

vi.mock(import('@/workbench/extensions/agent/agentPageOpMinter'), () => ({
  retainDocOpMinterForPage: vi.fn<typeof retainDocOpMinterForPage>(),
}))

vi.mock(import('@/scripts/appInstance'), { spy: true })

vi.mock(import('@/platform/workflow/core/services/workflowService'), {
  spy: true,
})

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

function setup({
  bound = 'wf-1',
  active = true,
  status = crdtStatus(),
  openWorkflowsHoldingNode = () => [],
}: {
  bound?: string | null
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
  const lineage = new Map<string, { workflowId: string; lineageSeq: number }>()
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
            hasCanvas: () => false,
            withRemoteActor: (_actor, fn) => fn(),
            viewportBounds: () => null,
          },
          boundWorkflowId,
          isBoundWorkflowActive: computed(() => boundActive.value),
          userId,
          isTurnIdle: () => true,
          boundOrOpenWorkflowFor: (): ReturnType<
            Options['boundOrOpenWorkflowFor']
          > => null,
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

  describe('agent edit highlight', () => {
    const node = createNodeLocatorId(null, toNodeId(4))

    function openGraph() {
      const rootGraph = createTestRootGraph()
      vi.mocked(useApp).mockReturnValue(
        fromPartial({ rootGraphOrUndefined: rootGraph }),
      )
      return rootGraph
    }

    function enableHighlight() {
      useRemoteConfigStore().acceptConfig(
        { agent_edit_highlight_enabled: true },
        false,
      )
      useAgentConversationStore().setThreadId('thread-1')
      return useAgentEditHighlightStore()
    }

    it("records this chat's edits for the open workflow until its document resets", () => {
      const { id: rootGraphId } = openGraph()
      const highlight = enableHighlight()
      const { events } = setup().followerOptions

      events?.onAgentEdit?.({
        workflowId: 'wf-1',
        actor: 'agent:thread-1:turn-1',
        nodes: [node],
      })
      expect(highlight.run).toMatchObject({
        agent: { name: 'Comfy Agent', icon: 'icon-[lucide--astroid]' },
        rootGraphId,
        nodes: [node],
      })

      events?.onReset?.('wf-1')
      expect(highlight.run).toBeNull()
    })

    it.for([
      ['another agent', 'agent:other:turn-1'],
      ['a thread that shares the prefix', 'agent:thread-10:turn-1'],
      ['a person', 'human:thread-1:tab-1'],
      ['an unnamed writer', undefined],
    ])('ignores an edit by %s', ([, actor]) => {
      openGraph()
      const highlight = enableHighlight()
      const { events } = setup().followerOptions

      events?.onAgentEdit?.({ workflowId: 'wf-1', actor, nodes: [node] })

      expect(highlight.run).toBeNull()
    })

    it('records nothing while the flag is off', () => {
      openGraph()
      useAgentConversationStore().setThreadId('thread-1')
      const { events } = setup().followerOptions

      events?.onAgentEdit?.({
        workflowId: 'wf-1',
        actor: 'agent:thread-1:turn-1',
        nodes: [node],
      })

      expect(useAgentEditHighlightStore().run).toBeNull()
    })

    it('sums up an edit that lands after the turn ended', () => {
      vi.useFakeTimers()
      openGraph()
      const highlight = enableHighlight()
      const { events } = setup().followerOptions

      events?.onAgentEdit?.({
        workflowId: 'wf-1',
        actor: 'agent:thread-1:turn-1',
        nodes: [node],
      })
      vi.advanceTimersByTime(1000)

      expect(highlight.run).toMatchObject({ phase: 'finished' })
    })

    it('follows edits only while the panel is open', () => {
      const highlight = useAgentEditHighlightStore()
      const { unmount } = setup()
      expect(highlight.isFollowing).toBe(true)

      unmount()
      expect(highlight.isFollowing).toBe(false)
    })
  })
})
