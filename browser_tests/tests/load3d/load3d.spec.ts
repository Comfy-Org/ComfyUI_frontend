import { expect } from '@playwright/test'

import { assetPath } from '@e2e/fixtures/utils/paths'
import { load3dTest as test } from '@e2e/fixtures/helpers/Load3DFixtures'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import { expectElementScreenshot } from '@e2e/fixtures/utils/screenshotRegion'
import { takeLiveResourceCensus } from '@e2e/fixtures/utils/liveResourceCensus'

test.describe('Load3D', { tag: '@vue-nodes' }, () => {
  test(
    'Renders canvas with upload buttons and controls menu',
    { tag: ['@smoke', '@screenshot'] },
    async ({ load3d }) => {
      await expect(load3d.node).toBeVisible()

      await expect(load3d.canvas).toBeVisible()

      await expect
        .poll(async () => {
          const b = await load3d.canvas.boundingBox()
          return b?.width ?? 0
        })
        .toBeGreaterThan(0)
      await expect
        .poll(async () => {
          const b = await load3d.canvas.boundingBox()
          return b?.height ?? 0
        })
        .toBeGreaterThan(0)

      await expect(load3d.getUploadButton('upload 3d model')).toBeVisible()
      await expect(
        load3d.getUploadButton('upload extra resources'),
      ).toBeVisible()
      await expect(load3d.getUploadButton('clear')).toBeVisible()

      await expect(load3d.menuButton).toBeVisible()

      await expectElementScreenshot(load3d.node, 'load3d-empty-node.png', {
        maxDiffPixelRatio: 0.05,
      })
    },
  )

  test(
    'Controls menu opens and shows all categories',
    { tag: ['@smoke', '@screenshot'] },
    async ({ load3d }) => {
      await load3d.openMenu()

      await expect(load3d.getMenuCategory('Scene')).toBeVisible()
      await expect(load3d.getMenuCategory('3D Model')).toBeVisible()
      await expect(load3d.getMenuCategory('Camera')).toBeVisible()
      await expect(load3d.getMenuCategory('Light')).toBeVisible()
      await expect(load3d.getMenuCategory('HDRI')).toBeVisible()
      await expect(load3d.getMenuCategory('Gizmo')).toBeVisible()
      await expect(load3d.exportButton).toBeVisible()

      await expectElementScreenshot(
        load3d.node,
        'load3d-controls-menu-open.png',
        { maxDiffPixelRatio: 0.05 },
      )
    },
  )

  test(
    'Changing background color updates the scene',
    { tag: ['@smoke', '@screenshot'] },
    async ({ comfyPage, load3d }) => {
      await load3d.setBackgroundColor('#cc3333')
      await comfyPage.nextFrame()

      await expect
        .poll(() =>
          comfyPage.page.evaluate((nodeId) => {
            const n = window.app!.graph.getNodeById(nodeId)
            const config = n?.properties['Scene Config'] as
              | Record<string, string>
              | undefined
            return config?.backgroundColor
          }, toNodeId(1)),
        )
        .toBe('#cc3333')

      await expectElementScreenshot(load3d.node, 'load3d-red-background.png', {
        maxDiffPixelRatio: 0.05,
      })
    },
  )

  test(
    'Recording controls are visible for Load3D',
    { tag: '@smoke' },
    async ({ load3d }) => {
      await expect(load3d.recordingButton).toBeVisible()
    },
  )

  test(
    'Uploads a 3D model via button and renders it',
    { tag: ['@screenshot'] },
    async ({ comfyPage, load3d }) => {
      const uploadResponsePromise = comfyPage.page.waitForResponse(
        (resp) => resp.url().includes('/upload/') && resp.status() === 200,
        { timeout: 15000 },
      )

      const fileChooserPromise = comfyPage.page.waitForEvent('filechooser')
      await load3d.getUploadButton('upload 3d model').click()
      const fileChooser = await fileChooserPromise
      await fileChooser.setFiles(assetPath('cube.obj'))

      await uploadResponsePromise

      const node = await comfyPage.nodeOps.getNodeRefById(1)
      const modelFileWidget = await node.getWidget(0)
      await expect.poll(() => modelFileWidget.getValue()).toContain('cube.obj')

      await load3d.waitForModelLoaded()
      await expectElementScreenshot(
        load3d.node,
        'load3d-uploaded-cube-obj.png',
        { maxDiffPixelRatio: 0.1 },
      )
    },
  )

  test(
    'Drag-and-drops a 3D model onto the canvas',
    { tag: ['@screenshot'] },
    async ({ comfyPage, load3d }) => {
      const canvasBox = await load3d.canvas.boundingBox()
      expect(canvasBox, 'Canvas bounding box should exist').not.toBeNull()
      const dropPosition = {
        x: canvasBox!.x + canvasBox!.width / 2,
        y: canvasBox!.y + canvasBox!.height / 2,
      }

      await comfyPage.dragDrop.dragAndDropFile('cube.obj', {
        dropPosition,
        preserveNativePropagation: true,
        waitForUpload: true,
      })

      await load3d.waitForModelLoaded()
      const node = await comfyPage.nodeOps.getNodeRefById(1)
      const modelFileWidget = await node.getWidget(0)
      await expect.poll(() => modelFileWidget.getValue()).toContain('cube.obj')

      await expectElementScreenshot(
        load3d.node,
        'load3d-dropped-cube-obj.png',
        { maxDiffPixelRatio: 0.1 },
      )
    },
  )

  test('Shows model statistics over the viewport while a model is loaded', async ({
    comfyPage,
    load3d,
  }) => {
    await expect(load3d.node.getByRole('term')).toHaveCount(0)

    await test.step('Uploading a model shows its counts', async () => {
      const fileChooserPromise = comfyPage.page.waitForEvent('filechooser')
      await load3d.getUploadButton('upload 3d model').click()
      const fileChooser = await fileChooserPromise
      await fileChooser.setFiles(assetPath('cube.obj'))
      await load3d.waitForModelLoaded()

      await expect(load3d.node.getByRole('term')).toHaveText([
        'Vertices',
        'Edges',
        'Triangles',
      ])
      await expect(load3d.node.getByRole('definition')).toHaveText([
        '8',
        '18',
        '12',
      ])
    })

    await test.step('Clearing the model removes the counts', async () => {
      await load3d.getUploadButton('clear').click()

      await expect(load3d.node.getByRole('term')).toHaveCount(0)
    })
  })

  test('Clicking the clear button keeps its saved value', async ({
    comfyPage,
    load3d,
  }) => {
    const savedClearValue = async () => {
      const workflow = await comfyPage.workflow.getExportedWorkflow()
      const named = workflow.nodes.find(
        (node) => node.id === 1,
      )?.widgets_values_named
      return new Map(Object.entries(named ?? {})).get('clear')
    }
    const valueBeforeClick = await savedClearValue()
    expect(valueBeforeClick).toBeDefined()

    await load3d.getUploadButton('clear').click()

    expect(await savedClearValue()).toBe(valueBeforeClick)
  })

  test(
    'Uploading a background image populates Scene Config and surfaces panorama/remove controls',
    { tag: ['@screenshot'] },
    async ({ comfyPage, load3d }) => {
      await expect(load3d.uploadBackgroundImageButton).toBeVisible()
      const node = await comfyPage.nodeOps.getNodeRefById(1)
      const readBackgroundImage = async () => {
        const properties =
          await node.getProperty<Record<string, { backgroundImage?: string }>>(
            'properties',
          )
        return properties['Scene Config']?.backgroundImage ?? ''
      }

      expect(
        await readBackgroundImage(),
        'Scene Config.backgroundImage should start empty',
      ).toBe('')

      await test.step('Upload an image via file picker', async () => {
        const uploadResponse = comfyPage.page.waitForResponse(
          (resp) => resp.url().includes('/upload/') && resp.status() === 200,
        )
        const fileChooser = comfyPage.page.waitForEvent('filechooser')
        await load3d.uploadBackgroundImageButton.click()
        await (await fileChooser).setFiles(assetPath('image64x64.webp'))
        await uploadResponse
      })

      await expect.poll(readBackgroundImage).not.toBe('')
      await expect(load3d.panoramaModeButton).toBeVisible()
      await expect(load3d.removeBackgroundImageButton).toBeVisible()

      await expectElementScreenshot(
        load3d.node,
        'load3d-background-image-tiled.png',
        { maxDiffPixelRatio: 0.05 },
      )

      await test.step('Toggling panorama mode updates Scene Config.backgroundRenderMode', async () => {
        await load3d.panoramaModeButton.click()
        await expect
          .poll(async () => {
            const properties =
              await node.getProperty<
                Record<string, { backgroundRenderMode?: string }>
              >('properties')
            return properties['Scene Config']?.backgroundRenderMode
          })
          .toBe('panorama')
        await expectElementScreenshot(
          load3d.node,
          'load3d-background-image-panorama.png',
          { maxDiffPixelRatio: 0.05 },
        )
      })

      await test.step('Remove background image clears the Scene Config', async () => {
        await load3d.removeBackgroundImageButton.click()
        await expect.poll(readBackgroundImage).toBe('')
        await expect(load3d.removeBackgroundImageButton).toHaveCount(0)
        await expect(load3d.panoramaModeButton).toHaveCount(0)
      })
    },
  )

  test(
    'Grid toggle hides and restores the Scene grid helper',
    { tag: ['@screenshot'] },
    async ({ comfyPage, load3d }) => {
      await expect(load3d.gridToggleButton).toBeVisible()

      const node = await comfyPage.nodeOps.getNodeRefById(1)
      const readShowGrid = async () => {
        const properties =
          await node.getProperty<Record<string, { showGrid?: boolean }>>(
            'properties',
          )
        return properties['Scene Config']?.showGrid
      }

      expect(
        await readShowGrid(),
        'Load3D workflow should start with grid visible (true or undefined)',
      ).not.toBe(false)
      await expectElementScreenshot(load3d.node, 'load3d-grid-visible.png', {
        maxDiffPixelRatio: 0.05,
      })

      await load3d.gridToggleButton.click()
      await expect.poll(readShowGrid).toBe(false)
      await expectElementScreenshot(load3d.node, 'load3d-grid-hidden.png', {
        maxDiffPixelRatio: 0.05,
      })

      await load3d.gridToggleButton.click()
      await expect.poll(readShowGrid).toBe(true)
      await expectElementScreenshot(load3d.node, 'load3d-grid-visible.png', {
        maxDiffPixelRatio: 0.05,
      })
    },
  )

  test(
    'Deleting the node releases its viewport workers and keyboard listeners',
    { tag: '@node' },
    async ({ comfyPage }) => {
      await comfyPage.nodeOps.clearGraph()
      const census = () => takeLiveResourceCensus(comfyPage.page)

      const mountAndDeleteViewport = async () => {
        const idle = await census()
        const nodeRef = await comfyPage.nodeOps.addNode('Load3D')
        await nodeRef.centerOnNode()
        const node = comfyPage.vueNodes.getNodeLocator(String(nodeRef.id))
        await expect(node.locator('canvas')).toBeVisible()
        await expect(async () => {
          const now = await census()
          expect(now.workers).toBeGreaterThan(idle.workers)
          expect(now.documentKeydownListeners).toBeGreaterThan(
            idle.documentKeydownListeners,
          )
        }).toPass({ timeout: 5000 })
        const mounted = await census()

        await comfyPage.vueNodes.deleteNode(String(nodeRef.id))
        await expect(node).toHaveCount(0)
        return mounted
      }

      const warmedUp =
        await test.step('Warm up with one viewport', async () => {
          const mounted = await mountAndDeleteViewport()
          await expect(async () => {
            const now = await census()
            expect(now.workers).toBeLessThan(mounted.workers)
            expect(now.documentKeydownListeners).toBeLessThan(
              mounted.documentKeydownListeners,
            )
          }).toPass({ timeout: 5000 })
          return census()
        })

      for (const cycle of [1, 2, 3]) {
        await test.step(`Viewport ${cycle} leaves nothing behind`, async () => {
          await mountAndDeleteViewport()
          await expect.poll(census).toEqual(warmedUp)
        })
      }
    },
  )

  test('Recording controls collapse into a duration chip with a menu after a recording', async ({
    comfyPage,
    load3d,
  }) => {
    await expect(load3d.recordingButton).toBeVisible()
    await expect(load3d.stopRecordingButton).toHaveCount(0)

    await test.step('Start recording flips button to stop-recording', async () => {
      await load3d.recordingButton.click()
      await expect(load3d.stopRecordingButton).toBeVisible()
    })

    await test.step('Stop recording surfaces the duration chip with a 1s duration', async () => {
      // Record for 1s wall-clock so the duration display settles on 00:01.
      await comfyPage.delay(1000)
      await load3d.stopRecordingButton.click()
      await expect(load3d.recordingMenuButton).toBeVisible()
      await expect(load3d.recordingMenuButton).toHaveText('00:01')
    })

    await test.step('Chip menu offers download, re-record and delete actions', async () => {
      await load3d.openRecordingMenu()
      await expect(load3d.downloadRecordingMenuItem).toBeVisible()
      await expect(load3d.startNewRecordingMenuItem).toBeVisible()
      await expect(load3d.deleteRecordingMenuItem).toBeVisible()
    })

    await test.step('Deleting the recording restores the record button', async () => {
      await load3d.deleteRecordingMenuItem.click()
      await expect(load3d.recordingMenuButton).toHaveCount(0)
      await expect(load3d.recordingButton).toBeVisible()
    })
  })
})

