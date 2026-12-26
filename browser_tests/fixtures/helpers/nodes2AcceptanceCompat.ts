import type { NodeId } from '@comfyorg/graph-model/nodeId'
import type { ComfyPage } from '@e2e/fixtures/ComfyPage'
import { comfyExpect as expect } from '@e2e/fixtures/ComfyPage'
import { openErrorsTab } from '@e2e/fixtures/helpers/ErrorsTabHelper'
import { STAND_IN_TYPE } from '@e2e/reporters/nodes2Acceptance/layoutBaseline'

/** Run A: the ComfyCompatibilityNodes pack is installed beside the packs. */
export const COMPAT_PACK_INSTALLED = !!process.env.NODES2_ACCEPTANCE_COMPAT_PACK

function swapsInThisRun(comfyPage: ComfyPage) {
  return COMPAT_PACK_INSTALLED && comfyPage.isVueNodes
}

async function standIns(comfyPage: ComfyPage): Promise<Map<string, string>> {
  const replacements = await comfyPage.page.evaluate(async () => {
    const response = await window.app!.api.fetchApi(
      '/node_replacements?kinds=compatibility',
    )
    return (await response.json()) as Record<
      string,
      { new_node_id: string; kind?: string }[]
    >
  })
  const standInFor = new Map(
    Object.entries(replacements).flatMap(([original, entries]) =>
      entries
        .filter((entry) => entry.kind === 'compatibility')
        .slice(0, 1)
        .map((entry) => [original, entry.new_node_id] as const),
    ),
  )
  expect(
    standInFor.size,
    'Run A: ComfyCompatibilityNodes registered no stand-ins, so the original packs would be measured as stand-ins',
  ).toBeGreaterThan(0)
  return standInFor
}

async function nodesWithStandIns(comfyPage: ComfyPage): Promise<NodeId[]> {
  const originals = [...(await standIns(comfyPage)).keys()]
  return comfyPage.page.evaluate(
    (types) =>
      window
        .app!.graph.nodes.filter((node) => types.includes(node.type))
        .map((node) => node.id),
    originals,
  )
}

async function expectStandIns(comfyPage: ComfyPage, ids: readonly NodeId[]) {
  await expect
    .poll(
      () =>
        comfyPage.page.evaluate(
          (nodeIds) =>
            nodeIds.map(
              (id) => window.app!.graph.getNodeById(id)?.type ?? 'removed',
            ),
          ids,
        ),
      { message: 'nodes swapped for their compatible replacements' },
    )
    .toEqual(ids.map(() => expect.stringMatching(STAND_IN_TYPE)))
  await comfyPage.page.evaluate(() => window.app!.canvas.deselectAll())
}

/** Run A: the type a Nodes 2.0 user ends up with, which is the stand-in once the offer is accepted. */
export async function typesOnNodes2(
  comfyPage: ComfyPage,
  types: readonly string[],
): Promise<string[]> {
  if (!COMPAT_PACK_INSTALLED) return [...types]
  const standInFor = await standIns(comfyPage)
  return types.map((type) => standInFor.get(type) ?? type)
}

/**
 * Run A on Nodes 2.0: accepts the offer the way a user would, by opening the
 * Issues tab, when the loaded workflow has nodes with stand-ins.
 */
export async function acceptCompatibilityOffer(comfyPage: ComfyPage) {
  if (!swapsInThisRun(comfyPage)) return
  const ids = await nodesWithStandIns(comfyPage)
  if (!ids.length) return
  await openErrorsTab(comfyPage)
  const offer = comfyPage.page.getByTestId('compatibility-offer-group')
  await offer
    .getByRole('button', { name: /^Use Compatible Replacement/ })
    .click()
  await expect(offer).toBeHidden()
  await expectStandIns(comfyPage, ids)
  await comfyPage.menu.propertiesPanel.close()
}

/** Run A: swaps a node added after the workflow loaded through its Repair menu. */
export async function swapForCompatibleReplacement(
  comfyPage: ComfyPage,
  nodeId: NodeId,
) {
  if (!swapsInThisRun(comfyPage)) return
  if (!(await nodesWithStandIns(comfyPage)).includes(nodeId)) return
  await comfyPage.contextMenu.openForVueNode(
    comfyPage.vueNodes.getNodeLocator(nodeId).locator('.lg-node-header'),
  )
  await comfyPage.contextMenu.clickMenuItemExact('Use Compatible Replacement')
  await expectStandIns(comfyPage, [nodeId])
}
