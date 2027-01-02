import { comfyPageFixture as test } from '@e2e/fixtures/ComfyPage'
import {
  workflowJsonFixture,
  workflowMediaUrl,
} from '@e2e/fixtures/data/workflowMediaDrop'
import {
  routeObjectInfoFromSetupApi,
  setComboInputOptions,
} from '@e2e/fixtures/utils/objectInfo'
import { assetPath, metadataFixturePath } from '@e2e/fixtures/utils/paths'
import { expectRegionScreenshot } from '@e2e/fixtures/utils/screenshotRegion'
import { expect } from '@playwright/test'

test.use({ initialSettings: { 'Comfy.UseNewMenu': 'Disabled' } })

test.beforeEach(async ({ page }) => {
  await routeObjectInfoFromSetupApi(page, (objectInfo) => {
    setComboInputOptions(objectInfo, 'LoadImage', 'image', ['example.png'])
  })
  await page.route(workflowMediaUrl, (route) =>
    route.fulfill({ path: assetPath('workflowInMedia/workflow_itxt.png') }),
  )
})

test.describe(
  'Load Workflow in Media',
  { tag: ['@screenshot', '@workflow'] },
  () => {
    const fileNames = [
      'workflow.webp',
      'edited_workflow.webp',
      'no_workflow.webp',
      'large_workflow.webp',
      'workflow_prompt_parameters.png',
      'workflow_itxt.png',
      'workflow.webm',
      // Skipped due to 3d widget unstable visual result.
      // 3d widget shows grid after fully loaded.
      // 'workflow.glb',
      'workflow.mp4',
      'workflow.mov',
      'workflow.m4v',
      'workflow.svg',
      'workflow.ogg',
      // TODO: Re-enable after fixing test asset to use core nodes only
      // Currently opens missing nodes dialog which is outside scope of AVIF loading functionality
      // 'workflow.avif'
    ]
    const filesWithUpload = new Set(['no_workflow.webp'])

    fileNames.forEach(async (fileName) => {
      test(`Load workflow in ${fileName} (drop from filesystem)`, async ({
        comfyPage,
      }) => {
        const shouldUpload = filesWithUpload.has(fileName)
        const uploadRequestPromise = shouldUpload
          ? comfyPage.page.waitForRequest((req) =>
              req.url().includes('/upload/'),
            )
          : null

        await comfyPage.dragDrop.dragAndDropFile(`workflowInMedia/${fileName}`)

        if (uploadRequestPromise) {
          const request = await uploadRequestPromise
          expect(request.url()).toContain('/upload/')
        } else {
          const workflowName = fileName.replace(/\.\w+$/, '')
          await expect
            .poll(() => comfyPage.workflow.getActiveWorkflowPath())
            .toMatch(new RegExp(`(^|/)${workflowName}\\.json$`))
          await expect
            .poll(() => comfyPage.nodeOps.getGraphNodesCount())
            .toBeGreaterThan(0)
          await expectRegionScreenshot(
            comfyPage.page,
            await comfyPage.nodeOps.getAllNodeRefs(),
            `${fileName}.png`,
          )
        }
      })
    })

    test('names a URL-dropped workflow from the filename parameter', async ({
      comfyPage,
    }) => {
      await comfyPage.nodeOps.clearGraph()
      await comfyPage.dragDrop.dragAndDropURL(workflowMediaUrl)

      await expect
        .poll(() => comfyPage.workflow.getActiveWorkflowPath())
        .toMatch(/(^|\/)url-drop-workflow\.json$/)
      await comfyPage.expectNodeCount(1)
    })

    test('names a URL-dropped Opus workflow without the media extension', async ({
      comfyPage,
    }) => {
      const opusUrl = 'https://workflow-drop.example.com/with_metadata.opus'
      await comfyPage.page.route(opusUrl, (route) =>
        route.fulfill({
          path: metadataFixturePath('with_metadata.opus'),
          contentType: 'audio/ogg',
        }),
      )

      await comfyPage.dragDrop.dragAndDropURL(opusUrl)

      await expect
        .poll(() => comfyPage.workflow.getActiveWorkflowPath())
        .toMatch(/(^|\/)with_metadata\.json$/)
      await comfyPage.expectNodeCount(1)
    })

    test('keeps same-name URL imports in separate workflows', async ({
      comfyPage,
    }) => {
      const workflowJsonUrl = 'https://workflow-drop.example.com/workflow.json'
      await comfyPage.page.route(workflowJsonUrl, (route) =>
        route.fulfill({ json: workflowJsonFixture }),
      )
      await comfyPage.dragDrop.dragAndDropURL(workflowJsonUrl)
      await expect
        .poll(() => comfyPage.workflow.getActiveWorkflowPath())
        .toMatch(/(^|\/)workflow\.json$/)
      const firstGraphId = await comfyPage.page.evaluate(
        () => window.app!.rootGraph.id,
      )
      await comfyPage.nodeOps.addNode('Note')

      await comfyPage.dragDrop.dragAndDropURL(workflowJsonUrl)
      await expect
        .poll(() => comfyPage.workflow.getActiveWorkflowPath())
        .toMatch(/(^|\/)workflow \(2\)\.json$/)
      await comfyPage.expectNodeCount(0)
      const secondGraphId = await comfyPage.page.evaluate(
        () => window.app!.rootGraph.id,
      )
      expect(secondGraphId).not.toBe(firstGraphId)
      const appConfig = await comfyPage.page.evaluate(
        () => window.app!.rootGraph.extra.linearData,
      )
      expect(appConfig).toMatchObject({
        inputs: [[`${secondGraphId}:3:seed`, 'seed']],
      })
      await comfyPage.command.executeCommand('Workspace.PreviousOpenedWorkflow')
      await expect
        .poll(() => comfyPage.workflow.getActiveWorkflowPath())
        .toMatch(/(^|\/)workflow\.json$/)
      await comfyPage.expectNodeCount(1)
    })

    test.describe('Image without workflow', () => {
      test('places LoadImage at the drop cursor when graph_mouse is stale', async ({
        comfyPage,
      }) => {
        await comfyPage.nodeOps.clearGraph()
        await comfyPage.expectNodeCount(0)

        await comfyPage.page.evaluate(() => {
          window.app!.canvas.graph_mouse[0] = -9999
          window.app!.canvas.graph_mouse[1] = -9999
        })

        const dropPosition = { x: 480, y: 320 }
        await comfyPage.dragDrop.dragAndDropFile('image32x32.webp', {
          dropPosition,
          waitForUpload: true,
        })

        await comfyPage.expectNodeCount(1)

        const { nodePos, expectedPos } = await comfyPage.page.evaluate(
          (drop) => {
            const canvas = window.app!.canvas
            const expected = canvas.convertEventToCanvasOffset(
              new MouseEvent('drop', {
                clientX: drop.x,
                clientY: drop.y,
              }),
            )
            const node = window.app!.graph.nodes[0]
            return {
              nodePos: [node.pos[0], node.pos[1]] as [number, number],
              expectedPos: expected,
            }
          },
          dropPosition,
        )

        expect(nodePos[0]).toBeCloseTo(expectedPos[0], 0)
        expect(nodePos[1]).toBeCloseTo(expectedPos[1], 0)
        expect(nodePos[0]).not.toBe(-9999)
        expect(nodePos[1]).not.toBe(-9999)
      })

      test(
        'places LoadImage above existing nodes (zIndex)',
        { tag: '@vue-nodes' },
        async ({ comfyPage }) => {
          const initialNodeIds = await comfyPage.vueNodes.getNodeIds()
          expect(initialNodeIds.length).toBeGreaterThan(0)

          await comfyPage.dragDrop.dragAndDropFile('image32x32.webp', {
            dropPosition: { x: 540, y: 380 },
            waitForUpload: true,
          })

          await expect
            .poll(() => comfyPage.vueNodes.getNodeCount())
            .toBe(initialNodeIds.length + 1)

          const newNodeIds = await comfyPage.vueNodes.getNodeIds()
          const addedNodeId = newNodeIds.find(
            (id) => !initialNodeIds.includes(id),
          )
          expect(addedNodeId).toBeDefined()

          const newNodeZ = await comfyPage.vueNodes
            .getNodeLocator(addedNodeId!)
            .evaluate((el) => Number((el as HTMLElement).style.zIndex))

          const existingZIndexes = await comfyPage.vueNodes.nodes.evaluateAll(
            (els, id) =>
              els
                .filter((el) => el.getAttribute('data-node-id') !== id)
                .map((el) => Number((el as HTMLElement).style.zIndex)),
            addedNodeId,
          )

          expect(newNodeZ).toBeGreaterThan(Math.max(0, ...existingZIndexes))
        },
      )
    })

    test(
      'Load workflow from URL dropped onto Vue node',
      { tag: '@vue-nodes' },
      async ({ comfyPage }) => {
        const fakeUrl = 'https://example.com/workflow.png'
        await comfyPage.page.route(fakeUrl, (route) =>
          route.fulfill({
            path: comfyPage.assetPath('workflowInMedia/workflow_itxt.png'),
          }),
        )

        const initialNodeCount = await comfyPage.nodeOps.getGraphNodesCount()

        const node = comfyPage.vueNodes.getNodeByTitle('KSampler')
        await expect.poll(() => node.boundingBox()).toBeTruthy()
        const box = (await node.boundingBox())!

        const dropPosition = {
          x: box.x + box.width / 2,
          y: box.y + box.height / 2,
        }

        await comfyPage.dragDrop.dragAndDropURL(fakeUrl, {
          dropPosition,
          preserveNativePropagation: true,
        })

        await comfyPage.page.waitForFunction(
          (prevCount) => window.app!.graph.nodes.length !== prevCount,
          initialNodeCount,
          { timeout: 10000 },
        )

        await expect
          .poll(() => comfyPage.nodeOps.getGraphNodesCount())
          .not.toBe(initialNodeCount)
      },
    )
  },
)
