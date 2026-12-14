import { comfyPageFixture } from '@e2e/fixtures/ComfyPage'
import { routeDevToolsExtension } from '@e2e/fixtures/utils/routeDevToolsExtension'

export const test = comfyPageFixture.extend<{ legacyGraphPatches: void }>({
  initialLocalStorage: {
    'Comfy.DevTools.LegacyGraphInstancePatches': 'true',
    'Comfy.DevTools.ReplayGraphPatches': String(
      process.env.GRAPH_PATCH_REPLAY === '1'
    )
  },
  legacyGraphPatches: [
    async ({ page }, use) => {
      await routeDevToolsExtension(page, 'legacyCompatibility.js')
      await use()
    },
    { auto: true }
  ]
})
