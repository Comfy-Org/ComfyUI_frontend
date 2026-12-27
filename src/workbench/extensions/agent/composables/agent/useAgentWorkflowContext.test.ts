import { toNodeId } from '@comfyorg/graph-model/nodeId'
import { reportError } from '@comfyorg/telemetry/reportError'
import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it, vi } from 'vitest'

import type { LGraph } from '@/lib/litegraph/src/litegraph'
import type {
  ComfyWorkflow,
  LoadedComfyWorkflow,
} from '@/platform/workflow/management/stores/comfyWorkflow'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import type { AgentCrdtStatus } from '@/workbench/extensions/agent/crdt/agentCrdtStatus'
import {
  markDocumentCaughtUp,
  markDocumentUnfollowed,
} from '@/workbench/extensions/agent/crdt/unfollowedDocuments'
import { useAgentPanelStore } from '@/workbench/extensions/agent/stores/agent/agentPanelStore'
import { useAgentWorkflowTabBindingStore } from '@/workbench/extensions/agent/stores/agent/agentWorkflowTabBindingStore'

import { useAgentWorkflowContext } from './useAgentWorkflowContext'

vi.mock(import('@comfyorg/telemetry/reportError'), () => ({
  reportError: vi.fn(),
}))

const ROOT_GRAPH_ID = '11111111-1111-4111-8111-111111111111'

function workflow(
  path: string,
  instanceId: string,
  overrides: Partial<ComfyWorkflow> = {},
): ComfyWorkflow {
  return fromPartial<ComfyWorkflow>({
    path,
    instanceId,
    isTemporary: false,
    activeState: fromPartial({ id: ROOT_GRAPH_ID, nodes: [] }),
    changeTracker: fromPartial({ prepareForSave: vi.fn(() => true) }),
    ...overrides,
  })
}

type Status = Pick<
  AgentCrdtStatus,
  'canvasMayBeStale' | 'canvasStaleCause' | 'terminal'
>

function setup({
  open,
  selected,
  active = selected,
  cloudIds = {},
  ambiguous = [],
  bindings = {},
  bound = null,
  status = { canvasMayBeStale: false, canvasStaleCause: null, terminal: null },
  canRestore = false,
  appliedDocSequence = () => null,
}: {
  open: ComfyWorkflow[]
  selected: ComfyWorkflow | null
  active?: ComfyWorkflow | null
  cloudIds?: Record<string, string>
  ambiguous?: string[]
  bindings?: Partial<Record<string, string>>
  bound?: string | null
  status?: Status
  canRestore?: boolean
  appliedDocSequence?: (documentId: string) => number | null
}) {
  const workflowStore = useWorkflowStore()
  const byPath = (path: string) =>
    open.find((candidate) => candidate.path === path) ?? null
  vi.spyOn(workflowStore, 'getWorkflowByPath').mockImplementation(byPath)
  Object.assign(workflowStore, {
    openWorkflows: open,
    activeWorkflow: active as LoadedComfyWorkflow | null,
  })

  const panelStore = useAgentPanelStore()
  Object.assign(panelStore, {
    selectedWorkflow: selected,
    canRestoreWorkflow: canRestore,
  })

  const bindingStore = useAgentWorkflowTabBindingStore()
  const pathByWorkflow = (workflowId: string) => bindings[workflowId]
  const workflowByPath = (tabPath: string) =>
    Object.keys(bindings).find((id) => bindings[id] === tabPath)
  vi.spyOn(bindingStore, 'tabPathFor').mockImplementation(pathByWorkflow)
  vi.spyOn(bindingStore, 'workflowIdFor').mockImplementation(workflowByPath)
  vi.spyOn(bindingStore, 'workflowIdForGraph').mockReturnValue(undefined)

  return useAgentWorkflowContext({
    resolver: {
      ownCloudIdFor: (target) => cloudIds[target.path],
      cloudIdAmbiguous: (target) => ambiguous.includes(target.path),
      boundOrOpenWorkflowFor: (workflowId) => {
        const path = bindings[workflowId]
        return path === undefined ? null : byPath(path)
      },
    },
    boundWorkflowId: () => bound,
    crdtStatus: () => status,
    appliedDocSequence,
  })
}

