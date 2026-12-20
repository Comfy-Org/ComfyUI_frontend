import { effectScope, ref } from 'vue'
import { assert, describe, expect, it, vi } from 'vitest'

import { createNodeLocatorId } from '@comfyorg/graph-model/nodeIdentification'
import { toNodeId } from '@comfyorg/graph-model/nodeId'

import type { SelectedNode } from './useCanvasSelection'
import { selectedNodeKey, useCanvasSelection } from './useCanvasSelection'

const nodeA: SelectedNode = { id: '1', title: 'Load Checkpoint' }
const nodeB: SelectedNode = { id: '2', title: 'KSampler' }

describe('useCanvasSelection', () => {
  it('reports only new user additions, not restoration, removal or consumption', () => {
    const selection = ref<SelectedNode[]>([])
    const isTracking = ref(false)
    const onNodesAdded = vi.fn()
    const { staged, add, replace, remove, consume } = useCanvasSelection({
      selection,
      isTracking,
      isLive: true,
      onNodesAdded,
    })
    replace([nodeA])
    selection.value = [nodeA]
    isTracking.value = true
    expect(staged.value).toEqual([nodeA])
    expect(onNodesAdded).not.toHaveBeenCalled()
    add(nodeA)
    expect(onNodesAdded).not.toHaveBeenCalled()
    add(nodeB)
    expect(onNodesAdded).toHaveBeenCalledTimes(1)
    remove(selectedNodeKey(nodeB))
    consume()
    replace([nodeA])
    expect(onNodesAdded).toHaveBeenCalledTimes(1)
    selection.value = [nodeA, nodeB]
    expect(staged.value).toEqual([nodeA, nodeB])
    expect(onNodesAdded).toHaveBeenCalledTimes(2)
  })

  it('stages the current selection only while live', () => {
    const selection = ref<SelectedNode[]>([nodeA])
    const isLive = ref(false)
    const { staged } = useCanvasSelection({ selection, isLive })
    expect(staged.value).toEqual([])

    isLive.value = true
    expect(staged.value).toEqual([nodeA])
  })

  it('does not track selection while the agent flag is disabled', () => {
    const selection = ref<SelectedNode[]>([nodeA])
    const enabled = ref(false)
    const { staged } = useCanvasSelection({
      selection,
      isLive: ref(true),
      enabled,
    })

    expect(staged.value).toEqual([])
    selection.value = [nodeB]
    expect(staged.value).toEqual([])

    enabled.value = true
    expect(staged.value).toEqual([nodeB])
  })

  it('accepts an unchanged dismissed selection after the feature is re-enabled', () => {
    const selection = ref<SelectedNode[]>([nodeA])
    const enabled = ref(true)
    const { staged, remove } = useCanvasSelection({
      selection,
      isLive: ref(true),
      enabled,
    })

    remove(selectedNodeKey(nodeA))
    enabled.value = false
    enabled.value = true

    expect(staged.value).toEqual([nodeA])
  })

  it('stops a selection watcher created after enabling when its scope stops', () => {
    const scope = effectScope()
    const selection = ref<SelectedNode[]>([nodeA])
    const enabled = ref(false)
    const staged = scope.run(
      () =>
        useCanvasSelection({
          selection,
          isLive: ref(true),
          enabled,
        }).staged,
    )
    assert.exists(staged, 'selection scope did not run')

    enabled.value = true
    expect(staged.value).toEqual([nodeA])
    scope.stop()
    selection.value = [nodeB]

    expect(staged.value).toEqual([nodeA])
  })

  it('clears on submit and does not re-stage the same selection', async () => {
    const selection = ref<SelectedNode[]>([nodeA])
    const { staged, consume } = useCanvasSelection({
      selection,
      isLive: ref(true),
    })
    expect(staged.value).toEqual([nodeA])

    expect(consume()).toEqual([nodeA])
    expect(staged.value).toEqual([])

    selection.value = [nodeA]
    await Promise.resolve()
    expect(staged.value).toEqual([])
  })

  it('re-stages when the selection changes', () => {
    const selection = ref<SelectedNode[]>([nodeA])
    const { staged, consume } = useCanvasSelection({
      selection,
      isLive: ref(true),
    })
    consume()
    selection.value = [nodeA, nodeB]
    expect(staged.value).toEqual([nodeA, nodeB])
  })

  it('keeps staged references unchanged while canvas tracking is inactive', () => {
    const selection = ref<SelectedNode[]>([nodeA])
    const isTracking = ref(false)
    const { staged, add } = useCanvasSelection({
      selection,
      isLive: ref(true),
      isTracking,
    })
    add(nodeB)

    selection.value = [nodeA]
    expect(staged.value).toEqual([nodeB])

    isTracking.value = true
    expect(staged.value).toEqual([nodeA])
  })

  it('retains staged nodes outside the projected selection scope', () => {
    const offScopeNode = {
      ...nodeB,
      locatorId: createNodeLocatorId(null, toNodeId(2)),
    }
    const selection = ref<SelectedNode[]>([])
    const isTracking = ref(false)
    const { staged, add } = useCanvasSelection({
      selection,
      isLive: ref(true),
      isTracking,
      retainStagedNode: (node) =>
        selectedNodeKey(node) === selectedNodeKey(offScopeNode),
    })
    add(offScopeNode)

    isTracking.value = true
    selection.value = [nodeA]

    expect(staged.value).toEqual([offScopeNode, nodeA])
  })

  it('replaces staged references during an explicit restore', () => {
    const { staged, replace } = useCanvasSelection({
      selection: ref<SelectedNode[]>([nodeA]),
      isLive: ref(true),
    })

    replace([nodeB])

    expect(staged.value).toEqual([nodeB])
  })

  it('deduplicates locators while retaining same-id nodes from other graphs', () => {
    const rootNode: SelectedNode = {
      id: 'shared',
      locatorId: createNodeLocatorId(null, toNodeId('shared')),
      title: 'Root twin',
    }
    const subgraphNode: SelectedNode = {
      id: 'shared',
      locatorId: createNodeLocatorId(
        '00000000-0000-0000-0000-000000000001',
        toNodeId('shared'),
      ),
      title: 'Subgraph twin',
    }
    const { staged, add } = useCanvasSelection({
      selection: ref<SelectedNode[]>([]),
      isLive: ref(true),
    })

    add(rootNode)
    add(rootNode)
    add(subgraphNode)

    expect(staged.value).toEqual([rootNode, subgraphNode])
  })

  it('drops a tag on remove but keeps the rest', () => {
    const selection = ref<SelectedNode[]>([nodeA, nodeB])
    const { staged, remove } = useCanvasSelection({
      selection,
      isLive: ref(true),
    })
    remove(selectedNodeKey(nodeA))
    expect(staged.value).toEqual([nodeB])
  })

  it.for(['11/1', '[["11"],"1"]'])(
    'keeps root %s and an interior reference independently removable',
    (id) => {
      const root: SelectedNode = { id, address: id, title: 'Root' }
      const interior: SelectedNode = {
        id: '1',
        locatorId: createNodeLocatorId(
          '00000000-0000-0000-0000-000000000001',
          toNodeId('1'),
        ),
        address: '11/1',
        hostPath: ['11'],
        title: 'Interior',
      }
      const { staged, add, remove } = useCanvasSelection({
        selection: [],
        isLive: true,
      })

      add(root)
      add(interior)
      expect(staged.value).toEqual([root, interior])
      remove(selectedNodeKey(interior))
      expect(staged.value).toEqual([root])
    },
  )

  it('keeps a cleared selection dismissed until the selection changes', () => {
    const selection = ref<SelectedNode[]>([nodeA])
    const { staged, dismissed, remove } = useCanvasSelection({
      selection,
      isLive: ref(true),
    })

    remove(selectedNodeKey(nodeA))
    expect(dismissed()).toBe(true)

    selection.value = [{ ...nodeA }]
    expect(dismissed()).toBe(true)

    selection.value = [nodeB]
    expect(dismissed()).toBe(false)
    expect(staged.value).toEqual([nodeB])
  })

  it('preserves dismissal through hydration only in the same workflow', () => {
    const selection = ref<SelectedNode[]>([nodeA])
    const isLive = ref(true)
    const scope = ref<string | null>('workflows/Unsaved Workflow.json')
    const dismissedSignature = ref<string | null>(null)
    const { staged, remove } = useCanvasSelection({
      selection,
      isLive,
      scope,
      dismissedSignature,
    })

    remove(selectedNodeKey(nodeA))
    isLive.value = false
    selection.value = []
    selection.value = [nodeA]
    isLive.value = true
    expect(staged.value).toEqual([])

    scope.value = 'workflows/Unsaved Workflow (2).json'
    expect(staged.value).toEqual([nodeA])
    expect(dismissedSignature.value).toBeNull()
  })
})
