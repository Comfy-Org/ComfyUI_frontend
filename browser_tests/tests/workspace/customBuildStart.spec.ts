import { mockCloudComfyPageFixture as test } from '@e2e/fixtures/ComfyPage'
import {
  NO_BUILDS,
  bootCloudWithBuilds,
  openCustomBuildFromRunOn,
} from '@e2e/fixtures/utils/customBuildOfferCloud'
import { installCustomNodeBlankStartup } from '@e2e/fixtures/utils/customNodeSuite'
import { expect } from '@playwright/test'

test.describe(
  'Run on > Create a custom build',
  { tag: ['@cloud', '@ui'] },
  () => {
    test.beforeEach(async ({ comfyPage }) => {
      await installCustomNodeBlankStartup(comfyPage.page)
      await bootCloudWithBuilds(comfyPage.page, NO_BUILDS, {
        cloud: { missing_node_types: [] },
        deployments: [],
      })
    })

    test('opens import without sending an empty workflow', async ({
      comfyPage,
    }) => {
      await comfyPage.workflow.newBlankWorkflow()
      await comfyPage.newTabStart.dismiss()

      const { params, workflows } = await openCustomBuildFromRunOn(
        comfyPage.page,
      )

      expect(params.get('step')).toBe('new')
      expect(params.get('canvas')).toBe('empty')
      expect(params.has('start')).toBe(false)
      expect(workflows).toEqual([])
    })

    test('sends the open workflow to import and returns to the editor on dismiss', async ({
      comfyPage,
    }) => {
      const { page } = comfyPage
      await comfyPage.workflow.loadWorkflow('nodes/note_nodes')
      await comfyPage.expectNodeCount(2)

      const { frame, params, workflows } = await openCustomBuildFromRunOn(page)

      expect(params.get('step')).toBe('new')
      expect(params.get('canvas')).toBe('workflow')
      expect(params.has('start')).toBe(false)
      expect(workflows).toMatchObject([
        { nodes: [{ type: 'Note' }, { type: 'MarkdownNote' }] },
      ])

      await frame.evaluate(
        (origin) => window.parent.postMessage({ type: 'dismiss' }, origin),
        new URL(page.url()).origin,
      )
      await expect(page.getByTestId('platform-frame-host')).toBeHidden()
      await expect(comfyPage.canvas).toBeVisible()
    })
  },
)
