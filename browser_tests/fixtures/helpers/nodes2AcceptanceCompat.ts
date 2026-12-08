import type { NodeId } from '@comfyorg/graph-model/nodeId'

import type { ComfyPage } from '@e2e/fixtures/ComfyPage'
import { comfyExpect as expect } from '@e2e/fixtures/ComfyPage'

const COMPAT_PACK_INSTALLED = !!process.env.NODES2_ACCEPTANCE_COMPAT_PACK

function swapsInThisRun(comfyPage: ComfyPage) {
  return COMPAT_PACK_INSTALLED && comfyPage.isVueNodes
}

async function nodesWithStandIns(comfyPage: ComfyPage): Promise<NodeId[]> {
  return comfyPage.page.evaluate(() =>
    window
      .app!.graph.nodes.filter(
        (node) =>
          `${node.type} (Compat)` in window.LiteGraph!.registered_node_types
      )
      .map((node) => node.id)
  )
}

async function expectStandIns(comfyPage: ComfyPage, ids: readonly NodeId[]) {
  await expect
    .poll(
      () =>
        comfyPage.page.evaluate(
          (nodeIds) =>
            nodeIds.map(
              (id) => window.app!.graph.getNodeById(id)?.type ?? 'removed'
            ),
          ids
        ),
      { message: 'nodes swapped for their compatible replacements' }
    )
    .toEqual(ids.map(() => expect.stringMatching(/ \(Compat\)$/)))
  await comfyPage.page.evaluate(() => window.app!.canvas.deselectAll())
}

/** Run A: the type a Nodes 2.0 user ends up with, which is the stand-in once the offer is accepted. */
export async function typesOnNodes2(
  comfyPage: ComfyPage,
  types: readonly string[]
): Promise<string[]> {
  if (!COMPAT_PACK_INSTALLED) return [...types]
  return comfyPage.page.evaluate(
    (originals) =>
      originals.map((type) =>
        `${type} (Compat)` in window.LiteGraph!.registered_node_types
          ? `${type} (Compat)`
          : type
      ),
    types
  )
}

/** Run A: accepts the load-time offer, as a user would, when the loaded workflow has nodes with stand-ins. */
export async function acceptCompatibilityOffer(comfyPage: ComfyPage) {
  if (!swapsInThisRun(comfyPage)) return
  const ids = await nodesWithStandIns(comfyPage)
  if (!ids.length) return
  const offer = comfyPage.page.getByTestId('compatibility-offer-group')
  await offer
    .getByRole('button', { name: /^Use Compatible Replacement/ })
    .click()
  await expect(offer).toBeHidden()
  await expectStandIns(comfyPage, ids)
  await comfyPage.settings.setSetting('Comfy.RightSidePanel.IsOpen', false)
}

/** Run A: swaps a node added after the workflow loaded through its Repair menu. */
export async function swapForCompatibleReplacement(
  comfyPage: ComfyPage,
  nodeId: NodeId
) {
  if (!swapsInThisRun(comfyPage)) return
  if (!(await nodesWithStandIns(comfyPage)).includes(nodeId)) return
  await comfyPage.contextMenu.openForVueNode(
    comfyPage.vueNodes.getNodeLocator(nodeId).locator('.lg-node-header')
  )
  await comfyPage.contextMenu.clickMenuItemExact('Use Compatible Replacement')
  await expectStandIns(comfyPage, [nodeId])
}
