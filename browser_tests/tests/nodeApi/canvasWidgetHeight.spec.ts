import type { GetExtensionsResponse } from '@comfyorg/ingest-types'

import type { ServedPack } from '@/platform/nodeApi/shared/versionHost'
import {
  comfyExpect as expect,
  comfyPageFixture as test
} from '@e2e/fixtures/ComfyPage'

const PACK_SCRIPT = '/extensions/v4-canvas-pack/main.js'
const PACK_RECORDS: ServedPack[] = [
  { segment: 'v4-canvas-pack', id: 'v4-canvas-pack', version: '1.0.0' }
]
const CANVAS_HEIGHT = 80

const packSource = `
import { comfy } from '/comfy/api/v4.js'

const packId = comfy.registerPack(import.meta)
comfy.defs.extend(packId, 'KSampler', (builder) => {
  builder.onCreated((node) => {
    node.widgets.canvas({
      name: 'v4-canvas',
      height: ${CANVAS_HEIGHT},
      draw: (context, [width, height]) => context.fillRect(0, 0, width, height)
    })
  })
})
`

test.beforeEach(async ({ page }) => {
  await page.route('**/extensions', (route) =>
    route.fulfill({ json: [PACK_SCRIPT] satisfies GetExtensionsResponse })
  )
  await page.route('**/extension_packs', (route) =>
    route.fulfill({ json: PACK_RECORDS })
  )
  await page.route(`**${PACK_SCRIPT}*`, (route) =>
    route.fulfill({ contentType: 'text/javascript', body: packSource })
  )
})

test.describe(
  'A V4 canvas widget with a fixed height, under Vue nodes',
  { tag: ['@vue-nodes', '@widget'] },
  () => {
    test('draws on a canvas as tall as its row', async ({ comfyPage }) => {
      const nodeId = await comfyPage.searchBoxV2.addNodeAndGetId('KSampler', {
        position: { x: 400, y: 300 }
      })
      const canvas = comfyPage.vueNodes.getNodeLocator(nodeId).locator('canvas')

      await expect(canvas).toHaveCount(1)
      await expect
        .poll(() => canvas.evaluate((element) => element.clientHeight))
        .toBe(CANVAS_HEIGHT)
      await expect
        .poll(() =>
          canvas.evaluate((element: HTMLCanvasElement) => element.height)
        )
        .toBeGreaterThan(0)
    })
  }
)
