import { fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { beginGraphLoad } from '@/core/graph/graphLoadState'
import type { LGraph } from '@/lib/litegraph/src/litegraph'
import { useSettingStore } from '@/platform/settings/settingStore'
import type { ComfyWorkflow } from '@/platform/workflow/management/stores/comfyWorkflow'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import type { MissingNodeType } from '@/platform/workflowErrors/nodeReplacement/types'
import { toRootGraphId } from '@comfyorg/graph-model/graphScopeId'

vi.mock(import('@/i18n'))

vi.mock(import('@/platform/distribution/types'), () => ({
  isCloud: false,
}))

import { useMissingNodesErrorStore } from './missingNodesErrorStore'

const ROOT = toRootGraphId('11111111-1111-4111-8111-111111111111')
const OTHER_ROOT = toRootGraphId('22222222-2222-4222-8222-222222222222')

describe('missingNodesErrorStore', () => {
  beforeEach(() => {
    useSettingStore().settingValues['Comfy.RightSidePanel.ShowErrorsTab'] = true
    useSettingStore().settingValues['Comfy.ErrorSystem.ShowMissingNodes'] = true
  })

  describe('setMissingNodeTypes', () => {
    it('sets missingNodesError with provided types', () => {
      const store = useMissingNodesErrorStore()
      const types: MissingNodeType[] = [
        { type: 'NodeA', nodeId: '1', isReplaceable: false },
      ]
      store.setMissingNodeTypes(ROOT, types)

      expect(store.missingNodesErrorFor(ROOT)).not.toBeNull()
      expect(store.missingNodesErrorFor(ROOT)?.nodeTypes).toHaveLength(1)
      expect(store.hasMissingNodes(ROOT)).toBe(true)
    })

    it('keeps the error but hides it while the missing nodes warning is off', () => {
      const store = useMissingNodesErrorStore()
      const types: MissingNodeType[] = [
        { type: 'NodeA', nodeId: '1', isReplaceable: false },
      ]
      expect(store.surfaceMissingNodes(ROOT, types)).toBe(true)

      useSettingStore().settingValues['Comfy.ErrorSystem.ShowMissingNodes'] =
        false

      expect(store.surfaceMissingNodes(ROOT, types)).toBe(false)
      expect(store.missingNodesErrorFor(ROOT)?.nodeTypes).toHaveLength(1)
      expect(store.visibleMissingNodesErrorFor(ROOT)).toBeNull()
      expect(store.hasMissingNodes(ROOT)).toBe(false)
      expect(store.missingNodeCount(ROOT)).toBe(0)

      useSettingStore().settingValues['Comfy.ErrorSystem.ShowMissingNodes'] =
        true

      expect(store.hasMissingNodes(ROOT)).toBe(true)
    })

    it('clears missingNodesError when given empty array', () => {
      const store = useMissingNodesErrorStore()
      store.setMissingNodeTypes(ROOT, [
        { type: 'NodeA', nodeId: '1', isReplaceable: false },
      ])
      expect(store.missingNodesErrorFor(ROOT)).not.toBeNull()

      store.setMissingNodeTypes(ROOT, [])
      expect(store.missingNodesErrorFor(ROOT)).toBeNull()
      expect(store.hasMissingNodes(ROOT)).toBe(false)
    })

    it('deduplicates string entries by value', () => {
      const store = useMissingNodesErrorStore()
      store.setMissingNodeTypes(ROOT, [
        'NodeA',
        'NodeA',
        'NodeB',
      ] as MissingNodeType[])

      expect(store.missingNodesErrorFor(ROOT)?.nodeTypes).toHaveLength(2)
    })

    it('deduplicates object entries by nodeId when present', () => {
      const store = useMissingNodesErrorStore()
      store.setMissingNodeTypes(ROOT, [
        { type: 'NodeA', nodeId: '1', isReplaceable: false },
        { type: 'NodeA', nodeId: '1', isReplaceable: false },
        { type: 'NodeA', nodeId: '2', isReplaceable: false },
      ])

      expect(store.missingNodesErrorFor(ROOT)?.nodeTypes).toHaveLength(2)
    })

    it('deduplicates object entries by type when nodeId is absent', () => {
      const store = useMissingNodesErrorStore()
      store.setMissingNodeTypes(ROOT, [
        { type: 'NodeA', isReplaceable: false },
        { type: 'NodeA', isReplaceable: true },
      ] as MissingNodeType[])

      expect(store.missingNodesErrorFor(ROOT)?.nodeTypes).toHaveLength(1)
    })

    it('keeps distinct nodeIds even when type is the same', () => {
      const store = useMissingNodesErrorStore()
      store.setMissingNodeTypes(ROOT, [
        { type: 'NodeA', nodeId: '1', isReplaceable: false },
        { type: 'NodeA', nodeId: '2', isReplaceable: false },
        { type: 'NodeA', nodeId: '3', isReplaceable: false },
      ])

      expect(store.missingNodesErrorFor(ROOT)?.nodeTypes).toHaveLength(3)
    })

    it('deduplicates a mix of string and object entries by their own keys', () => {
      const store = useMissingNodesErrorStore()
      store.setMissingNodeTypes(ROOT, [
        'GroupNode',
        'GroupNode',
        { type: 'NodeA', nodeId: '1', isReplaceable: false },
        { type: 'NodeA', nodeId: '1', isReplaceable: false },
        { type: 'NodeA', nodeId: '2', isReplaceable: false },
        { type: 'NodeB', isReplaceable: false },
        { type: 'NodeB', isReplaceable: false },
      ])

      expect(
        store.missingNodesErrorFor(ROOT)?.nodeTypes,
        'strings dedupe by value, objects by nodeId when present and by type otherwise: GroupNode, NodeA#1, NodeA#2, NodeB',
      ).toHaveLength(4)
    })
  })

  describe('surfaceMissingNodes', () => {
    beforeEach(() => {
      useSettingStore().settingValues['Comfy.RightSidePanel.ShowErrorsTab'] =
        false
    })

    it('stores missing node types and returns false when setting disabled', () => {
      const store = useMissingNodesErrorStore()
      const types: MissingNodeType[] = [
        { type: 'NodeA', nodeId: '1', isReplaceable: false },
      ]
      const shouldShowOverlay = store.surfaceMissingNodes(ROOT, types)

      expect(store.missingNodesErrorFor(ROOT)).not.toBeNull()
      expect(store.missingNodesErrorFor(ROOT)?.nodeTypes).toHaveLength(1)
      expect(store.hasMissingNodes(ROOT)).toBe(true)
      expect(shouldShowOverlay).toBe(false)
    })

    it('returns true when ShowErrorsTab setting is enabled', () => {
      useSettingStore().settingValues['Comfy.RightSidePanel.ShowErrorsTab'] =
        true
      const store = useMissingNodesErrorStore()
      const shouldShowOverlay = store.surfaceMissingNodes(ROOT, [
        { type: 'NodeA', nodeId: '1', isReplaceable: false },
      ])

      expect(shouldShowOverlay).toBe(true)
    })

    it('returns false when ShowErrorsTab setting is disabled', () => {
      useSettingStore().settingValues['Comfy.RightSidePanel.ShowErrorsTab'] =
        false
      const store = useMissingNodesErrorStore()
      const shouldShowOverlay = store.surfaceMissingNodes(ROOT, [
        { type: 'NodeA', nodeId: '1', isReplaceable: false },
      ])

      expect(shouldShowOverlay).toBe(false)
    })

    it('returns false for empty types even when setting is enabled', () => {
      useSettingStore().settingValues['Comfy.RightSidePanel.ShowErrorsTab'] =
        true
      const store = useMissingNodesErrorStore()
      const shouldShowOverlay = store.surfaceMissingNodes(ROOT, [])

      expect(shouldShowOverlay).toBe(false)
    })

    it('deduplicates node types', () => {
      const store = useMissingNodesErrorStore()
      store.surfaceMissingNodes(ROOT, [
        { type: 'NodeA', nodeId: '1', isReplaceable: false },
        { type: 'NodeA', nodeId: '1', isReplaceable: false },
        { type: 'NodeB', nodeId: '2', isReplaceable: false },
      ])

      expect(store.missingNodesErrorFor(ROOT)?.nodeTypes).toHaveLength(2)
    })
  })

  describe('removeMissingNodesByType', () => {
    it('removes matching types from the missing nodes list', () => {
      const store = useMissingNodesErrorStore()
      store.setMissingNodeTypes(ROOT, [
        { type: 'NodeA', nodeId: '1', isReplaceable: false },
        { type: 'NodeB', nodeId: '2', isReplaceable: false },
        { type: 'NodeC', nodeId: '3', isReplaceable: false },
      ])

      store.removeMissingNodesByType(ROOT, ['NodeA', 'NodeC'])

      expect(store.missingNodesErrorFor(ROOT)?.nodeTypes).toHaveLength(1)
      const remaining = store.missingNodesErrorFor(ROOT)?.nodeTypes[0]
      expect(typeof remaining !== 'string' && remaining?.type).toBe('NodeB')
    })

    it('clears missingNodesError when all types are removed', () => {
      const store = useMissingNodesErrorStore()
      store.setMissingNodeTypes(ROOT, [
        { type: 'NodeA', nodeId: '1', isReplaceable: false },
      ])

      store.removeMissingNodesByType(ROOT, ['NodeA'])

      expect(store.missingNodesErrorFor(ROOT)).toBeNull()
      expect(store.hasMissingNodes(ROOT)).toBe(false)
    })

    it('does nothing when missingNodesError is null', () => {
      const store = useMissingNodesErrorStore()
      expect(store.missingNodesErrorFor(ROOT)).toBeNull()

      store.removeMissingNodesByType(ROOT, ['NodeA'])
      expect(store.missingNodesErrorFor(ROOT)).toBeNull()
    })

    it('does nothing when removing non-existent types', () => {
      const store = useMissingNodesErrorStore()
      store.setMissingNodeTypes(ROOT, [
        { type: 'NodeA', nodeId: '1', isReplaceable: false },
      ])

      store.removeMissingNodesByType(ROOT, ['NonExistent'])

      expect(store.missingNodesErrorFor(ROOT)?.nodeTypes).toHaveLength(1)
    })

    it('handles removing from string entries', () => {
      const store = useMissingNodesErrorStore()
      store.setMissingNodeTypes(ROOT, [
        'StringNodeA',
        'StringNodeB',
      ] as MissingNodeType[])

      store.removeMissingNodesByType(ROOT, ['StringNodeA'])

      expect(store.missingNodesErrorFor(ROOT)?.nodeTypes).toHaveLength(1)
    })
  })

  describe('removeMissingNodesByNodeId', () => {
    it('removes entries matching the nodeId', () => {
      const store = useMissingNodesErrorStore()
      store.setMissingNodeTypes(ROOT, [
        { type: 'NodeA', nodeId: '1', isReplaceable: false },
        { type: 'NodeB', nodeId: '2', isReplaceable: false },
      ])

      store.removeMissingNodesByNodeId(ROOT, '1')

      expect(store.missingNodesErrorFor(ROOT)?.nodeTypes).toHaveLength(1)
      const remaining = store.missingNodesErrorFor(ROOT)?.nodeTypes[0]
      expect(typeof remaining !== 'string' && remaining?.nodeId).toBe('2')
    })

    it('keeps string entries (they have no nodeId)', () => {
      const store = useMissingNodesErrorStore()
      store.setMissingNodeTypes(ROOT, [
        'StringNode',
        { type: 'NodeA', nodeId: '1', isReplaceable: false },
      ] as MissingNodeType[])

      store.removeMissingNodesByNodeId(ROOT, '1')

      expect(store.missingNodesErrorFor(ROOT)?.nodeTypes).toHaveLength(1)
      expect(store.missingNodesErrorFor(ROOT)?.nodeTypes[0]).toBe('StringNode')
    })

    it('matches numeric node IDs against string execution IDs', () => {
      const store = useMissingNodesErrorStore()
      store.setMissingNodeTypes(ROOT, [
        { type: 'NodeA', nodeId: 1, isReplaceable: false },
        { type: 'NodeB', nodeId: 2, isReplaceable: false },
      ])

      store.removeMissingNodesByNodeId(ROOT, '1')

      expect(store.missingNodesErrorFor(ROOT)?.nodeTypes).toStrictEqual([
        { type: 'NodeB', nodeId: 2, isReplaceable: false },
      ])
    })

    it('keeps entries with different nodeIds', () => {
      const store = useMissingNodesErrorStore()
      store.setMissingNodeTypes(ROOT, [
        { type: 'NodeA', nodeId: '1', isReplaceable: false },
        { type: 'NodeB', nodeId: '2', isReplaceable: false },
        { type: 'NodeC', nodeId: '3', isReplaceable: false },
      ])

      store.removeMissingNodesByNodeId(ROOT, '2')

      expect(store.missingNodesErrorFor(ROOT)?.nodeTypes).toHaveLength(2)
    })

    it('clears missingNodesError when all object entries are removed', () => {
      const store = useMissingNodesErrorStore()
      store.setMissingNodeTypes(ROOT, [
        { type: 'NodeA', nodeId: '1', isReplaceable: false },
      ])

      store.removeMissingNodesByNodeId(ROOT, '1')

      expect(store.missingNodesErrorFor(ROOT)).toBeNull()
      expect(store.hasMissingNodes(ROOT)).toBe(false)
    })

    it('does nothing when missingNodesError is null', () => {
      const store = useMissingNodesErrorStore()
      store.removeMissingNodesByNodeId(ROOT, '1')
      expect(store.missingNodesErrorFor(ROOT)).toBeNull()
    })
  })

  it.for([
    {
      scenario: 'direct and nested children',
      nodeIds: ['65:70:63', '65:70:80:5', '65:80:5'],
      remaining: ['65:80:5'],
    },
    {
      scenario: 'a sibling sharing a numeric prefix and the container itself',
      nodeIds: ['65:70:1', '65:705:1', '65:70'],
      remaining: ['65:705:1', '65:70'],
    },
    {
      scenario: 'every entry inside the container',
      nodeIds: ['65:70:63', '65:70:64'],
      remaining: null,
    },
    { scenario: 'no recorded error', nodeIds: [], remaining: null },
  ])(
    'removeMissingNodesInContainer removes $scenario',
    ({ nodeIds, remaining }) => {
      const store = useMissingNodesErrorStore()
      store.setMissingNodeTypes(
        ROOT,
        nodeIds.map((nodeId) => ({
          type: nodeId,
          nodeId,
          isReplaceable: false,
        })),
      )

      store.removeMissingNodesInContainer(ROOT, '65:70')

      expect(
        store
          .missingNodesErrorFor(ROOT)
          ?.nodeTypes.map((n) => (typeof n === 'string' ? n : n.nodeId)) ??
          null,
      ).toEqual(remaining)
    },
  )

  it('removeMissingNodesInContainer keeps string entries, which have no node id', () => {
    const store = useMissingNodesErrorStore()
    store.setMissingNodeTypes(ROOT, [
      'StringNode',
      { type: 'A', nodeId: '65:70:1', isReplaceable: false },
    ])

    store.removeMissingNodesInContainer(ROOT, '65:70')

    expect(store.missingNodesErrorFor(ROOT)?.nodeTypes).toEqual(['StringNode'])
  })

  it('keeps each root graph missing nodes separate', () => {
    const store = useMissingNodesErrorStore()
    store.setMissingNodeTypes(ROOT, [
      { type: 'NodeA', nodeId: '1', isReplaceable: false },
    ])
    store.setMissingNodeTypes(OTHER_ROOT, [
      { type: 'NodeB', nodeId: '1', isReplaceable: false },
    ])

    store.removeMissingNodesByNodeId(ROOT, '1')

    expect(store.missingNodesErrorFor(ROOT)).toBeNull()
    expect(store.missingNodesErrorFor(OTHER_ROOT)?.nodeTypes).toEqual([
      { type: 'NodeB', nodeId: '1', isReplaceable: false },
    ])
    expect(store.hasMissingNodes(OTHER_ROOT)).toBe(true)
  })

  it.for([
    { loading: false, pending: [] },
    {
      loading: true,
      pending: [{ type: 'NodeA', nodeId: '1', isReplaceable: false }],
    },
  ])(
    'prunes the owning workflow pending warnings only when its graph is not loading: loading=$loading',
    ({ loading, pending }) => {
      const graph = fromPartial<LGraph>({ id: ROOT })
      const workflow = fromPartial<ComfyWorkflow>({
        graph,
        pendingWarnings: {
          missingNodeTypes: [
            { type: 'NodeA', nodeId: '1', isReplaceable: false },
          ],
        },
      })
      Object.assign(useWorkflowStore(), { openWorkflows: [workflow] })
      if (loading) beginGraphLoad(graph)

      useMissingNodesErrorStore().removeMissingNodesByNodeId(ROOT, '1')

      expect(workflow.pendingWarnings?.missingNodeTypes ?? []).toEqual(pending)
    },
  )

  it('counts an appearance for each root graph that gains missing nodes', () => {
    const store = useMissingNodesErrorStore()
    store.setMissingNodeTypes(ROOT, ['NodeA'])
    store.setMissingNodeTypes(OTHER_ROOT, ['NodeB'])
    store.setMissingNodeTypes(ROOT, ['NodeA', 'NodeC'])

    expect(store.appearances).toBe(2)
  })
})
