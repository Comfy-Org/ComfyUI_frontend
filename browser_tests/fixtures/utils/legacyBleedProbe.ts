import type { NodeId } from '@comfyorg/graph-model/nodeId'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import type { ComfyPage } from '@e2e/fixtures/ComfyPage'
import { TestIds } from '@e2e/fixtures/selectors'
import type { Page } from '@playwright/test'
import { expect } from '@playwright/test'

export const bleedProbeMarkerReach = 32

async function addLegacyBleedProbe(page: Page): Promise<NodeId> {
  return toNodeId(
    await page.evaluate((markerReach) => {
      const { app, LiteGraph } = window
      if (!app || !LiteGraph) throw new Error('the app is not loaded')
      const markerHeight = 40
      class BleedProbe extends LiteGraph.LGraphNode {
        constructor(title: string) {
          super(title)
          this.addWidget('text', 'neighbor', '', () => {})
          this.addCustomWidget({
            name: 'marker',
            type: 'bleed_probe',
            value: 0,
            options: {},
            y: 0,
            computeSize: () => [200, markerHeight],
            draw(ctx, _node, _width, y) {
              ctx.fillStyle = '#ff00ff'
              ctx.fillRect(-6, y - 6, 12, 12)
              ctx.fillRect(
                -markerReach,
                y + markerHeight - markerReach,
                2 * markerReach,
                2 * markerReach,
              )
            },
            mouse(this: { value: number }) {
              this.value++
              return true
            },
          })
          this.addWidget('text', 'below', '', () => {})
        }
      }
      LiteGraph.registerNodeType('test/BleedProbe', BleedProbe)
      const node = LiteGraph.createNode('test/BleedProbe')
      if (!node) throw new Error('test/BleedProbe did not register')
      node.pos = [400, 200]
      app.graph.add(node)
      return String(node.id)
    }, bleedProbeMarkerReach),
  )
}

export async function openBleedProbe(comfyPage: ComfyPage) {
  const nodeId = await addLegacyBleedProbe(comfyPage.page)
  const node = comfyPage.vueNodes.getNodeLocator(nodeId)
  const markerRow = node
    .getByTestId(TestIds.widgets.widget)
    .and(comfyPage.page.locator('[data-widget-name="marker"]'))
  const neighbor = node.getByRole('textbox', { name: 'neighbor' })
  const below = node.getByRole('textbox', { name: 'below' })
  await expect(markerRow).toBeVisible()
  await expect(neighbor).toBeVisible()
  await expect(below).toBeVisible()
  return { nodeId, markerRow, neighbor, below }
}

export function readBleedProbeMouseCalls(
  page: Page,
  nodeId: NodeId,
): Promise<number> {
  return page.evaluate((id) => {
    const marker = window.app?.graph
      .getNodeById(id)
      ?.widgets?.find((widget) => widget.name === 'marker')
    if (typeof marker?.value !== 'number')
      throw new Error(`node ${id} has no marker widget counting clicks`)
    return marker.value
  }, nodeId)
}
