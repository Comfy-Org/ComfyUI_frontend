import { mergeTests } from '@playwright/test'

import type { ComfyPage } from '@e2e/fixtures/ComfyPage'
import {
  comfyExpect as expect,
  comfyPageFixture,
} from '@e2e/fixtures/ComfyPage'
import {
  BLUE_PIXEL_PNG,
  ExecutionHelper,
} from '@e2e/fixtures/helpers/ExecutionHelper'
import { webSocketFixture } from '@e2e/fixtures/ws'

const test = mergeTests(comfyPageFixture, webSocketFixture)

const HOST_A = '5'
const HOST_B = '6'

function dominantColorOfBodyImages(comfyPage: ComfyPage, nodeIds: string[]) {
  return comfyPage.page.evaluate(
    (ids) =>
      Object.fromEntries(
        ids.map((id) => [
          id,
          Array.from(
            document.querySelectorAll<HTMLImageElement>(
              `[data-testid="node-body-${id}"] img`,
            ),
            (image) => {
              if (!image.complete || !image.naturalWidth) return 'loading'
              const canvas = document.createElement('canvas')
              canvas.width = canvas.height = 1
              const context = canvas.getContext('2d')!
              context.drawImage(image, 0, 0, 1, 1)
              const [red, , blue] = context.getImageData(0, 0, 1, 1).data
              return red > blue ? 'red' : 'blue'
            },
          ),
        ]),
      ),
    nodeIds,
  )
}

test.describe(
  'Subgraph shared-definition previews',
  { tag: ['@subgraph', '@vue-nodes'] },
  () => {
    test('Running two copies of one subgraph shows each copy the image it saved', async ({
      comfyPage,
    }) => {
      await comfyPage.workflow.loadWorkflow(
        'subgraphs/shared-definition-two-hosts-save-image',
      )

      await comfyPage.runButton.click()

      await expect
        .poll(() => comfyPage.vueNodes.getBodyImageSources([HOST_A, HOST_B]), {
          timeout: 30_000,
        })
        .toEqual({
          [HOST_A]: [expect.stringMatching(/hostA_\d+_/)],
          [HOST_B]: [expect.stringMatching(/hostB_\d+_/)],
        })
    })

    test('Each copy of a subgraph shows its own live preview while it runs', async ({
      comfyPage,
      getWebSocket,
    }) => {
      await comfyPage.workflow.loadWorkflow(
        'subgraphs/shared-definition-two-hosts-save-image',
      )
      const execution = new ExecutionHelper(comfyPage, await getWebSocket())

      const jobId = await execution.run()
      execution.latentPreview(jobId, `${HOST_A}:10`)
      execution.latentPreview(jobId, `${HOST_B}:10`, BLUE_PIXEL_PNG)

      await expect
        .poll(() => dominantColorOfBodyImages(comfyPage, [HOST_A, HOST_B]))
        .toEqual({ [HOST_A]: ['red'], [HOST_B]: ['blue'] })
    })

    test('A deleted copy of a subgraph brought back with undo shows no image until it runs again', async ({
      comfyPage,
    }) => {
      await comfyPage.workflow.loadWorkflow(
        'subgraphs/shared-definition-two-hosts-save-image',
      )
      await comfyPage.runButton.click()
      await expect
        .poll(() => comfyPage.vueNodes.getBodyImageSources([HOST_A, HOST_B]), {
          timeout: 30_000,
        })
        .toEqual({
          [HOST_A]: [expect.stringMatching(/hostA_\d+_/)],
          [HOST_B]: [expect.stringMatching(/hostB_\d+_/)],
        })

      await comfyPage.vueNodes.deleteNode(HOST_B)
      await expect(comfyPage.vueNodes.getNodeLocator(HOST_B)).toHaveCount(0)
      await expect
        .poll(() => comfyPage.workflow.isCurrentWorkflowModified())
        .toBe(true)
      await comfyPage.keyboard.undo()
      await expect(comfyPage.vueNodes.getNodeLocator(HOST_B)).toHaveCount(1)
      await expect
        .poll(() => comfyPage.workflow.isCurrentWorkflowModified())
        .toBe(false)

      await expect
        .poll(() => comfyPage.vueNodes.getBodyImageSources([HOST_A, HOST_B]))
        .toEqual({
          [HOST_A]: [expect.stringMatching(/hostA_\d+_/)],
          [HOST_B]: [],
        })

      await comfyPage.runButton.click()
      await expect
        .poll(
          async () =>
            (await comfyPage.vueNodes.getBodyImageSources([HOST_B]))[HOST_B],
          { timeout: 30_000 },
        )
        .toEqual([expect.stringMatching(/hostB_\d+_/)])
    })
  },
)
