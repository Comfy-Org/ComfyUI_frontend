import { comfyPageFixture } from '@e2e/fixtures/ComfyPage'
import {
  routeObjectInfoFromSetupApi,
  setComboInputOptions,
} from '@e2e/fixtures/utils/objectInfo'

export const windowsModelPathsTest = comfyPageFixture.extend({
  page: async ({ page }, use) => {
    await routeObjectInfoFromSetupApi(page, (objectInfo) =>
      setComboInputOptions(objectInfo, 'CheckpointLoaderSimple', 'ckpt_name', [
        'studio\\portrait.safetensors',
        'v1-5-pruned-emaonly-fp16.safetensors',
      ]),
    )
    await use(page)
  },
})
