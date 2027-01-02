import { describe, expect, it } from 'vitest'
import { computed, shallowRef } from 'vue'

import { LGraph } from '@/lib/litegraph/src/litegraph'
import {
  provideViewedRootGraph,
  viewedRootGraph,
} from '@/platform/workflow/management/viewedRootGraph'

describe('viewedRootGraph', () => {
  it('reacts to a source registered after it was first read', () => {
    const viewed = computed(() => viewedRootGraph())
    expect(viewed.value).toBeNull()
    const shown = shallowRef<LGraph | null>(null)
    const withdraw = provideViewedRootGraph(() => shown.value)
    const graph = new LGraph()

    shown.value = graph

    expect(viewed.value).toBe(graph)
    withdraw()
    expect(viewed.value).toBeNull()
  })

  it('keeps a newer source when an older one is withdrawn', () => {
    const second = new LGraph()
    const withdrawFirst = provideViewedRootGraph(() => new LGraph())
    const withdrawSecond = provideViewedRootGraph(() => second)

    withdrawFirst()

    expect(viewedRootGraph()).toBe(second)
    withdrawSecond()
  })
})
