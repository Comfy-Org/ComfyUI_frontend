import { readFile } from 'node:fs/promises'

import { expect } from '@playwright/test'

import { load3dViewerTest as test } from '@e2e/fixtures/helpers/Load3DFixtures'
import { embeddedPngSizes } from '@e2e/fixtures/utils/embeddedPngSizes'

test.describe('Load3D texture export', { tag: '@vue-nodes' }, () => {
  test('exports full resolution textures after the viewer shared the model', async ({
    load3d,
    viewer,
  }) => {
    await test.step('Load a model whose texture exceeds the preview size', async () => {
      await load3d.uploadModel('texture_4k_plane.glb')
      await load3d.waitForModelLoaded()
    })

    await test.step('Open and cancel the 3D viewer', async () => {
      await load3d.openViewerButton.click()
      await viewer.waitForOpen()
      await expect(viewer.canvas).toBeVisible()
      await viewer.cancelButton.click()
      await viewer.waitForClosed()
    })

    const download = await load3d.exportModel('FBX')
    const exported = await readFile(await download.path())

    expect(embeddedPngSizes(exported)).toEqual(['4096x4096'])
  })
})
