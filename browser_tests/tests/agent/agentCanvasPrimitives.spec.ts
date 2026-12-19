import { expect } from '@playwright/test'

import { comfyPageFixture as test } from '@e2e/fixtures/ComfyPage'
import { fitToViewInstant } from '@e2e/fixtures/utils/fitToView'

test.describe('Agent canvas primitives', { tag: '@agent' }, () => {
  test('select-only preserves the semantic workflow graph', async ({
    comfyPage,
  }) => {
    const node = await comfyPage.nodeOps.getFirstNodeRef()
    expect(node).not.toBeNull()
    if (!node) return

    await node.centerOnNode()
    const before = await comfyPage.nodeOps.getSerializedGraph()
    await node.click('title')

    await expect
      .poll(() => comfyPage.nodeOps.getSelectedNodeIds())
      .toEqual([node.id])
    await expect
      .poll(() => comfyPage.nodeOps.getSerializedGraph())
      .toEqual(before)
  })

  test('focuses a known node without changing its graph data', async ({
    comfyPage,
  }) => {
    const node = await comfyPage.nodeOps.getFirstNodeRef()
    expect(node).not.toBeNull()
    if (!node) return
    const nodeTitle = await node.getProperty<string>('title')

    await comfyPage.canvasOps.pan({ x: 400, y: 250 })
    const view = await comfyPage.canvas.boundingBox()
    if (!view) throw new Error('Canvas bounding box not available')
    const center = { x: view.x + view.width / 2, y: view.y + view.height / 2 }
    const offCenter = await comfyPage.canvasOps.getNodeCenterByTitle(nodeTitle)
    if (!offCenter) throw new Error(`Node ${node.id} center not found`)
    expect(
      Math.hypot(offCenter.x - center.x, offCenter.y - center.y),
      'node starts off-centre',
    ).toBeGreaterThan(100)

    const before = await comfyPage.nodeOps.getSerializedGraphWithoutViewport()
    await node.centerOnNode()

    const centered = await comfyPage.canvasOps.getNodeCenterByTitle(nodeTitle)
    if (!centered) throw new Error(`Node ${node.id} center not found`)
    expect(centered.x, 'node centred horizontally').toBeCloseTo(center.x, -1)
    expect(centered.y, 'node centred vertically').toBeCloseTo(center.y, -1)
    expect(await comfyPage.nodeOps.getSerializedGraphWithoutViewport()).toEqual(
      before,
    )
  })

  test('fits the complete graph when a node is selected', async ({
    comfyPage,
  }) => {
    const node = await comfyPage.nodeOps.getFirstNodeRef()
    expect(node).not.toBeNull()
    if (!node) return
    await node.click('title')

    await comfyPage.canvasOps.setScale(3)
    expect(
      await comfyPage.canvasOps.getNodesOutsideViewportCount(),
      'graph does not fit before the call',
    ).toBeGreaterThan(0)

    await fitToViewInstant(comfyPage)

    expect(
      await comfyPage.canvasOps.getNodesOutsideViewportCount(),
      'every node is in view after the call',
    ).toBe(0)
  })

  test('moves one selected node and keeps its connection slots aligned', async ({
    comfyPage,
  }) => {
    const node = await comfyPage.nodeOps.getFirstNodeRef()
    expect(node).not.toBeNull()
    if (!node) return

    await node.centerOnNode()
    const before = await comfyPage.canvasOps.getNodeGeometry(node.id)
    const otherNodes = async () =>
      (await comfyPage.nodeOps.getSerializedGraph()).nodes.filter(
        (other) => String(other.id) !== node.id,
      )
    const otherNodesBefore = await otherNodes()
    await node.dragBy({ x: 40, y: 20 })
    const after = await comfyPage.canvasOps.getNodeGeometry(node.id)

    comfyPage.canvasOps.expectSlotsTrackedNode(after, before)
    expect(await otherNodes(), 'only the dragged node moved').toEqual(
      otherNodesBefore,
    )
  })
})