test.describe('Load3D silent 404 on missing output model', () => {
  test(
    'Does not show an error toast when the output model file is missing (404)',
    { tag: '@vue-nodes' },
    async ({ comfyPage }) => {
      // Intercept model fetch and return 404 to simulate a missing output file
      // (e.g. shared workflow opened on a machine that never ran it)
      await comfyPage.page.route('**/view?**', (route) =>
        route.fulfill({ status: 404, body: 'Not Found' }),
      )

      // This workflow has a Preview3D node with Last Time Model File set,
      // triggering the loadFolder: 'output' + silentOnNotFound: true path.

      // Wait for the 404 response before asserting — gives the load attempt time
      // to complete without using waitForTimeout
      const responsePromise = comfyPage.page.waitForResponse('**/view?**')
      await comfyPage.workflow.loadWorkflow('3d/load3d_missing_model')
      await responsePromise

      await expect(comfyPage.toast.withText('Error loading model')).toHaveCount(
        0,
      )
    },
  )

  test(
    'Shows an error toast when a non-404 error occurs loading the output model',
    { tag: '@vue-nodes' },
    async ({ comfyPage }) => {
      // Intercept with a 500 to simulate a real server error (not 404) — toast must appear
      await comfyPage.page.route('**/view?**', (route) =>
        route.fulfill({ status: 500, body: 'Internal Server Error' }),
      )

      const responsePromise = comfyPage.page.waitForResponse('**/view?**')
      await comfyPage.workflow.loadWorkflow('3d/load3d_missing_model')
      await responsePromise

      await expect
        .poll(() => comfyPage.toast.withText('Error loading model').count(), {
          timeout: 10000,
        })
        .toBeGreaterThan(0)
    },
  )
})

test.describe('Load3D initialization failure', () => {
  test('Surfaces a toast when the THREE.WebGLRenderer cannot be created', async ({
    comfyPage,
  }) => {
    // Force `new THREE.WebGLRenderer(...)` inside Load3d to throw by making
    // WebGL getContext() calls return null.
    await comfyPage.page.evaluate(() => {
      const proto = HTMLCanvasElement.prototype as {
        getContext: (
          this: HTMLCanvasElement,
          type: string,
          options?: unknown,
        ) => unknown
      }
      const original = proto.getContext
      proto.getContext = function (type, options) {
        if (type === 'webgl' || type === 'webgl2') return null
        return original.call(this, type, options)
      }
    })
    await comfyPage.workflow.loadWorkflow('3d/load3d_node')

    await expect(
      comfyPage.toast.withText('Failed to initialize 3D Viewer'),
    ).not.toHaveCount(0)
  })
})
