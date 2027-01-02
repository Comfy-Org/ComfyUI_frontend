import { toRootGraphId } from '@comfyorg/graph-model/graphScopeId'
import type { RootGraphId } from '@comfyorg/graph-model/graphScopeId'
import { shallowRef } from 'vue'

import type { LGraph } from '@/lib/litegraph/src/litegraph'

type ViewedRootGraphSource = () => LGraph | null

const noCanvas: ViewedRootGraphSource = () => null

const source = shallowRef<ViewedRootGraphSource>(noCanvas)

export function viewedRootGraph(): LGraph | null {
  return source.value()
}

export function viewedRootGraphId(): RootGraphId | undefined {
  const rootGraph = viewedRootGraph()
  return rootGraph ? toRootGraphId(rootGraph.id) : undefined
}

export function provideViewedRootGraph(
  next: ViewedRootGraphSource,
): () => void {
  source.value = next
  return () => {
    if (source.value === next) source.value = noCanvas
  }
}
