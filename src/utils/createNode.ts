import { useToast } from '@/components/ui/toast/toastStore'
import { t } from '@/i18n'
import type { LGraphCanvas, LGraphNode } from '@/lib/litegraph/src/litegraph'
import { LiteGraph } from '@/lib/litegraph/src/litegraph'
import type { NodeAddSource } from '@comfyorg/telemetry/types'
import { withNodeAddSource } from '@/platform/telemetry/nodeAdded/nodeAddSource'
import { useNodeZIndex } from '@/renderer/extensions/vueNodes/composables/useNodeZIndex'
import { isSelectOnly } from '@/utils/litegraphUtil'

/**
 * Extract & Promisify Litegraph.createNode to allow for positioning
 * @param canvas
 * @param name
 * @param source node-add telemetry source; wraps the synchronous `graph.add`
 */
export async function createNode(
  canvas: LGraphCanvas,
  name: string,
  source?: NodeAddSource
): Promise<LGraphNode | null> {
  if (!name) {
    return null
  }
  if (isSelectOnly(canvas)) {
    return null
  }

  const {
    graph,
    graph_mouse: [posX, posY]
  } = canvas
  const newNode = LiteGraph.createNode(name, undefined, {
    targetGraph: graph ?? undefined
  })
  await new Promise((r) => setTimeout(r, 0))

  if (newNode && graph) {
    newNode.pos = [posX, posY]
    const add = () => graph.add(newNode) ?? null
    const addedNode = source ? withNodeAddSource(source, add) : add()

    if (addedNode) {
      useNodeZIndex().bringNodeToFront(addedNode.id)
      graph.change()
    }
    return addedNode
  } else {
    useToast().warning(t('assetBrowser.failedToCreateNode'))
    return null
  }
}