describe('useAgentWorkflowContext', () => {
  describe('detached panel', () => {
    it('captures no workflow, draft or ambiguity for the default origin', () => {
      const tab = workflow('workflows/a.json', 'tab-a')
      const context = setup({ open: [tab], selected: null })

      expect(context.detached.value).toBe(true)
      expect(context.turnContext()).toBeUndefined()
      expect(context.draft()).toBeUndefined()
      expect(context.ambiguousTarget()).toBe(false)
    })

    it('still resolves an explicit captured origin', () => {
      const tab = workflow('workflows/a.json', 'tab-a')
      const context = setup({
        open: [tab],
        selected: null,
        cloudIds: { [tab.path]: 'cloud-a' },
      })

      expect(
        context.turnContext({
          tabPath: 'workflows/renamed.json',
          tabInstanceId: 'tab-a',
        }),
      ).toMatchObject({
        id: 'cloud-a',
        tabPath: tab.path,
      })
    })

    it.for([
      { canRestore: true, status: 'unknown' },
      { canRestore: false, status: 'none' },
    ])(
      'classifies the turn tab as $status when restore is $canRestore',
      ({ canRestore, status }) => {
        const context = setup({ open: [], selected: null, canRestore })
        expect(context.turnTab()).toEqual({ status })
      },
    )
  })

  describe('captured origin', () => {
    it('resolves the captured tab after the selection moves to another tab', () => {
      const origin = workflow('workflows/a.json', 'tab-a')
      const other = workflow('workflows/b.json', 'tab-b')
      const context = setup({ open: [origin, other], selected: other })

      expect(
        context.originWorkflow({
          tabPath: 'workflows/renamed.json',
          tabInstanceId: 'tab-a',
        }),
      ).toBe(origin)
      expect(context.originWorkflow({ tabPath: origin.path })).toBe(origin)
      expect(context.originWorkflow()).toBe(other)
    })

    it('resolves nothing for a null origin or a closed tab', () => {
      const tab = workflow('workflows/a.json', 'tab-a')
      const context = setup({ open: [tab], selected: tab })

      expect(context.originWorkflow(null)).toBeUndefined()
      expect(
        context.originWorkflow({
          tabPath: 'workflows/closed.json',
          tabInstanceId: 'closed',
        }),
      ).toBeUndefined()
      expect(context.turnTabFor(null)).toEqual({ status: 'none' })
    })
  })

  describe('identity', () => {
    it('pins a known cloud id with the binding seen at send', () => {
      const tab = workflow('workflows/a.json', 'tab-a')
      const context = setup({
        open: [tab],
        selected: tab,
        cloudIds: { [tab.path]: 'cloud-a' },
        bindings: { 'cloud-a': tab.path },
      })

      expect(context.turnContext()).toEqual({
        id: 'cloud-a',
        tabPath: tab.path,
        tabInstanceId: 'tab-a',
        boundIdAtSend: 'cloud-a',
      })
    })

    it.for([
      { isTemporary: true, canMint: true },
      { isTemporary: false, canMint: false },
    ])(
      'lets an unknown identity mint only for a blank tab (temporary: $isTemporary)',
      ({ isTemporary, canMint }) => {
        const tab = workflow('workflows/a.json', 'tab-a', { isTemporary })
        const context = setup({ open: [tab], selected: tab })

        expect(context.turnContext()).toEqual({
          tabPath: tab.path,
          tabInstanceId: 'tab-a',
          boundIdAtSend: undefined,
          canMint,
        })
      },
    )

    it('reports an ambiguous target from the resolver', () => {
      const tab = workflow('workflows/a.json', 'tab-a')
      const context = setup({
        open: [tab],
        selected: tab,
        ambiguous: [tab.path],
      })
      expect(context.ambiguousTarget()).toBe(true)
    })
  })

  describe('draft', () => {
    it('serializes the active target after preparing it for save', () => {
      const tab = workflow('workflows/a.json', 'tab-a')
      const context = setup({ open: [tab], selected: tab })

      expect(context.draft()).toEqual({ content: tab.activeState })
      expect(tab.changeTracker?.prepareForSave).toHaveBeenCalledOnce()
    })

    it('does not prepare an inactive captured target', () => {
      const origin = workflow('workflows/a.json', 'tab-a')
      const active = workflow('workflows/b.json', 'tab-b')
      const context = setup({ open: [origin, active], selected: active })

      expect(
        context.draft({
          tabPath: 'workflows/renamed.json',
          tabInstanceId: 'tab-a',
        }),
      ).toEqual({
        content: origin.activeState,
      })
      expect(origin.changeTracker?.prepareForSave).not.toHaveBeenCalled()
    })

    it('sends no draft for a target without serialized state', () => {
      const tab = workflow('workflows/a.json', 'tab-a', { activeState: null })
      const context = setup({ open: [tab], selected: tab })
      expect(context.draft()).toBeUndefined()
    })

    it('withholds and reports the bound draft while its canvas may be stale', () => {
      const tab = workflow('workflows/a.json', 'tab-a')
      const context = setup({
        open: [tab],
        selected: tab,
        cloudIds: { [tab.path]: 'cloud-a' },
        bound: 'cloud-a',
        status: {
          canvasMayBeStale: true,
          canvasStaleCause: 'doc_gap',
          terminal: null,
        },
      })

      expect(context.draft()).toBeUndefined()
      expect(context.canvasMissedDocumentFrames('cloud-a')).toBe(true)
      expect(reportError).toHaveBeenCalledWith(
        expect.any(Error),
        expect.objectContaining({
          errorType: 'agent_canvas_draft_withheld_stale',
          tags: expect.objectContaining({
            stale_cause: 'doc_gap',
            stale_terminal: 'none',
          }),
          context: { workflowId: 'cloud-a' },
        }),
      )
    })

    it('withholds the draft of a document tab this page stopped following, whatever is bound now', () => {
      // PM-2041: a chat switch left the tab unfollowed while the agent kept
      // building; the next send carried the old canvas and the server seeded
      // the document back to it.
      const tab = workflow('workflows/a.json', 'tab-a')
      markDocumentUnfollowed('cloud-a')
      const context = setup({
        open: [tab],
        selected: tab,
        cloudIds: { [tab.path]: 'cloud-a' },
        bound: 'cloud-other',
      })

      expect(context.draft()).toBeUndefined()
      expect(context.canvasMissedDocumentFrames('cloud-a')).toBe(true)
      expect(context.canvasStaleCauseFor('cloud-a')).toBe('tab_inactive')
      expect(reportError).toHaveBeenCalledWith(
        expect.any(Error),
        expect.objectContaining({
          errorType: 'agent_canvas_draft_withheld_stale',
          tags: expect.objectContaining({ stale_cause: 'tab_inactive' }),
          context: { workflowId: 'cloud-a' },
        }),
      )
      markDocumentCaughtUp('cloud-a')
    })

    it('sends the draft again once the unfollowed document caught up', () => {
      const tab = workflow('workflows/a.json', 'tab-a')
      markDocumentUnfollowed('cloud-a')
      markDocumentCaughtUp('cloud-a')
      const context = setup({
        open: [tab],
        selected: tab,
        cloudIds: { [tab.path]: 'cloud-a' },
        bound: 'cloud-a',
      })

      expect(context.draft()).toEqual({ content: tab.activeState })
      expect(context.canvasStaleCauseFor('cloud-a')).toBeNull()
    })

    it('pairs the draft with the document sequence its canvas reflects', () => {
      const tab = workflow('workflows/a.json', 'tab-a')
      const appliedDocSequence = vi.fn(() => 7)
      const context = setup({
        open: [tab],
        selected: tab,
        cloudIds: { [tab.path]: 'cloud-a' },
        bound: 'cloud-a',
        bindings: { 'cloud-a': tab.path },
        appliedDocSequence,
      })

      expect(context.draft()).toEqual({ content: tab.activeState, doc_seq: 7 })
      expect(appliedDocSequence).toHaveBeenCalledWith('cloud-a')
    })

    it('omits the sequence when the canvas capture was skipped', () => {
      const tab = workflow('workflows/a.json', 'tab-a', {
        changeTracker: fromPartial({ prepareForSave: vi.fn(() => false) }),
      })
      const context = setup({
        open: [tab],
        selected: tab,
        cloudIds: { [tab.path]: 'cloud-a' },
        bound: 'cloud-a',
        bindings: { 'cloud-a': tab.path },
        appliedDocSequence: () => 7,
      })

      expect(context.draft()).toEqual({ content: tab.activeState })
    })

    it('omits the sequence when another tab is the one the follower projects onto', () => {
      const tab = workflow('workflows/a.json', 'tab-a')
      const bound = workflow('workflows/b.json', 'tab-b')
      const context = setup({
        open: [tab, bound],
        selected: tab,
        cloudIds: { [tab.path]: 'cloud-a', [bound.path]: 'cloud-a' },
        bound: 'cloud-a',
        bindings: { 'cloud-a': bound.path },
        appliedDocSequence: () => 7,
      })

      expect(context.draft()).toEqual({ content: tab.activeState })
    })

    it('omits the sequence when none is known for the draft document', () => {
      const tab = workflow('workflows/a.json', 'tab-a')
      const context = setup({
        open: [tab],
        selected: tab,
        cloudIds: { [tab.path]: 'cloud-a' },
        bound: 'cloud-a',
        appliedDocSequence: () => null,
      })

      expect(context.draft()).toEqual({ content: tab.activeState })
    })

    it('keeps the draft of an unbound workflow while the bound canvas is stale', () => {
      const tab = workflow('workflows/a.json', 'tab-a')
      const context = setup({
        open: [tab],
        selected: tab,
        cloudIds: { [tab.path]: 'cloud-a' },
        bound: 'cloud-other',
        status: {
          canvasMayBeStale: true,
          canvasStaleCause: 'doc_gap',
          terminal: null,
        },
      })

      expect(context.draft()).toEqual({ content: tab.activeState })
      expect(reportError).not.toHaveBeenCalled()
    })
  })

  describe('bound document', () => {
    it('reads the root graph id of the bound workflow', () => {
      const tab = workflow('workflows/a.json', 'tab-a')
      const context = setup({
        open: [tab],
        selected: tab,
        bindings: { 'cloud-a': tab.path },
        bound: 'cloud-a',
      })

      expect(context.boundRootGraphId()).toBe(ROOT_GRAPH_ID)
      expect(context.canvasFor('cloud-a')).toBe(tab.activeState)
      expect(context.canvasFor('cloud-missing')).toBeNull()
    })

    it('has no root graph id when nothing is bound', () => {
      const tab = workflow('workflows/a.json', 'tab-a')
      const context = setup({ open: [tab], selected: tab })
      expect(context.boundRootGraphId()).toBeNull()
      expect(context.visibleWorkflowIdFor(fromPartial<LGraph>({}))).toBeNull()
    })

    it.for([
      { followsSaveAs: false, expected: 'cloud-a' },
      { followsSaveAs: true, expected: null },
    ])(
      'attributes a visible edit to the bound id unless the tab only carries it through Save As ($followsSaveAs)',
      ({ followsSaveAs, expected }) => {
        const tab = workflow('workflows/a.json', 'tab-a')
        const context = setup({ open: [tab], selected: tab })
        const bindingStore = useAgentWorkflowTabBindingStore()
        vi.mocked(bindingStore.workflowIdForGraph).mockReturnValue('cloud-a')
        vi.spyOn(bindingStore, 'followsSaveAs').mockReturnValue(followsSaveAs)

        expect(context.visibleWorkflowIdFor(fromPartial<LGraph>({}))).toBe(
          expected,
        )
      },
    )

    it('finds the open tabs whose live root graph or subgraph holds the node', () => {
      const node = fromPartial({})
      const holding = (id: unknown) => (id === toNodeId(7) ? node : null)
      const loaded = workflow('workflows/a.json', 'tab-a', {
        graph: fromPartial<LGraph>({
          id: 'graph-a',
          getNodeById: holding,
          nodes: [],
          subgraphs: new Map([
            ['subgraph-a', fromPartial({ getNodeById: holding, nodes: [] })],
          ]),
        }),
      })
      const duplicate = workflow('workflows/a-copy.json', 'tab-a-copy', {
        graph: fromPartial<LGraph>({
          id: 'graph-a',
          getNodeById: () => null,
          nodes: [],
          subgraphs: new Map(),
        }),
      })
      const unloaded = workflow('workflows/b.json', 'tab-b', { graph: null })
      const context = setup({
        open: [loaded, duplicate, unloaded],
        selected: loaded,
      })

      expect(context.openWorkflowsHoldingNode('graph-a', toNodeId(7))).toEqual([
        loaded,
      ])
      expect(
        context.openWorkflowsHoldingNode('subgraph-a', toNodeId(7)),
      ).toEqual([loaded])
      expect(context.openWorkflowsHoldingNode('graph-a', toNodeId(8))).toEqual(
        [],
      )
      expect(
        context.openWorkflowsHoldingNode('graph-closed', toNodeId(7)),
      ).toEqual([])
    })
  })

  describe('turn tab', () => {
    it('knows the bound tab', () => {
      const tab = workflow('workflows/a.json', 'tab-a')
      const context = setup({
        open: [tab],
        selected: tab,
        cloudIds: { [tab.path]: 'cloud-a' },
        bindings: { 'cloud-a': tab.path },
        bound: 'cloud-a',
      })
      expect(context.turnTab()).toEqual({
        status: 'known',
        workflowInstanceId: 'tab-a',
      })
    })

    it('guesses the selected tab when it has a cloud id but nothing is bound', () => {
      const tab = workflow('workflows/a.json', 'tab-a')
      const context = setup({
        open: [tab],
        selected: tab,
        cloudIds: { [tab.path]: 'cloud-a' },
      })
      expect(context.turnTab()).toEqual({
        status: 'guessed',
        workflowInstanceId: 'tab-a',
      })
    })

    it('does not guess a blank tab without a cloud id', () => {
      const tab = workflow('workflows/a.json', 'tab-a', { isTemporary: true })
      const context = setup({ open: [tab], selected: tab })
      expect(context.turnTab()).toEqual({ status: 'unknown' })
    })

    it('classifies a captured origin against the workflow the turn named', () => {
      const origin = workflow('workflows/a.json', 'tab-a')
      const other = workflow('workflows/b.json', 'tab-b')
      const context = setup({
        open: [origin, other],
        selected: other,
        cloudIds: { [origin.path]: 'cloud-a' },
      })

      expect(
        context.turnTabFor(
          { tabPath: 'workflows/renamed.json', tabInstanceId: 'tab-a' },
          'cloud-a',
        ),
      ).toEqual({ status: 'known', workflowInstanceId: 'tab-a' })
      expect(
        context.turnTabFor({
          tabPath: 'workflows/renamed.json',
          tabInstanceId: 'tab-a',
        }),
      ).toEqual({
        status: 'guessed',
        workflowInstanceId: 'tab-a',
      })
      expect(
        context.turnTabFor(
          { tabPath: 'workflows/renamed.json', tabInstanceId: 'tab-a' },
          'cloud-z',
        ),
      ).toEqual({ status: 'unknown' })
    })
  })
})
