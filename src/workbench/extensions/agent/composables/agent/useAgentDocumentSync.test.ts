import { render } from '@testing-library/vue'
import { assert, beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, defineComponent, nextTick, ref } from 'vue'

import { i18n } from '@/i18n'
import * as workflowService from '@/platform/workflow/core/services/workflowService'
import type { AgentDocFrameTransport } from '@/workbench/extensions/agent/crdt/agentDocFrameTransport'
import type { AgentCrdtStatus } from '@/workbench/extensions/agent/crdt/agentCrdtStatus'
import type { AgentCrdtFollowerOptions } from '@/workbench/extensions/agent/crdt/useAgentCrdtFollower'
import { useAgentConversationStore } from '@/workbench/extensions/agent/stores/agent/agentConversationStore'
import { useAgentWorkflowTabBindingStore } from '@/workbench/extensions/agent/stores/agent/agentWorkflowTabBindingStore'

import { useAgentDocumentSync } from './useAgentDocumentSync'

type Options = Parameters<typeof useAgentDocumentSync>[0]

const follower = vi.hoisted(() => ({
  options: undefined as AgentCrdtFollowerOptions | undefined,
  workflowId: undefined as { value: string | null } | undefined,
  status: undefined as { value: AgentCrdtStatus } | undefined,
  retained: [] as unknown[]
}))
const minter = vi.hoisted(() => ({
  inputs: undefined as Record<string, unknown> | undefined,
  deliverHeldRestores: vi.fn()
}))
const lineage = {
  stored: new Map<string, { workflowId: string; lineageSeq: number }>()
}

vi.mock(
  import('@/workbench/extensions/agent/crdt/useAgentCrdtFollower'),
  async () => {
    const { ref: vueRef } = await import('vue')
    return {
      retainAgentFollowerSessionsForPage: (transport: unknown) => {
        follower.retained.push(transport)
      },
      useAgentCrdtFollower: ((
        workflowId: { value: string | null },
        options: AgentCrdtFollowerOptions
      ) => {
        follower.options = options
        follower.workflowId = workflowId
        follower.status = vueRef(follower.status!.value)
        return {
          status: follower.status,
          debugSnapshot: () => ({}),
          retrySubscription: vi.fn(),
          canResumeHeldWorkflow: () => false
        }
      }) as never
    }
  }
)

vi.mock(import('@/workbench/extensions/agent/agentPageOpMinter'), () => ({
  retainDocOpMinterForPage: ((
    _transport: unknown,
    inputs: Record<string, unknown>
  ) => {
    minter.inputs = inputs
    return { deliverHeldRestores: minter.deliverHeldRestores }
  }) as never
}))

vi.mock(import('@/platform/workflow/core/services/workflowService'), {
  spy: true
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
      dropped: 0
    },
    ...overrides
  }
}

function setup({
  bound = 'wf-1',
  active = true,
  status = crdtStatus(),
  openWorkflowsHoldingNode = () => []
}: {
  bound?: string | null
  openWorkflowsHoldingNode?: Options['openWorkflowsHoldingNode']
  active?: boolean
  status?: AgentCrdtStatus
} = {}) {
  follower.status = { value: status }
  const transport = {} as AgentDocFrameTransport
  const boundWorkflowId = ref<string | null>(bound)
  const boundActive = ref(active)
  const userId = ref<string | null>('user-1')
  const bindingStore = useAgentWorkflowTabBindingStore()
  vi.spyOn(bindingStore, 'tabPathFor').mockImplementation((workflowId) =>
    workflowId === 'wf-1' ? 'workflows/one.json' : undefined
  )
  vi.mocked(workflowService.readWorkflowDraftLineage).mockImplementation(
    (path) => lineage.stored.get(path) ?? null
  )
  vi.mocked(workflowService.writeWorkflowDraftLineage).mockImplementation(
    (path, value) => {
      lineage.stored.set(path, value)
    }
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
            viewportBounds: () => null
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
          openWorkflowsHoldingNode
        })
        return () => null
      }
    }),
    { global: { plugins: [i18n] } }
  )
  assert.exists(sync)
  const gate = setCanvasSyncGate.mock.calls.at(-1)
  assert.exists(gate)
  return {
    sync,
    transport,
    boundWorkflowId,
    boundActive,
    userId,
    gate: gate[0],
    outcomeCount: gate[1]!,
    unmount
  }
}

