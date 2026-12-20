import { shallowRef } from 'vue'

import type { LGraph } from '@/lib/litegraph/src/litegraph'
import { toRootGraphId } from '@comfyorg/graph-model/graphScopeId'
import type { RootGraphId } from '@comfyorg/graph-model/graphScopeId'

type ViewedRootGraphSource = () => LGraph | null

const noCanvas: ViewedRootGraphSource = () => null

const source = shallowRef<ViewedRootGraphSource>(noCanvas)

/** The root graph on screen, read reactively from the source the canvas registered. */
export function viewedRootGraph(): LGraph | null {
  return source.value()
}

/** The ID of the root graph on screen, or undefined without one. */
export function viewedRootGraphId(): RootGraphId | undefined {
  const rootGraph = viewedRootGraph()
  return rootGraph ? toRootGraphId(rootGraph.id) : undefined
}

/** Lets the canvas layer supply the root graph on screen; the returned function withdraws it. */
export function provideViewedRootGraph(
  next: ViewedRootGraphSource,
): () => void {
  source.value = next
  return () => {
    if (source.value === next) source.value = noCanvas
  }
}
