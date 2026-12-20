import {
  comfyExpect as expect,
  comfyPageFixture as test,
} from '@e2e/fixtures/ComfyPage'

import { LGraphEventMode } from '@comfyorg/graph-model/globalEnums'

test.describe(
  'Workflow tab switch preserves node mode (#18441 regression guard)',
  { tag: '@canvas' },
  () => {
    test('bypassed node stays bypassed after switching workflow tabs and back', async ({
      comfyPage,
    }) => {
      const node = await comfyPage.nodeOps.getFirstNodeRef()
      expect(
        node,
        'default workflow should have at least one node',
      ).toBeTruthy()

      await node!.click('title')
      await comfyPage.keyboard.bypass()
      await expect(node!).toBeBypassed()

      await comfyPage.workflow.openNewTabThenReturn()

      await expect(node!).toBeBypassed()
    })

    test('muted node stays muted after switching workflow tabs and back', async ({
      comfyPage,
    }) => {
      const node = await comfyPage.nodeOps.getFirstNodeRef()
      expect(
        node,
        'default workflow should have at least one node',
      ).toBeTruthy()

      await node!.click('title')
      await comfyPage.keyboard.ctrlSend('KeyM')
      await expect(async () => {
        expect(await node!.getProperty<number>('mode')).toBe(
          LGraphEventMode.NEVER,
        )
      }).toPass({ timeout: 5000 })

      await comfyPage.workflow.openNewTabThenReturn()

      await expect(async () => {
        expect(await node!.getProperty<number>('mode')).toBe(
          LGraphEventMode.NEVER,
        )
      }).toPass({ timeout: 5000 })
    })
  },
)
