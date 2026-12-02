import { toNodeId } from '@comfyorg/graph-model/nodeId'
import type { GetExtensionsResponse } from '@comfyorg/ingest-types'

import type { ComfyPage } from '@e2e/fixtures/ComfyPage'
import { comfyExpect as expect } from '@e2e/fixtures/ComfyPage'
import {
  V4_MENU_LABEL,
  V4_MODEL_LABEL,
  V4_PACK_RECORDS,
  V4_PACK_SCRIPT,
  V4_REVIEWED_TITLE,
  V4_STATUS_PENDING,
  V4_STATUS_REVIEWED,
  v4PackSource
} from '@e2e/fixtures/data/nodeApiV4Pack'
import { test } from '@e2e/fixtures/legacyNodeBadgeFixture'
import { VueNodeFixture } from '@e2e/fixtures/utils/vueNodeFixtures'

test.beforeEach(async ({ page }) => {
  await page.route('**/extensions', (route) =>
    route.fulfill({ json: [V4_PACK_SCRIPT] satisfies GetExtensionsResponse })
  )
  await page.route('**/extension_packs', (route) =>
    route.fulfill({ json: V4_PACK_RECORDS })
  )
  await page.route(`**${V4_PACK_SCRIPT}*`, (route) =>
    route.fulfill({ contentType: 'text/javascript', body: v4PackSource })
  )
})

function addSampler(comfyPage: ComfyPage): Promise<string> {
  return comfyPage.searchBoxV2.addNodeAndGetId('KSampler', {
    position: { x: 400, y: 300 }
  })
}

async function addVueSampler(comfyPage: ComfyPage): Promise<VueNodeFixture> {
  const nodeId = await addSampler(comfyPage)
  return new VueNodeFixture(comfyPage.vueNodes.getNodeLocator(nodeId))
}

test.describe(
  'A pack importing /comfy/api/v4.js, under Vue nodes',
  { tag: ['@vue-nodes', '@node'] },
  () => {
    test('its onCreated hook labels the input slot of a node the user adds', async ({
      comfyPage
    }) => {
      const nodeId = await addSampler(comfyPage)

      await expect(comfyPage.vueNodes.getInputSlotRow(nodeId, 0)).toHaveText(
        V4_MODEL_LABEL
      )
    })

    test('shows its node status under Vue nodes, and its menu item updates it', async ({
      comfyPage
    }) => {
      const node = await addVueSampler(comfyPage)
      await expect(
        node.root.getByText(V4_STATUS_PENDING, { exact: true })
      ).toBeVisible()

      await comfyPage.contextMenu.openForVueNode(node.header)
      await comfyPage.contextMenu.clickMenuItemExact(V4_MENU_LABEL)

      await expect(
        node.root.getByText(V4_STATUS_REVIEWED, { exact: true })
      ).toBeVisible()
    })

    test('its node menu item runs from the context menu', async ({
      comfyPage
    }) => {
      const node = await addVueSampler(comfyPage)
      await expect(node.title).toHaveText('KSampler')

      await comfyPage.contextMenu.openForVueNode(node.header)
      await comfyPage.contextMenu.clickMenuItemExact(V4_MENU_LABEL)

      await expect(node.title).toHaveText(V4_REVIEWED_TITLE)
    })

    test('the title its menu item sets survives undo, redo and a tab switch', async ({
      comfyPage
    }) => {
      const node = await addVueSampler(comfyPage)

      await test.step('Run the menu item', async () => {
        await comfyPage.contextMenu.openForVueNode(node.header)
        await comfyPage.contextMenu.clickMenuItemExact(V4_MENU_LABEL)
        await expect(node.title).toHaveText(V4_REVIEWED_TITLE)
      })

      await test.step('Undo removes the title', async () => {
        await comfyPage.keyboard.undo()
        await expect(node.title).toHaveText('KSampler')
      })

      await test.step('Redo brings it back', async () => {
        await comfyPage.keyboard.redo()
        await expect(node.title).toHaveText(V4_REVIEWED_TITLE)
      })

      await test.step('It is still there after a new tab and back', async () => {
        await comfyPage.menu.topbar.openBlankTabAndReturn()
        await expect(node.title).toHaveText(V4_REVIEWED_TITLE)
      })
    })
  }
)

test.describe(
  'A pack importing /comfy/api/v4.js, on the classic canvas',
  { tag: ['@canvas', '@node'] },
  () => {
    test.beforeEach(async ({ comfyPage }) => {
      await comfyPage.nodeOps.clearGraph()
    })

    test('its onCreated hook labels the input slot of a node the user adds', async ({
      comfyPage
    }) => {
      const nodeId = await addSampler(comfyPage)

      await expect
        .poll(() =>
          comfyPage.page.evaluate((id) => {
            const input = window
              .app!.graph.getNodeById(id)
              ?.inputs.find((slot) => slot.name === 'model')
            return input?.label
          }, toNodeId(nodeId))
        )
        .toBe(V4_MODEL_LABEL)
    })

    test('draws its node status and updates it on the canvas renderer', async ({
      comfyPage,
      legacyNodeBadges
    }) => {
      const nodeId = await addSampler(comfyPage)
      await legacyNodeBadges.install([{ key: 'sampler', type: 'KSampler' }])

      await legacyNodeBadges.expectState([
        { key: 'sampler', text: V4_STATUS_PENDING, visible: true }
      ])

      const node = await comfyPage.nodeOps.getNodeRefById(nodeId)
      await node.click('title', { button: 'right' })
      await comfyPage.contextMenu.clickMenuItemExact(V4_MENU_LABEL)

      await expect.poll(() => node.getProperty('title')).toBe(V4_REVIEWED_TITLE)
      await legacyNodeBadges.expectText('sampler', V4_STATUS_REVIEWED, true)
      await legacyNodeBadges.expectText('sampler', V4_STATUS_PENDING, false)
    })
  }
)
