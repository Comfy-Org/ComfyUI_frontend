import { nextTick } from 'vue'

import { visibleCanvasViewport } from '@/composables/canvas/visibleCanvasViewport'
import type { LGraphCanvas, LGraphNode } from '@/lib/litegraph/src/litegraph'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { useApp } from '@/scripts/appInstance'
import { useSubgraphNavigationStore } from '@/stores/subgraphNavigationStore'
import { getNodeByExecutionId } from '@/utils/graphTraversalUtil'

async function waitForAnimationFrame() {
  await new Promise<void>((resolve) => {
    const timeoutId = window.setTimeout(resolve, 100)
    requestAnimationFrame(() => {
      window.clearTimeout(timeoutId)
      resolve()
    })
  })
}

async function waitForCanvasNavigation() {
  await nextTick()

  // Double frame waits for LiteGraph's internal canvas cycle. The timeout
  // keeps focus calls from hanging while the document is backgrounded.
  await waitForAnimationFrame()
  await waitForAnimationFrame()
}

export function useFocusNode() {
  const canvasStore = useCanvasStore()
  const navigationStore = useSubgraphNavigationStore()

  /** Opens the graph that holds `node`; returns the canvas once it is ready to frame it. */
  async function openGraphOf(node: LGraphNode): Promise<LGraphCanvas | null> {
    const canvas = canvasStore.canvas
    if (!canvas || !node.graph) return null

    const graphChanged = canvas.graph !== node.graph
    const navigated = await navigationStore.navigateToGraph(node.graph)
    if (!navigated) return null
    if (graphChanged) await waitForCanvasNavigation()

    const activeCanvas = canvasStore.canvas
    return activeCanvas?.graph === node.graph && node.graph.nodes.includes(node)
      ? activeCanvas
      : null
  }

  async function focusNodeInstance(node: LGraphNode) {
    const activeCanvas = await openGraphOf(node)
    if (!activeCanvas) return
    activeCanvas.animateToBounds(node.boundingRect, {
      viewport: visibleCanvasViewport(activeCanvas),
    })
  }

  /* Locate and focus a node on the canvas by its execution ID. */
  async function focusNode(
    nodeId: string,
    executionIdMap?: Map<string, LGraphNode>,
  ) {
    if (!canvasStore.canvas) return

    const graphNode = executionIdMap
      ? executionIdMap.get(nodeId)
      : getNodeByExecutionId(useApp().rootGraph, nodeId)
    if (!graphNode?.graph) return

    await focusNodeInstance(graphNode)
  }

  return {
    focusNode,
    focusNodeInstance,
    openGraphOf,
  }
}
