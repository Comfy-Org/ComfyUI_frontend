import {
  comfyExpect as expect,
  comfyPageFixture as baseTest,
} from '@e2e/fixtures/ComfyPage'
import {
  AUTOGROW_REFERENCE_NODE_ID,
  AUTOGROW_REFERENCE_WORKFLOW,
  BYTEDANCE_REFERENCE_NODE_TYPE,
  REFERENCE_IMAGES_PREFIX,
  byteDanceReferenceNodeDef,
} from '@e2e/fixtures/data/byteDanceReferenceNodeDef'
import { readAutogrowInputGroup } from '@e2e/fixtures/utils/nodeInputLinks'
import { routeObjectInfoFromSetupApi } from '@e2e/fixtures/utils/objectInfo'

const test = baseTest.extend({
  page: async ({ page }, use) => {
    const unrouteObjectInfo = await routeObjectInfoFromSetupApi(
      page,
      (objectInfo) => {
        objectInfo[BYTEDANCE_REFERENCE_NODE_TYPE] = byteDanceReferenceNodeDef
      },
    )
    try {
      await use(page)
    } finally {
      await unrouteObjectInfo()
    }
  },
})

test.describe(
  'Autogrow input persistence',
  { tag: ['@canvas', '@node'] },
  () => {
    test.beforeEach(async ({ comfyPage }) => {
      await comfyPage.workflow.loadWorkflow(AUTOGROW_REFERENCE_WORKFLOW)
    })

    test('grown slots and their links survive a serialize round-trip', async ({
      comfyPage,
    }) => {
      const before = await readAutogrowInputGroup(
        comfyPage,
        AUTOGROW_REFERENCE_NODE_ID,
        REFERENCE_IMAGES_PREFIX,
      )

      expect(before.connections.length).toBeGreaterThan(0)
      expect(
        before.slotNames,
        'autogrow keeps exactly one empty slot after the connected ones',
      ).toHaveLength(before.connections.length + 1)

      const loadImage = await comfyPage.nodeOps.getNodeRefById('18')
      const referenceNode = await comfyPage.nodeOps.getNodeRefById(
        AUTOGROW_REFERENCE_NODE_ID,
      )
      await loadImage.connectOutput(0, referenceNode, before.trailingSlotIndex)

      const grownConnections = [
        ...before.connections,
        {
          name: before.slotNames[before.trailingSlotIndex],
          originNodeId: '18',
        },
      ]
      const grownSlotCount = before.slotNames.length + 1

      await expect
        .poll(async () => {
          const grown = await readAutogrowInputGroup(
            comfyPage,
            AUTOGROW_REFERENCE_NODE_ID,
            REFERENCE_IMAGES_PREFIX,
          )
          return {
            connections: grown.connections,
            slotCount: grown.slotNames.length,
          }
        })
        .toEqual({
          connections: grownConnections,
          slotCount: grownSlotCount,
        })

      const serialized = await comfyPage.workflow.getExportedWorkflow()
      await comfyPage.workflow.loadGraphData(serialized)

      const after = await readAutogrowInputGroup(
        comfyPage,
        AUTOGROW_REFERENCE_NODE_ID,
        REFERENCE_IMAGES_PREFIX,
      )
      expect(
        after.connections,
        'the grown slot and its link survive the round trip',
      ).toEqual(grownConnections)
      expect(
        after.slotNames,
        'the group still ends in exactly one empty slot',
      ).toHaveLength(grownSlotCount)
      expect(after.slotNames.slice(0, before.slotNames.length)).toEqual(
        before.slotNames,
      )
    })
  },
)
