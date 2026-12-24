import type { NodeId } from '@comfyorg/graph-model/nodeId'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import { describe, expect, it, onTestFinished } from 'vitest'
import { effectScope, nextTick, ref } from 'vue'

import { useDeferredNodeMount } from '@/renderer/extensions/vueNodes/composables/useDeferredNodeMount'

const ids = (...values: string[]) => values.map(toNodeId)

function setup({
  lowQuality,
  inView,
}: {
  lowQuality: boolean
  inView: NodeId[]
}) {
  const graphKey = ref<string | undefined>('graph-a')
  const nodeIds = ref(ids('a', 'b', 'c'))
  const isLowQuality = ref(lowQuality)
  const view = ref(inView)
  const scope = effectScope()
  onTestFinished(() => scope.stop())
  const { isNodeMounted } = scope.run(() =>
    useDeferredNodeMount({
      graphKey,
      nodeIds,
      isLowQuality,
      keptNodeIds: ref(new Set(ids('c'))),
      isNodeInView: (id) => view.value.includes(id),
      viewVersion: () => view.value,
    }),
  )!
  const mounted = () => nodeIds.value.filter(isNodeMounted)
  return { graphKey, nodeIds, isLowQuality, view, mounted }
}

describe('useDeferredNodeMount', () => {
  it('mounts every node of a graph loaded above the threshold', () => {
    const { mounted } = setup({ lowQuality: false, inView: [] })

    expect(mounted()).toEqual(ids('a', 'b', 'c'))
  })

  it('mounts only visible and kept nodes on the first zoom-in, then the rest as they scroll into view', async () => {
    const { isLowQuality, view, mounted } = setup({
      lowQuality: true,
      inView: ids('a'),
    })
    expect(mounted()).toEqual(ids('c'))

    isLowQuality.value = false
    expect(mounted()).toEqual(ids('a', 'c'))

    view.value = ids('b')
    await nextTick()
    expect(mounted()).toEqual(ids('a', 'b', 'c'))
  })

  it('restores every previously mounted node on later zoom-ins', async () => {
    const { isLowQuality, view, mounted } = setup({
      lowQuality: true,
      inView: ids('a'),
    })
    isLowQuality.value = false
    await nextTick()
    isLowQuality.value = true
    await nextTick()
    view.value = []

    isLowQuality.value = false
    expect(mounted()).toEqual(ids('a', 'c'))
  })

  it('does not carry mount history into another graph that reuses node ids', async () => {
    const { graphKey, isLowQuality, view, mounted } = setup({
      lowQuality: false,
      inView: [],
    })
    isLowQuality.value = true
    await nextTick()

    graphKey.value = 'graph-b'
    await nextTick()
    isLowQuality.value = false

    expect(mounted()).toEqual(ids('c'))
    view.value = ids('a')
    await nextTick()
    expect(mounted()).toEqual(ids('a', 'c'))
  })

  it('mounts every node of a graph switched to above the threshold', async () => {
    const { graphKey, isLowQuality, mounted } = setup({
      lowQuality: true,
      inView: [],
    })
    isLowQuality.value = false
    expect(mounted()).toEqual(ids('c'))

    graphKey.value = 'graph-b'
    await nextTick()

    expect(mounted()).toEqual(ids('a', 'b', 'c'))
  })

  it('mounts nodes added above the threshold immediately', async () => {
    const { nodeIds, mounted } = setup({ lowQuality: false, inView: [] })

    nodeIds.value = [...nodeIds.value, toNodeId('d')]
    await nextTick()

    expect(mounted()).toEqual(ids('a', 'b', 'c', 'd'))
  })
})
