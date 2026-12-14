import { mergeTests } from '@playwright/test'

import { comfyPageFixture } from '@e2e/fixtures/ComfyPage'
import { routeDevToolsExtension } from '@e2e/fixtures/utils/routeDevToolsExtension'
import { webSocketFixture } from '@e2e/fixtures/ws'

const simulacraFixture = comfyPageFixture.extend<{ ecosystemSimulacra: void }>({
  initialLocalStorage: {
    'Comfy.DevTools.EcosystemSimulacra': 'true'
  },
  ecosystemSimulacra: [
    async ({ page }, use) => {
      await routeDevToolsExtension(page, 'ecosystemSimulacra.js')
      await use()
    },
    { auto: true }
  ]
})

export const test = mergeTests(simulacraFixture, webSocketFixture)