describe(useAgentDocumentSync, () => {
  beforeEach(() => {
    follower.options = undefined
    follower.retained = []
    minter.inputs = undefined
    minter.deliverHeldRestores.mockClear()
    lineage.stored.clear()
  })

  it('installs the panel as the follower consumer for the bound workflow and retains the page session', () => {
    const { transport, boundWorkflowId } = setup()

    expect(follower.workflowId).toBe(boundWorkflowId)
    expect(follower.options?.transport).toBe(transport)
    expect(follower.retained).toEqual([transport])
    expect(minter.inputs).toBeDefined()
  })

  it('reads identity readiness from the resolved user', () => {
    const { userId } = setup()

    expect(follower.options?.identityReady?.()).toBe(true)
    expect(follower.options?.userId?.()).toBe('user-1')
    userId.value = null
    expect(follower.options?.identityReady?.()).toBe(false)
    const isTargetActive = minter.inputs?.isTargetActive
    assert.isFunction(isTargetActive)
    expect((isTargetActive as () => boolean)()).toBe(false)
  })

  it('stores a confirmed lineage on the bound tab and reads it back only for the same workflow', () => {
    setup()

    follower.options?.events?.onLineageConfirmed?.({
      workflowId: 'wf-1',
      lineageSeq: 7
    })
    expect(lineage.stored.get('workflows/one.json')).toEqual({
      workflowId: 'wf-1',
      lineageSeq: 7
    })
    expect(follower.options?.knownLineageFor?.('wf-1')).toBe(7)

    lineage.stored.set('workflows/one.json', {
      workflowId: 'wf-other',
      lineageSeq: 3
    })
    expect(follower.options?.knownLineageFor?.('wf-1')).toBeNull()
    expect(follower.options?.knownLineageFor?.('wf-unbound')).toBeNull()
  })

  it('ignores a lineage confirmation for a workflow with no bound tab', () => {
    setup()

    follower.options?.events?.onLineageConfirmed?.({
      workflowId: 'wf-unbound',
      lineageSeq: 2
    })
    expect(lineage.stored.size).toBe(0)
  })

  it('passes the open-tab node lookup to the op producer so background-tab writes are attributed', () => {
    const openWorkflowsHoldingNode = vi.fn<Options['openWorkflowsHoldingNode']>(
      () => []
    )
    setup({ openWorkflowsHoldingNode })

    expect(minter.inputs?.openWorkflowsHoldingNode).toBe(
      openWorkflowsHoldingNode
    )
  })

  it('delivers held restores when the follower connects and when the bound workflow changes', async () => {
    const { boundWorkflowId } = setup()

    follower.status!.value = crdtStatus({ connected: true })
    await nextTick()
    expect(minter.deliverHeldRestores).toHaveBeenCalledTimes(1)

    boundWorkflowId.value = 'wf-2'
    await nextTick()
    expect(minter.deliverHeldRestores).toHaveBeenCalledTimes(2)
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
        'awaiting'
      )
    })

    it('is none while the follower is disabled or reconnecting, and unavailable once it gave up', () => {
      expect(setup({ status: crdtStatus({ enabled: false }) }).gate()).toBe(
        'none'
      )
      expect(setup().gate()).toBe('none')
      expect(
        setup({ status: crdtStatus({ terminal: 'retry_exhausted' }) }).gate()
      ).toBe('unavailable')
    })

    it('counts live applied outcomes from the follower status', () => {
      const { outcomeCount } = setup({
        status: crdtStatus({
          outcomes: { ...crdtStatus().outcomes, appliedLive: 4 }
        })
      })
      expect(outcomeCount()).toBe(4)
    })
  })
})
